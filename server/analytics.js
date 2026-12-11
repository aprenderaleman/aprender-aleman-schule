// Analítica propia del embudo de venta: visitas, test de nivel, leads, altas
// y compras. Sin cookies ni identificadores persistentes: el «visitante» es un
// hash diario de IP + navegador que no se puede revertir ni seguir de un día
// a otro. Las compras, leads y altas salen de la base de datos (fuente
// fiable); los eventos del navegador solo aportan visitas y origen.
import crypto from 'crypto'

const EVENTS = new Set(['page_view', 'cta_click', 'test_start', 'lead', 'signup', 'begin_checkout', 'purchase'])
const BOT_RE = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|facebookexternalhit|curl|wget|python|axios/i
const SALT = process.env.ANALYTICS_SALT || process.env.JWT_SECRET || 'schule-analytics'

const clean = (v, max) => {
  if (typeof v !== 'string') return null
  const s = v.trim().slice(0, max)
  return s || null
}

// Límite sencillo en memoria: 120 eventos por minuto y origen.
const hits = new Map()
function limited(key) {
  const now = Date.now()
  const h = hits.get(key)
  if (!h || now - h.t > 60_000) { hits.set(key, { t: now, n: 1 }); return false }
  h.n += 1
  return h.n > 120
}
setInterval(() => {
  const now = Date.now()
  for (const [k, h] of hits) if (now - h.t > 60_000) hits.delete(k)
}, 60_000).unref()

