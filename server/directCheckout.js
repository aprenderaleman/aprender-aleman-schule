// Pago directo: el visitante paga en Stripe sin crear cuenta antes. Cuando
// Stripe confirma el pago, aquí se crea la cuenta (si no existe), se guarda
// la compra y se envía el correo de bienvenida con un enlace de un solo uso
// para crear la contraseña.
//
// Nada de esto llama a la API de Stripe: todo sale del aviso (webhook), así
// que el alta funciona aunque la clave del servidor falle.

import crypto from 'node:crypto'

const TOKEN_DAYS = 7          // validez del enlace del correo
const SESSION_HOURS = 24      // validez de la página de vuelta de Stripe
const SESSION_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/

const sha = s => crypto.createHash('sha256').update(s).digest('hex')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const PLAN_INFO = {
  entrena: { name: 'Schule', hans: false, club: false },
  profe: { name: 'Schule + Hans', hans: true, club: false },
  habla: { name: 'Schule + Hans + Club', hans: true, club: true },
  anual: { name: 'Schule + Hans · Anual', hans: true, club: false },
}

export function welcomeEmail({ name, email, plan, url, newAccount, frontendUrl }) {
  const info = PLAN_INFO[plan] || { name: 'Schule', hans: false, club: false }
  const first = esc(String(name || '').trim().split(/\s+/)[0] || '')
  const steps = []
  if (newAccount) {
    steps.push(['Crea tu contraseña', `Pulsa el botón de arriba. El enlace es personal, solo sirve una vez y caduca en ${TOKEN_DAYS} días.`])
    steps.push(['Entra cuando quieras', `Desde entonces entras en ${frontendUrl.replace(/^https?:\/\//, '')} con tu email <strong>${esc(email)}</strong> y tu contraseña.`])
  } else {
    steps.push(['Entra con tu cuenta de siempre', `Tu plan ya está activo en la cuenta de <strong>${esc(email)}</strong>. Entra con tu contraseña habitual.`])
  }
  steps.push(['Empieza por tu nivel', 'En tu panel verás el siguiente ejercicio. Si no sabes tu nivel, haz el test de nivel y te colocamos.'])
  if (info.hans) steps.push(['Habla con Hans, tu profe de IA', 'Pulsa «Hans» en el menú. La primera vez, crea tu cuenta de Hans con este mismo email y tendrás el acceso incluido.'])
  if (info.club) steps.push(['Apúntate al Club de conversación', 'En tu panel verás la tarjeta del Club con los próximos sábados. Pulsa «Me apunto» en los que quieras asistir.'])

  const cta = newAccount ? 'Crear mi contraseña y entrar' : 'Entrar a Schule'
  const subject = newAccount ? 'Bienvenido a Schule: crea tu contraseña' : 'Tu plan de Schule ya está activo'
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#F5F7FB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;padding:32px 20px">
    <tr><td style="text-align:center;padding-bottom:20px">
      <h1 style="margin:0;color:#0F2847;font-size:28px;letter-spacing:-0.02em">Schule</h1>
      <p style="margin:4px 0 0;color:#64748B;font-size:12px">de Aprender-Aleman.de</p>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:16px;padding:28px;color:#1A1D29;line-height:1.55;font-size:15px">
      <p style="margin-top:0">Hola${first ? ' ' + first : ''}:</p>
      <p>Hemos recibido tu pago. Tu plan <strong>${esc(info.name)}</strong> ya está activo.</p>
      <p style="text-align:center;margin:28px 0">
        <a href="${url}" style="display:inline-block;background:#F4A261;color:#1A1D29;padding:14px 28px;border-radius:12px;text-decoration:none;font-weight:700">${cta}</a>
      </p>
      <p style="margin-bottom:8px"><strong>Tus datos de acceso</strong></p>
      <p style="margin:0">Email: <strong>${esc(email)}</strong><br>Web: <a href="${frontendUrl}" style="color:#0F2847">${frontendUrl.replace(/^https?:\/\//, '')}</a></p>
      <p style="margin:24px 0 8px"><strong>Cómo empezar</strong></p>
      <ol style="padding-left:20px;margin:0">
        ${steps.map(([t, d]) => `<li style="margin-bottom:10px"><strong>${t}.</strong> ${d}</li>`).join('\n        ')}
      </ol>
      <hr style="border:none;border-top:1px solid #E2E8F0;margin:24px 0">
      <p style="color:#64748B;font-size:13px;margin:0">Tienes 14 días de garantía: si Schule no es para ti, <a href="https://aprender-aleman.de/contacto" style="color:#0F2847">escríbenos</a> y te devolvemos el 100 %. Desde tu perfil puedes gestionar o cancelar tu suscripción.</p>
      ${newAccount ? `<p style="color:#64748B;font-size:12px;margin:16px 0 0">Si el botón no funciona, copia esta dirección en tu navegador:<br><span style="word-break:break-all;color:#0F2847">${url}</span></p>` : ''}
    </td></tr>
  </table>
</body></html>`
  const text = [
    `Hola${first ? ' ' + first : ''}:`,
    `Hemos recibido tu pago. Tu plan ${info.name} ya está activo.`,
    `${cta}: ${url}`,
    `Tu email de acceso: ${email}`,
    ...steps.map(([t, d], i) => `${i + 1}. ${t}. ${d.replace(/<[^>]+>/g, '')}`),
    'Tienes 14 días de garantía: si Schule no es para ti, escríbenos en https://aprender-aleman.de/contacto y te devolvemos el 100 %.',
  ].join('\n\n')
  return { subject, html, text }
}

export function setupDirectCheckout(app, { pool, sendEmail, bcrypt, jwt, jwtSecret, getSubscriptionInfo, normalizePlan, frontendUrl }) {
  // Límite por IP: la página de vuelta consulta el estado cada pocos segundos.
  const hits = new Map()
  const limiter = (max, windowMs) => (req, res, next) => {
    const key = max + ':' + req.ip, now = Date.now()
    const recent = (hits.get(key) || []).filter(t => now - t < windowMs)
    if (recent.length >= max) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' })
    recent.push(now); hits.set(key, recent)
    if (hits.size > 5000) hits.clear()
    next()
  }

  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS schule_checkouts (
      sessionId VARCHAR(255) NOT NULL PRIMARY KEY,
      userId VARCHAR(64) NOT NULL,
      email VARCHAR(255) NOT NULL,
      plan VARCHAR(20) NULL,
      newAccount TINYINT(1) NOT NULL DEFAULT 0,
      tokenHash CHAR(64) NULL,
      tokenExpiresAt DATETIME NULL,
      passwordSetAt DATETIME NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_token (tokenHash),
      INDEX idx_user (userId)
    )`).catch(err => console.error('[checkout] no se pudo crear schule_checkouts:', err.message))

  async function createUser({ email, name }) {
    const userId = crypto.randomUUID()
    // Contraseña aleatoria que nadie conoce: el alumno crea la suya con el
    // enlace de bienvenida.
    const hashed = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10)
    const now = new Date()
    const conn = await pool.getConnection()
    try {
      await conn.beginTransaction()
      await conn.query('SET FOREIGN_KEY_CHECKS=0')
      await conn.query(
        'INSERT INTO users (id, fullName, email, password, role, status, studentId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [userId, name, email, hashed, 'schule_student', 'active', null, now, now]
      )
      await conn.query('SET FOREIGN_KEY_CHECKS=1')
      await conn.query('INSERT INTO schule_progress (userId) VALUES (?)', [userId])
      await conn.commit()
    } catch (err) {
      await conn.rollback().catch(() => {})
      await conn.query('SET FOREIGN_KEY_CHECKS=1').catch(() => {})
      throw err
    } finally {
      conn.release()
    }
    return userId
  }

  // Llamado desde el webhook con una sesión de pago de Schule ya completada.
  // Devuelve el id del usuario al que pertenece la compra, creándolo si hace
  // falta. Es idempotente: Stripe puede repetir el aviso.
  async function resolveUser(session, knownUserId = null) {
    await ready
    const [seen] = await pool.query('SELECT userId FROM schule_checkouts WHERE sessionId = ? LIMIT 1', [session.id])
    if (seen.length > 0) return seen[0].userId

    const email = String(session.customer_details?.email || session.customer_email || '').trim().toLowerCase()
    const plan = normalizePlan(session.metadata?.plan)
    let userId = knownUserId
    let newAccount = false
    let name = String(session.customer_details?.name || '').trim().slice(0, 120)

    if (userId) {
      const [u] = await pool.query('SELECT id, fullName FROM users WHERE id = ? LIMIT 1', [userId])
      if (u.length === 0) userId = null
      else name = u[0].fullName || name
    }
    if (!userId && email) {
      const [u] = await pool.query('SELECT id, fullName FROM users WHERE email = ? LIMIT 1', [email])
      if (u.length > 0) { userId = u[0].id; name = u[0].fullName || name }
    }
    if (!userId) {
      if (!email) return null
      if (!name) name = email.split('@')[0]
      try {
        userId = await createUser({ email, name })
        newAccount = true
      } catch (err) {
        // Dos avisos a la vez: el otro ya creó la cuenta.
        const [u] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email])
        if (u.length === 0) throw err
        userId = u[0].id
      }
    }

    let rawToken = null
    if (newAccount) rawToken = crypto.randomBytes(32).toString('hex')
    const [ins] = await pool.query(
      `INSERT IGNORE INTO schule_checkouts (sessionId, userId, email, plan, newAccount, tokenHash, tokenExpiresAt)
       VALUES (?, ?, ?, ?, ?, ?, ${rawToken ? `DATE_ADD(NOW(), INTERVAL ${TOKEN_DAYS} DAY)` : 'NULL'})`,
      [session.id, userId, email, plan, newAccount ? 1 : 0, rawToken ? sha(rawToken) : null]
    )
    if (ins.affectedRows === 0) return userId // aviso repetido: el correo ya salió

    if (email) {
      const url = newAccount ? `${frontendUrl}/bienvenida?acceso=${rawToken}` : `${frontendUrl}/login`
      try {
        const tpl = welcomeEmail({ name, email, plan, url, newAccount, frontendUrl })
        await sendEmail({ to: email, subject: tpl.subject, html: tpl.html, text: tpl.text })
      } catch (err) {
        console.error('[checkout] no se pudo enviar la bienvenida a', email, ':', err.message)
      }
    }
    console.log(`[checkout] compra ${session.id}: usuario ${userId} (${newAccount ? 'cuenta nueva' : 'cuenta existente'}), plan ${plan || '?'}`)
    return userId
  }

  async function findRow({ sessionId, token }) {
    await ready
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      const [r] = await pool.query(
        `SELECT *, (tokenExpiresAt > NOW()) AS valid FROM schule_checkouts WHERE tokenHash = ? LIMIT 1`, [sha(token)])
      return r[0] || null
    }
    if (sessionId && SESSION_RE.test(sessionId)) {
      const [r] = await pool.query(
        `SELECT *, (createdAt > DATE_SUB(NOW(), INTERVAL ${SESSION_HOURS} HOUR)) AS valid FROM schule_checkouts WHERE sessionId = ? LIMIT 1`, [sessionId])
      return r[0] || null
    }
    return null
  }

  const publicState = row => ({
    state: 'ready',
    email: row.email,
    plan: row.plan,
    newAccount: !!row.newAccount,
    needsPassword: !!row.newAccount && !row.passwordSetAt && !!row.valid,
    expired: !!row.newAccount && !row.passwordSetAt && !row.valid,
  })

  // La página de vuelta de Stripe pregunta aquí hasta que llega el aviso.
  app.get('/api/checkout/status', limiter(90, 5 * 60_000), async (req, res) => {
    try {
      const sessionId = String(req.query.session_id || '')
      const token = String(req.query.acceso || '')
      if (!SESSION_RE.test(sessionId) && !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: 'Enlace no válido.' })
      const row = await findRow({ sessionId, token })
      if (!row) return res.json({ state: token ? 'invalid' : 'pending' })
      res.json(publicState(row))
    } catch (err) {
      console.error('[checkout] status error:', err.message)
      res.status(500).json({ error: 'Error interno.' })
    }
  })

  app.post('/api/checkout/set-password', limiter(10, 15 * 60_000), async (req, res) => {
    try {
      const password = String(req.body?.password || '')
      if (password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' })
      const row = await findRow({ sessionId: String(req.body?.session_id || ''), token: String(req.body?.acceso || '') })
      if (!row) return res.status(404).json({ error: 'Este enlace no es válido.' })
      if (!row.newAccount || row.passwordSetAt) {
        return res.status(409).json({ error: 'Esta cuenta ya tiene contraseña. Inicia sesión con tu email.', code: 'already_set' })
      }
      if (!row.valid) return res.status(410).json({ error: 'Este enlace ha caducado. En la pantalla de inicio de sesión puedes pedir un enlace de acceso a tu email.', code: 'expired' })

      // Solo una petición gana: marca primero, cambia la contraseña después.
      const [claim] = await pool.query(
        'UPDATE schule_checkouts SET passwordSetAt = NOW() WHERE sessionId = ? AND passwordSetAt IS NULL', [row.sessionId])
      if (claim.affectedRows === 0) return res.status(409).json({ error: 'Esta cuenta ya tiene contraseña. Inicia sesión con tu email.', code: 'already_set' })
      const hashed = await bcrypt.hash(password, 10)
      await pool.query('UPDATE users SET password = ?, updatedAt = NOW() WHERE id = ?', [hashed, row.userId])
      // Las demás compras de este usuario ya no necesitan contraseña.
      await pool.query('UPDATE schule_checkouts SET passwordSetAt = NOW() WHERE userId = ? AND passwordSetAt IS NULL', [row.userId])

      const [users] = await pool.query('SELECT * FROM users WHERE id = ? LIMIT 1', [row.userId])
      const user = users[0]
      if (!user || user.status !== 'active') return res.status(403).json({ error: 'Tu cuenta no está activa.' })
      const level = user.level ? String(user.level).toUpperCase() : 'A1'
      const token = jwt.sign(
        { id: user.id, email: user.email, fullName: user.fullName, role: user.role, studentId: user.studentId, level },
        jwtSecret, { expiresIn: '30d' })
      let subscription = null
      try {
        const sub = await getSubscriptionInfo(user.id)
        if (sub) subscription = { status: sub.status, plan: sub.plan, hasHans: sub.hasHans, hasClub: sub.hasClub, noTrial: sub.noTrial, refundableUntil: sub.refundableUntil, trialEndsAt: sub.trialEndsAt, trialActive: sub.trialActive, paid: sub.paid, ssoUser: sub.ssoUser, hasAccess: sub.hasAccess }
      } catch { /* /me lo reintenta */ }
      res.json({
        token,
        user: { id: user.id, name: user.fullName, email: user.email, role: user.role, level, studentId: user.studentId, classType: user.classType, subscription },
      })
    } catch (err) {
      console.error('[checkout] set-password error:', err.message)
      res.status(500).json({ error: 'No se pudo guardar la contraseña. Inténtalo de nuevo.' })
    }
  })

  return { resolveUser }
}
