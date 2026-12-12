// Club de conversación (plan Habla). El Club vive en la plataforma de la
// academia (b2c): aquí solo se mantiene al día quién debe tener acceso.
//
// Contrato con b2c (endpoint interno, misma clave que el resto de llamadas):
//   POST /api/internal/club/member
//   { email, full_name, action: 'activate' | 'deactivate', source: 'schule-habla' }
//   → 200 { ok: true }
//
// Además, para que el alumno se apunte y entre a clase sin salir de Schule:
//   GET  /api/internal/club/sessions?email=…
//        → { ok, sessions: [{ id, starts_at, duration_minutes, has_teacher,
//             enrolled, can_join, can_leave, leave_deadline, joinable_now }] }
//   POST /api/internal/club/enroll   { email, sesion_id, action: 'join' | 'leave' }
//        → 200 { ok: true, enrolled } | 200 { ok: false, error: '<código>' }
//   POST /api/internal/club/sso-link { email, sesion_id }
//        → { ok: true, url }  (enlace de un solo uso que abre el aula)
// Mientras b2c no los tenga, Schule muestra solo el enlace a su plataforma.
//
// sync() compara lo que debería haber con lo último confirmado por b2c y
// envía solo las diferencias, así que se puede llamar las veces que haga
// falta: tras cada evento de Stripe y, por si b2c no respondió, cada hora.

import cron from 'node-cron'

const PLATFORM_URL = (process.env.B2C_PLATFORM_URL || 'https://b2c.aprender-aleman.de').replace(/\/+$/, '')