export function setupAnalytics(app, { pool, authMiddleware, adminMiddleware, planPriceEur = {} }) {
  ;(async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_events (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          day DATE NOT NULL,
          event VARCHAR(32) NOT NULL,
          visitor CHAR(16) NOT NULL,
          path VARCHAR(120) NULL,
          source VARCHAR(64) NULL,
          medium VARCHAR(64) NULL,
          campaign VARCHAR(120) NULL,
          plan VARCHAR(16) NULL,
          createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_day_event (day, event),
          INDEX idx_day_visitor (day, visitor)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `)
    } catch (err) {
      console.error('[analytics] migration failed:', err.message)
    }
  })()

  // Recogida de eventos. Pública y tolerante: nunca devuelve error al navegador.
  app.post('/api/t', async (req, res) => {
    res.status(204).end()
    try {
      const ua = String(req.headers['user-agent'] || '')
      if (!ua || BOT_RE.test(ua)) return
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || ''
      if (limited(ip)) return
      const b = req.body || {}
      if (!EVENTS.has(b.event)) return
      const day = new Date().toISOString().slice(0, 10)
      const visitor = crypto.createHash('sha256').update(`${SALT}|${day}|${ip}|${ua}`).digest('hex').slice(0, 16)
      await pool.query(
        'INSERT INTO schule_events (day, event, visitor, path, source, medium, campaign, plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [day, b.event, visitor, clean(b.path, 120), clean(b.source, 64), clean(b.medium, 64), clean(b.campaign, 120), clean(b.plan, 16)]
      )
    } catch (err) {
      console.warn('[analytics] event not stored:', err.message)
    }
  })

  // Panel de marketing para administración.
  app.get('/api/admin/marketing', authMiddleware, adminMiddleware, async (req, res) => {
    try {
      const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30
      const q = async (sql, params = []) => (await pool.query(sql, params))[0]
      const since = 'DATE_SUB(CURDATE(), INTERVAL ? DAY)'
      const d = days - 1

      const [visits] = await q(
        `SELECT COUNT(DISTINCT CONCAT(day, visitor)) AS visitors, COUNT(*) AS views
           FROM schule_events WHERE event = 'page_view' AND day >= ${since}`, [d])
      const [testStarts] = await q(
        `SELECT COUNT(DISTINCT CONCAT(day, visitor)) AS n FROM schule_events
          WHERE event = 'page_view' AND path = '/test-de-nivel' AND day >= ${since}`, [d])
      const [planViews] = await q(
        `SELECT COUNT(DISTINCT CONCAT(day, visitor)) AS n FROM schule_events
          WHERE event IN ('cta_click', 'begin_checkout') AND day >= ${since}`, [d])
      const [checkouts] = await q(
        `SELECT COUNT(DISTINCT CONCAT(day, visitor)) AS n FROM schule_events
          WHERE event = 'begin_checkout' AND day >= ${since}`, [d])

      const [leads] = await q(
        `SELECT COUNT(*) AS n, COALESCE(SUM(consent = 1), 0) AS consented
           FROM schule_leads WHERE createdAt >= ${since}`, [d])
      const [signups] = await q(
        `SELECT COUNT(*) AS n FROM users u JOIN schule_subscriptions s ON s.userId = u.id
          WHERE s.ssoUser = 0 AND u.role = 'schule_student' AND u.createdAt >= ${since}`, [d])
      const purchasesByPlan = await q(
        `SELECT COALESCE(plan, 'profe') AS plan, COUNT(*) AS n, COALESCE(SUM(refundedAt IS NOT NULL), 0) AS refunded
           FROM schule_subscriptions
          WHERE ssoUser = 0 AND subscribedAt IS NOT NULL AND subscribedAt >= ${since}
          GROUP BY COALESCE(plan, 'profe')`, [d])
      const activeByPlan = await q(
        `SELECT COALESCE(plan, 'profe') AS plan, COUNT(*) AS n FROM schule_subscriptions
          WHERE ssoUser = 0 AND subscriptionStatus = 'active' AND stripeSubscriptionId IS NOT NULL
          GROUP BY COALESCE(plan, 'profe')`)

      // Leads del test que acaban registrándose o comprando (mismo email), en
      // el periodo y en total. Se cruza en memoria para no depender de que las
      // dos tablas compartan cotejamiento.
      const leadRows = await q(`SELECT LOWER(email) AS email, createdAt >= ${since} AS inPeriod FROM schule_leads`, [d])
      const accountRows = await q(
        `SELECT LOWER(u.email) AS email, (s.subscribedAt IS NOT NULL) AS bought
           FROM users u JOIN schule_subscriptions s ON s.userId = u.id WHERE s.ssoUser = 0`)
      const accounts = new Map(accountRows.map(r => [r.email, Number(r.bought) === 1]))
      const leadPeriod = { leads: 0, registered: 0, bought: 0 }
      const leadAll = { leads: 0, registered: 0, bought: 0 }
      for (const r of leadRows) {
        for (const t of (Number(r.inPeriod) === 1 ? [leadAll, leadPeriod] : [leadAll])) {
          t.leads += 1
          if (accounts.has(r.email)) t.registered += 1
          if (accounts.get(r.email)) t.bought += 1
        }
      }

      const sequence = await q(
        `SELECT sequenceStep AS step, COUNT(*) AS n FROM schule_leads
          WHERE consent = 1 AND unsubscribedAt IS NULL GROUP BY sequenceStep ORDER BY sequenceStep`)
      const [unsub] = await q('SELECT COUNT(*) AS n FROM schule_leads WHERE unsubscribedAt IS NOT NULL')

      const byDayVisits = await q(
        `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS date, COUNT(DISTINCT visitor) AS visitors
           FROM schule_events WHERE event = 'page_view' AND day >= ${since} GROUP BY day`, [d])
      const byDayLeads = await q(
        `SELECT DATE_FORMAT(createdAt, '%Y-%m-%d') AS date, COUNT(*) AS n
           FROM schule_leads WHERE createdAt >= ${since} GROUP BY date`, [d])
      const byDayPurchases = await q(
        `SELECT DATE_FORMAT(subscribedAt, '%Y-%m-%d') AS date, COUNT(*) AS n
           FROM schule_subscriptions WHERE ssoUser = 0 AND subscribedAt >= ${since} GROUP BY date`, [d])

      const sources = await q(
        `SELECT COALESCE(source, 'directo') AS source,
                COUNT(DISTINCT CASE WHEN event = 'page_view' THEN CONCAT(day, visitor) END) AS visitors,
                COALESCE(SUM(event = 'lead'), 0) AS leads,
                COALESCE(SUM(event = 'signup'), 0) AS signups,
                COALESCE(SUM(event = 'purchase'), 0) AS purchases
           FROM schule_events WHERE day >= ${since}
          GROUP BY COALESCE(source, 'directo') ORDER BY visitors DESC LIMIT 12`, [d])
      const campaigns = await q(
        `SELECT campaign,
                COUNT(DISTINCT CASE WHEN event = 'page_view' THEN CONCAT(day, visitor) END) AS visitors,
                COALESCE(SUM(event = 'lead'), 0) AS leads,
                COALESCE(SUM(event = 'purchase'), 0) AS purchases
           FROM schule_events WHERE day >= ${since} AND campaign IS NOT NULL
          GROUP BY campaign ORDER BY visitors DESC LIMIT 12`, [d])

      // Serie diaria completa (los días sin datos también salen, a cero).
      const idx = rows => Object.fromEntries(rows.map(r => [r.date, Number(r.visitors ?? r.n)]))
      const v = idx(byDayVisits), l = idx(byDayLeads), p = idx(byDayPurchases)
      const series = []
      for (let i = d; i >= 0; i--) {
        const date = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10)
        series.push({ date, visitors: v[date] || 0, leads: l[date] || 0, purchases: p[date] || 0 })
      }

      const num = x => Number(x || 0)
      const purchases = purchasesByPlan.reduce((a, r) => a + num(r.n), 0)
      const refunds = purchasesByPlan.reduce((a, r) => a + num(r.refunded), 0)
      const revenue = purchasesByPlan.reduce((a, r) => a + (num(r.n) - num(r.refunded)) * (planPriceEur[r.plan] || 0), 0)
      const mrr = activeByPlan.reduce((a, r) => a + num(r.n) * (r.plan === 'anual' ? (planPriceEur.anual || 0) / 12 : (planPriceEur[r.plan] || 0)), 0)

      res.json({
        days,
        totals: {
          visitors: num(visits.visitors), pageViews: num(visits.views),
          testVisitors: num(testStarts.n), planClicks: num(planViews.n), checkouts: num(checkouts.n),
          leads: num(leads.n), leadsConsented: num(leads.consented),
          signups: num(signups.n), purchases, refunds, revenue: Math.round(revenue),
          activeSubscribers: activeByPlan.reduce((a, r) => a + num(r.n), 0), mrr: Math.round(mrr),
        },
        leadConversion: {
          period: { leads: num(leadPeriod.leads), registered: num(leadPeriod.registered), bought: num(leadPeriod.bought) },
          allTime: { leads: num(leadAll.leads), registered: num(leadAll.registered), bought: num(leadAll.bought) },
        },
        purchasesByPlan: purchasesByPlan.map(r => ({ plan: r.plan, n: num(r.n), refunded: num(r.refunded) })),
        activeByPlan: activeByPlan.map(r => ({ plan: r.plan, n: num(r.n) })),
        sequence: { steps: sequence.map(r => ({ step: num(r.step), n: num(r.n) })), unsubscribed: num(unsub.n), enabled: process.env.LEAD_SEQUENCE_ENABLED !== 'false' },
        series,
        sources: sources.map(r => ({ source: r.source, visitors: num(r.visitors), leads: num(r.leads), signups: num(r.signups), purchases: num(r.purchases) })),
        campaigns: campaigns.map(r => ({ campaign: r.campaign, visitors: num(r.visitors), leads: num(r.leads), purchases: num(r.purchases) })),
      })
    } catch (err) {
      console.error('[analytics] marketing stats failed:', err)
      res.status(500).json({ error: 'No se pudieron cargar los datos de marketing.' })
    }
  })
}
