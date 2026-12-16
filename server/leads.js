// Leads del test de nivel: guardado, email de resultado y cadena de seguimiento.
//
// El email de resultado (día 0) se envía siempre: es lo que el lead pidió.
// La cadena de seguimiento solo va a quien marcó el consentimiento, y solo
// corre con LEAD_SEQUENCE_ENABLED=true, para que nadie reciba correos de
// venta antes de que los textos estén aprobados.

import crypto from 'node:crypto'
import cron from 'node-cron'

const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://schule.aprender-aleman.de').replace(/\/$/, '')
const API_URL = (process.env.PUBLIC_API_URL || 'https://api-schule.aprender-aleman.de').replace(/\/$/, '')
// Textos aprobados el 2026-12-11: la secuencia corre salvo que se apague
// expresamente con LEAD_SEQUENCE_ENABLED=false.
const SEQUENCE_ENABLED = process.env.LEAD_SEQUENCE_ENABLED !== 'false'

const NEXT_LEVEL = { A1: 'A2', A2: 'B1', B1: 'B2', B2: 'C1', C1: 'C2' }
const LEVEL_MEANING = {
  A1: 'Estás empezando: entiendes frases muy básicas y puedes presentarte.',
  A2: 'Te defiendes en situaciones cotidianas: compras, citas, tu rutina.',
  B1: 'Puedes contar experiencias y dar tu opinión sobre temas conocidos.',
  B2: 'Entiendes textos complejos y conversas con soltura sobre casi todo.',
  C1: 'Usas el alemán con precisión en contextos académicos y profesionales.',
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const firstName = lead => (String(lead.name || '').trim().split(/\s+/)[0] || 'Hola')

function layout({ lead, body, cta, marketing }) {
  const button = cta
    ? `<p style="margin:28px 0"><a href="${cta.href}" style="background:#f97316;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:12px;display:inline-block">${esc(cta.label)}</a></p>`
    : ''
  const footer = marketing
    ? `<p style="font-size:12px;color:#9ca3af;margin-top:32px">Recibes este correo porque hiciste el test de nivel de Schule y aceptaste recibir consejos. <a href="${API_URL}/api/leads/unsubscribe?token=${lead.unsubToken}" style="color:#9ca3af">Darme de baja</a></p>`
    : `<p style="font-size:12px;color:#9ca3af;margin-top:32px">Recibes este correo porque pediste el resultado de tu test de nivel en Schule.</p>`
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f2937;line-height:1.6;font-size:16px">
<p style="font-weight:800;color:#f97316;font-size:20px;margin:0 0 20px">Schule <span style="font-weight:400;color:#9ca3af;font-size:12px">de Aprender-Aleman.de</span></p>
${body}
${button}
<p style="margin-top:24px">Un saludo,<br>El equipo de Schule, un producto de Aprender-Aleman.de</p>
${footer}
</div>`
}

const plansCta = { label: 'Ver planes', href: `${FRONTEND_URL}/pricing` }

export function resultEmail(lead) {
  const level = lead.level
  const next = NEXT_LEVEL[level]
  return {
    subject: `Tu nivel de alemán es ${level}`,
    html: layout({
      lead,
      marketing: false,
      cta: plansCta,
      body: `<p>${esc(firstName(lead))}, aquí tienes el resultado de tu test:</p>
<p style="font-size:34px;font-weight:800;margin:8px 0">${esc(level)}</p>
<p>${esc(LEVEL_MEANING[level] || '')}</p>
${next ? `<p>Tu siguiente meta es el <strong>${next}</strong>. En Schule tienes el curso completo de tu nivel, ejercicios que te corrigen al instante y simulacros de examen.</p>` : ''}
<p>Todos los planes tienen 14 días de garantía de devolución y puedes cancelar cuando quieras.</p>`,
    }),
  }
}

// Cadena de seguimiento: [días desde el test, plantilla].
export const SEQUENCE = [
  [1, lead => ({
    subject: `Lo que te separa del ${NEXT_LEVEL[lead.level] || 'siguiente nivel'}`,
    body: `<p>${esc(firstName(lead))}, ayer saliste en <strong>${esc(lead.level)}</strong>.</p>
<p>Para subir de nivel no hace falta estudiar más horas, sino practicar lo que fallas. Por eso en Schule cada ejercicio te dice por qué te equivocaste, y lo que fallas vuelve a aparecer a los pocos días hasta que se te queda.</p>
<p>Diez minutos al día bastan para notar la diferencia.</p>`,
    cta: plansCta,
  })],
  [3, lead => ({
    subject: 'Pregúntale a Hans lo que nunca te explicaron',
    body: `<p>${esc(firstName(lead))}, ¿por qué se dice «Ich bin müde» y no «Ich habe müde»?</p>
<p>Ese tipo de dudas son las que frenan a casi todo el mundo, y casi nunca hay a quién preguntarle en el momento.</p>
<p>Hans es el profe de IA de Schule. Le escribes en español o en alemán, a cualquier hora, y te responde en un alemán adaptado a tu nivel, traduciéndote lo difícil. Además sabe qué ejercicios has fallado.</p>
<p>Está incluido en el plan Schule + Hans, por 15 € al mes.</p>`,
    cta: plansCta,
  })],
  [5, lead => ({
    subject: '«Entiendo todo, pero no me sale hablar»',
    body: `<p>${esc(firstName(lead))}, es la frase que más oímos.</p>
<p>Para aprender alemán de verdad necesitas hablar más alemán, con más personas. Para eso existe el Club de conversación: cada sábado a las 16:00, una clase en vivo con un profesor alemán nativo y otros estudiantes como tú.</p>
<p>Está incluido en el plan Schule + Hans + Club.</p>`,
    cta: plansCta,
  })],
  [8, lead => ({
    subject: '¿Y si no es para mí?',
    body: `<p>${esc(firstName(lead))}, es normal dudar antes de pagar por algo que no has probado.</p>
<p>Por eso todos los planes de Schule tienen garantía de 14 días: si no te convence, <a href="https://aprender-aleman.de/contacto">nos escribes</a> y recuperas el 100 %. Sin explicaciones.</p>
<p>Y si te quedas, cancelas el día que quieras, tú mismo.</p>`,
    cta: plansCta,
  })],
  [12, lead => ({
    subject: 'Tu resultado del test sigue guardado',
    body: `<p>${esc(firstName(lead))}, tu nivel <strong>${esc(lead.level)}</strong> sigue guardado.</p>
<p>Si quieres empezar, tu curso te espera. Y si ahora no es el momento, no pasa nada: este es el último correo que te enviamos sobre el test.</p>`,
    cta: plansCta,
  })],
]

export function setupLeads(app, { pool, sendEmail }) {
  ;(async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_leads (
          id INT AUTO_INCREMENT PRIMARY KEY,
          email VARCHAR(255) NOT NULL,
          name VARCHAR(255) NULL,
          level VARCHAR(8) NULL,
          source VARCHAR(32) DEFAULT 'level-test',
          consent TINYINT(1) DEFAULT 0,
          consentAt DATETIME NULL,
          unsubToken VARCHAR(64) NOT NULL,
          unsubscribedAt DATETIME NULL,
          sequenceStep INT DEFAULT 0,
          lastEmailAt DATETIME NULL,
          createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
          updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_email (email),
          INDEX idx_sequence (consent, sequenceStep, createdAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `)
    } catch (err) {
      console.error('[leads] migration failed:', err.message)
    }
  })()

  // Guarda (o actualiza) el lead y envía el resultado. Repetir el test
  // reinicia la cadena, pero nunca reactiva a quien se dio de baja ni
  // retira un consentimiento ya dado.
  async function captureLevelTestLead({ email, name, level, consent }) {
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 255)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return null
    const cleanName = String(name || '').trim().slice(0, 255) || null
    const ok = consent ? 1 : 0
    await pool.query(
      `INSERT INTO schule_leads (email, name, level, consent, consentAt, unsubToken)
       VALUES (?, ?, ?, ?, IF(? = 1, NOW(), NULL), ?)
       ON DUPLICATE KEY UPDATE
         name = COALESCE(VALUES(name), name),
         level = VALUES(level),
         consentAt = IF(consent = 0 AND VALUES(consent) = 1, NOW(), consentAt),
         consent = GREATEST(consent, VALUES(consent)),
         sequenceStep = 0,
         createdAt = NOW()`,
      [cleanEmail, cleanName, level, ok, ok, crypto.randomBytes(24).toString('hex')]
    )
    const [rows] = await pool.query('SELECT * FROM schule_leads WHERE email = ? LIMIT 1', [cleanEmail])
    const lead = rows[0]
    if (!lead) return null
    const mail = resultEmail(lead)
    sendEmail({ to: lead.email, subject: mail.subject, html: mail.html })
      .then(() => pool.query('UPDATE schule_leads SET lastEmailAt = NOW() WHERE id = ?', [lead.id]))
      .catch(err => console.error('[leads] result email failed:', err.message))
    return lead
  }

  app.get('/api/leads/unsubscribe', async (req, res) => {
    const token = String(req.query.token || '')
    let done = false
    try {
      if (/^[a-f0-9]{48}$/.test(token)) {
        const [r] = await pool.query(
          'UPDATE schule_leads SET unsubscribedAt = COALESCE(unsubscribedAt, NOW()) WHERE unsubToken = ?',
          [token]
        )
        done = r.affectedRows > 0
      }
    } catch (err) {
      console.error('[leads] unsubscribe failed:', err.message)
    }
    res.status(done ? 200 : 404).type('html').send(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Schule</title>
<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:460px;margin:80px auto;padding:24px;text-align:center;color:#1f2937">
<p style="font-weight:800;color:#f97316;font-size:22px">Schule</p>
<p>${done ? 'Listo. No volverás a recibir correos de seguimiento.' : 'Este enlace de baja no es válido o ya caducó.'}</p></div>`
    )
  })

  async function runSequence() {
    try {
      const [leads] = await pool.query(
        `SELECT l.* FROM schule_leads l
         WHERE l.consent = 1 AND l.unsubscribedAt IS NULL AND l.sequenceStep < ?
           AND (l.lastEmailAt IS NULL OR l.lastEmailAt < DATE_SUB(NOW(), INTERVAL 20 HOUR))
         ORDER BY l.createdAt ASC LIMIT 200`,
        [SEQUENCE.length]
      )
      // Quien ya es suscriptor o alumno de la academia no recibe la secuencia.
      // Se cruza en memoria para no depender del cotejamiento de las tablas.
      const [members] = leads.length ? await pool.query(
        `SELECT LOWER(u.email) AS email FROM users u JOIN schule_subscriptions s ON s.userId = u.id
          WHERE s.subscriptionStatus = 'active' OR s.ssoUser = 1`
      ) : [[]]
      const memberEmails = new Set(members.map(m => m.email))
      let sent = 0
      for (const lead of leads) {
        if (sent >= 50) break
        if (memberEmails.has(String(lead.email).toLowerCase())) continue
        const [days, template] = SEQUENCE[lead.sequenceStep]
        if (Date.now() - new Date(lead.createdAt).getTime() < days * 86400000) continue
        const mail = template(lead)
        // Avanzar el paso antes de enviar: si el envío falla, el lead pierde
        // un correo, pero nunca recibe el mismo dos veces.
        const [r] = await pool.query(
          'UPDATE schule_leads SET sequenceStep = sequenceStep + 1, lastEmailAt = NOW() WHERE id = ? AND sequenceStep = ?',
          [lead.id, lead.sequenceStep]
        )
        if (r.affectedRows !== 1) continue
        try {
          await sendEmail({ to: lead.email, subject: mail.subject, html: layout({ lead, body: mail.body, cta: mail.cta, marketing: true }) })
          sent++
        } catch (err) {
          console.error('[leads] sequence email failed:', lead.id, err.message)
        }
      }
      if (sent) console.log(`[leads] sequence: ${sent} emails sent`)
    } catch (err) {
      console.error('[leads] sequence run failed:', err.message)
    }
  }

  if (SEQUENCE_ENABLED) {
    cron.schedule('20 * * * *', runSequence)
    console.log('[leads] follow-up sequence enabled')
  }

  return { captureLevelTestLead, runSequence }
}
