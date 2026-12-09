// Club de conversación (plan Habla). El Club vive en la plataforma de la
// academia (b2c): aquí solo se mantiene al día quién debe tener acceso.
//
// Contrato con b2c (endpoint interno, misma clave que el resto de llamadas):
//   POST /api/internal/club/member
//   { email, full_name, action: 'activate' | 'deactivate', source: 'schule-habla' }
//   → 200 { ok: true }
//
// sync() compara lo que debería haber con lo último confirmado por b2c y
// envía solo las diferencias, así que se puede llamar las veces que haga
// falta: tras cada evento de Stripe y, por si b2c no respondió, cada hora.

import cron from 'node-cron'

export function setupClub({ pool, b2c, notifyClubSignup }) {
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