// Mensajes para los códigos de rechazo de b2c.
const CLUB_ERRORS = {
  club_off: 'El Club de conversación aún no está disponible.',
  sesion_no_disponible: 'Esta clase ya no está disponible.',
  ya_empezo: 'La clase ya empezó.',
  sin_profe: 'Este sábado todavía no tiene profe confirmado.',
  alumno_no_activo: 'Tu acceso al Club todavía no está activo. Inténtalo de nuevo en unos minutos.',
  clase_solapada: 'Ya tienes otra clase a esa hora.',
  fuera_de_plazo: 'Ya pasó el plazo para cancelar tu asistencia (viernes a las 18:00).',
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function setupClub({ app, pool, b2c, notifyClubSignup, authMiddleware, getSubscriptionInfo }) {
  // ── El Club dentro de Schule ───────────────────────────────────
  // Solo para quien tiene el Club en su plan. El email siempre sale de la
  // base de datos, nunca de lo que envía el navegador.
  async function clubMember(req, res) {
    const sub = await getSubscriptionInfo(req.user.id)
    if (!sub?.hasClub) { res.status(403).json({ error: 'El Club de conversación no está incluido en tu plan.', code: 'club_not_in_plan' }); return null }
    const [rows] = await pool.query('SELECT email FROM users WHERE id = ? LIMIT 1', [req.user.id])
    if (!rows.length) { res.status(404).json({ error: 'Usuario no encontrado.' }); return null }
    return rows[0].email
  }
  // b2c todavía sin estos endpoints (404) o sin configurar: modo enlace.
  const notReady = err => err.status === 404 || err.code === 'NOT_CONFIGURED'

  if (app) {
    app.get('/api/club', authMiddleware, async (req, res) => {
      try {
        const email = await clubMember(req, res)
        if (!email) return
        try {
          const data = await b2c.call(`/api/internal/club/sessions?email=${encodeURIComponent(email)}`)
          const sessions = (Array.isArray(data?.sessions) ? data.sessions : []).slice(0, 6).map(s => ({
            id: String(s.id), startsAt: s.starts_at, durationMinutes: Number(s.duration_minutes) || 50,
            hasTeacher: !!s.has_teacher, enrolled: !!s.enrolled, canJoin: !!s.can_join, canLeave: !!s.can_leave,
            leaveDeadline: s.leave_deadline || null, joinableNow: !!s.joinable_now,
          }))
          res.json({ available: true, sessions, platformUrl: PLATFORM_URL })
        } catch (err) {
          if (!notReady(err)) console.error('[club] sessions failed:', err.code || err.message)
          res.json({ available: false, sessions: [], platformUrl: PLATFORM_URL })
        }
      } catch (err) {
        console.error('[club] /api/club failed:', err.message)
        res.status(500).json({ error: 'No se pudo cargar el Club.' })
      }
    })

    app.post('/api/club/enroll', authMiddleware, async (req, res) => {
      try {
        const email = await clubMember(req, res)
        if (!email) return
        const { sesionId, action } = req.body || {}
        if (!UUID_RE.test(String(sesionId || '')) || !['join', 'leave'].includes(action)) {
          return res.status(400).json({ error: 'Petición no válida.' })
        }
        const data = await b2c.call('/api/internal/club/enroll', { method: 'POST', body: { email, sesion_id: sesionId, action } })
        if (!data?.ok) {
          return res.status(409).json({ error: CLUB_ERRORS[data?.error] || 'No se pudo guardar el cambio.', code: data?.error || 'unknown' })
        }
        res.json({ ok: true, enrolled: !!data.enrolled })
      } catch (err) {
        console.error('[club] enroll failed:', err.code || err.message)
        res.status(502).json({ error: 'El Club no responde ahora mismo. Inténtalo de nuevo en un momento.' })
      }
    })

    // Enlace para entrar al aula. Si b2c aún no da acceso directo, se abre su
    // plataforma y el alumno entra con el acceso que recibió por correo.
    app.post('/api/club/enter', authMiddleware, async (req, res) => {
      try {
        const email = await clubMember(req, res)
        if (!email) return
        const { sesionId } = req.body || {}
        if (!UUID_RE.test(String(sesionId || ''))) return res.status(400).json({ error: 'Petición no válida.' })
        try {
          const data = await b2c.call('/api/internal/club/sso-link', { method: 'POST', body: { email, sesion_id: sesionId } })
          // Solo se aceptan enlaces a la plataforma de la academia.
          if (data?.ok && typeof data.url === 'string' && data.url.startsWith(PLATFORM_URL + '/')) {
            return res.json({ url: data.url, direct: true })
          }
        } catch (err) {
          if (!notReady(err)) console.error('[club] sso-link failed:', err.code || err.message)
        }
        res.json({ url: PLATFORM_URL, direct: false })
      } catch (err) {
        console.error('[club] enter failed:', err.message)
        res.status(500).json({ error: 'No se pudo abrir la clase.' })
      }
    })
  }

  // ── Alta y baja automáticas ────────────────────────────────────
  ;(async () => {
    try { await pool.query('ALTER TABLE schule_subscriptions ADD COLUMN clubState VARCHAR(16) NULL') }
    catch (err) { if (!err.message.includes('Duplicate column')) console.error('[club] migration failed:', err.message) }
  })()

  let running = false

  async function sync() {
    if (running) return
    running = true
    try {
      const [rows] = await pool.query(
        `SELECT s.userId, s.clubState, u.email, u.fullName,
                (s.subscriptionStatus = 'active' AND s.plan = 'habla') AS shouldHave
         FROM schule_subscriptions s JOIN users u ON u.id = s.userId
         WHERE (s.subscriptionStatus = 'active' AND s.plan = 'habla' AND (s.clubState IS NULL OR s.clubState <> 'active'))
            OR (s.clubState = 'active' AND NOT (s.subscriptionStatus = 'active' AND s.plan <=> 'habla'))
         LIMIT 100`
      )
      for (const row of rows) {
        const action = row.shouldHave ? 'activate' : 'deactivate'
        try {
          await b2c.call('/api/internal/club/member', {
            method: 'POST',
            body: { email: row.email, full_name: row.fullName, action, source: 'schule-habla' },
          })
          await pool.query('UPDATE schule_subscriptions SET clubState = ? WHERE userId = ?', [row.shouldHave ? 'active' : 'inactive', row.userId])
          console.log(`[club] ${action} ok: ${row.email}`)
        } catch (err) {
          console.error(`[club] ${action} failed for ${row.email}:`, err.code || err.message)
          // Primera vez que falla un alta: aviso por correo para darla a mano.
          // Se sigue reintentando cada hora.
          if (row.shouldHave && row.clubState === null) {
            await pool.query("UPDATE schule_subscriptions SET clubState = 'pending' WHERE userId = ?", [row.userId]).catch(() => {})
            notifyClubSignup(row.userId)
          }
        }
      }
    } catch (err) {
      console.error('[club] sync failed:', err.message)
    } finally {
      running = false
    }
  }

  cron.schedule('35 * * * *', sync)
  return { sync }
}
