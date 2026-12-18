// «Mein Wortschatz»: el vocabulario propio de cada alumno.
//
// El alumno guarda palabras (desde las tablas de los Cursos, tocando una
// palabra de un texto, desde la corrección de un simulacro, de una lista de
// su profe o a mano) y las repasa con repetición espaciada:
//   nueva → 1 d → 3 d → 7 d → 14 d → 30 d → 60 d. Un fallo la devuelve al inicio.
// Las primeras veces basta reconocerla; a partir del tercer acierto hay que
// escribirla, que es lo que piden Schreiben y Sprechen.
//
// También vive aquí el avance de las Karteikarten fijas (antes solo estaba
// en el navegador y se perdía al cambiar de dispositivo).

import crypto from 'crypto'

const STEP_DAYS = [0, 1, 3, 7, 14, 30, 60]
const LEARNED_STEP = 4          // superó el repaso de la semana
const RETRY_MINUTES = 10        // tras un fallo vuelve a salir enseguida
const MAX_WORDS = 3000
const LOOKUPS_PER_DAY = 80
const LOOKUP_ENDPOINT = 'vocab-lookup'
const SOURCES = ['kurs', 'pruefung', 'text', 'liste', 'manual']
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']

const clean = (v, max) => String(v ?? '').replace(/[*_=~]{2}/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
export const wordKey = de => clean(de, 191).toLowerCase()
const num = x => Number(x || 0)

function normItem(raw, defaults = {}) {
  const de = clean(raw?.de, 160)
  const es = clean(raw?.es, 255)
  if (!de || !es) return null
  const source = SOURCES.includes(raw?.source) ? raw.source : (defaults.source || 'manual')
  const level = LEVELS.includes(String(raw?.level || '').toUpperCase()) ? String(raw.level).toUpperCase() : (defaults.level || null)
  return {
    de, es, key: wordKey(de),
    example: clean(raw?.example, 400) || null,
    note: clean(raw?.note, 255) || null,
    source, level,
    sourceRef: clean(raw?.sourceRef ?? defaults.sourceRef, 120) || null,
  }
}

export function setupVocab(app, {
  pool, authMiddleware, subscriptionMiddleware, blockIfReadOnly, staffOnly, adminMiddleware,
  aiRateLimit, callAnthropicRaw, recordAIUsage, model, hasAI,
}) {
  const ready = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_vocab (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          userId VARCHAR(191) NOT NULL,
          wordKey VARCHAR(191) NOT NULL,
          de VARCHAR(191) NOT NULL,
          es VARCHAR(255) NOT NULL,
          example VARCHAR(400) NULL,
          note VARCHAR(255) NULL,
          source VARCHAR(16) NOT NULL DEFAULT 'manual',
          sourceRef VARCHAR(120) NULL,
          level VARCHAR(4) NULL,
          step INT NOT NULL DEFAULT 0,
          dueAt DATETIME NOT NULL,
          reviews INT NOT NULL DEFAULT 0,
          lapses INT NOT NULL DEFAULT 0,
          lastReviewedAt DATETIME NULL,
          learnedAt DATETIME NULL,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_user_word (userId, wordKey),
          INDEX idx_user_due (userId, dueAt)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_vocab_reviews (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          userId VARCHAR(191) NOT NULL,
          vocabId BIGINT NOT NULL,
          day DATE NOT NULL,
          ok TINYINT(1) NOT NULL,
          mode VARCHAR(8) NOT NULL DEFAULT 'flip',
          stepBefore INT NOT NULL DEFAULT 0,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_user_day (userId, day),
          INDEX idx_day (day)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_vocab_lists (
          id INT AUTO_INCREMENT PRIMARY KEY,
          ownerId VARCHAR(191) NOT NULL,
          ownerName VARCHAR(191) NULL,
          title VARCHAR(120) NOT NULL,
          description VARCHAR(255) NULL,
          level VARCHAR(4) NULL,
          code VARCHAR(16) NOT NULL,
          items MEDIUMTEXT NOT NULL,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uniq_code (code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_vocab_lookup (
          keyHash CHAR(64) NOT NULL PRIMARY KEY,
          payload TEXT NOT NULL,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
      await pool.query(`
        CREATE TABLE IF NOT EXISTS schule_flashcard_progress (
          userId VARCHAR(191) NOT NULL,
          cardId VARCHAR(191) NOT NULL,
          intervalDays INT NOT NULL DEFAULT 0,
          repetition INT NOT NULL DEFAULT 0,
          easeFactor DECIMAL(4,2) NOT NULL DEFAULT 2.50,
          nextReview BIGINT NOT NULL DEFAULT 0,
          updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (userId, cardId)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
    } catch (err) { console.error('[vocab] schema:', err.message) }
  })()

  const student = [authMiddleware, subscriptionMiddleware]
  const studentWrite = [authMiddleware, subscriptionMiddleware, blockIfReadOnly]
  const fail = (res, where, err) => { console.error(`[vocab] ${where}:`, err.message); res.status(500).json({ error: 'No se pudo completar. Inténtalo de nuevo.' }) }

  const publicWord = r => ({
    id: Number(r.id), de: r.de, es: r.es, example: r.example, note: r.note, source: r.source, sourceRef: r.sourceRef,
    level: r.level, step: r.step, reviews: r.reviews, lapses: r.lapses, dueAt: r.dueAt, learned: r.step >= LEARNED_STEP,
    due: new Date(r.dueAt).getTime() <= Date.now(), createdAt: r.createdAt,
  })

  async function counts(userId) {
    const [[c]] = await pool.query(
      `SELECT COUNT(*) AS total, COALESCE(SUM(dueAt <= NOW()), 0) AS due, COALESCE(SUM(step >= ?), 0) AS learned
         FROM schule_vocab WHERE userId = ?`, [LEARNED_STEP, userId])
    return { total: num(c.total), due: num(c.due), learned: num(c.learned) }
  }

  /** Guarda palabras sin tocar el avance de las que ya estaban. */
  async function saveWords(userId, items) {
    await ready
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM schule_vocab WHERE userId = ?', [userId])
    let room = MAX_WORDS - num(n)
    if (!items.length) return 0
    const [have] = await pool.query('SELECT wordKey FROM schule_vocab WHERE userId = ? AND wordKey IN (?)', [userId, items.map(i => i.key)])
    const seen = new Set(have.map(h => h.wordKey))
    let added = 0
    for (const it of items) {
      if (room <= 0) break
      if (seen.has(it.key)) continue
      seen.add(it.key)
      const [r] = await pool.query(
        `INSERT IGNORE INTO schule_vocab (userId, wordKey, de, es, example, note, source, sourceRef, level, dueAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [userId, it.key, it.de, it.es, it.example, it.note, it.source, it.sourceRef, it.level])
      if (r.affectedRows === 1) { added++; room-- }
    }
    return added
  }

  // ─── Alumno ──────────────────────────────────────────────────────────
  app.get('/api/vocab', ...student, async (req, res) => {
    try {
      await ready
      const [rows] = await pool.query('SELECT * FROM schule_vocab WHERE userId = ? ORDER BY createdAt DESC, id DESC LIMIT ?', [req.user.id, MAX_WORDS])
      res.json({ items: rows.map(publicWord), counts: await counts(req.user.id) })
    } catch (err) { fail(res, 'list', err) }
  })

  // Contador para el menú y el panel. También las claves guardadas, para que
  // los botones de «guardar» sepan qué palabras ya tiene.
  app.get('/api/vocab/summary', authMiddleware, async (req, res) => {
    try {
      await ready
      const [rows] = await pool.query('SELECT wordKey FROM schule_vocab WHERE userId = ? LIMIT ?', [req.user.id, MAX_WORDS])
      const [[d]] = await pool.query('SELECT COUNT(DISTINCT day) AS days FROM schule_vocab_reviews WHERE userId = ? AND day >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)', [req.user.id])
      const [[t]] = await pool.query('SELECT COUNT(*) AS n FROM schule_vocab_reviews WHERE userId = ? AND day = CURDATE()', [req.user.id])
      res.json({ ...(await counts(req.user.id)), keys: rows.map(r => r.wordKey), daysThisWeek: num(d.days), reviewedToday: num(t.n) })
    } catch (err) { fail(res, 'summary', err) }
  })

  app.post('/api/vocab', ...studentWrite, async (req, res) => {
    try {
      const raw = Array.isArray(req.body?.items) ? req.body.items.slice(0, 80) : [req.body]
      const items = raw.map(r => normItem(r)).filter(Boolean)
      if (!items.length) return res.status(400).json({ error: 'Falta la palabra o su traducción.' })
      const added = await saveWords(req.user.id, items)
      res.json({ ok: true, added, keys: items.map(i => i.key), counts: await counts(req.user.id) })
    } catch (err) { fail(res, 'save', err) }
  })

  app.put('/api/vocab/:id', ...studentWrite, async (req, res) => {
    try {
      const es = clean(req.body?.es, 255)
      if (!es) return res.status(400).json({ error: 'Falta la traducción.' })
      const [r] = await pool.query('UPDATE schule_vocab SET es = ?, example = ?, note = ? WHERE id = ? AND userId = ?',
        [es, clean(req.body?.example, 400) || null, clean(req.body?.note, 255) || null, parseInt(req.params.id), req.user.id])
      if (!r.affectedRows) return res.status(404).json({ error: 'Palabra no encontrada.' })
      res.json({ ok: true })
    } catch (err) { fail(res, 'edit', err) }
  })

  app.delete('/api/vocab/:id', ...studentWrite, async (req, res) => {
    try {
      const [r] = await pool.query('DELETE FROM schule_vocab WHERE id = ? AND userId = ?', [parseInt(req.params.id), req.user.id])
      if (!r.affectedRows) return res.status(404).json({ error: 'Palabra no encontrada.' })
      res.json({ ok: true, counts: await counts(req.user.id) })
    } catch (err) { fail(res, 'delete', err) }
  })

  // Tarjetas que tocan hoy. Primero las más atrasadas.
  app.get('/api/vocab/due', ...student, async (req, res) => {
    try {
      await ready
      const limit = Math.min(Math.max(parseInt(req.query.limit) || 15, 1), 50)
      const [rows] = await pool.query(
        'SELECT * FROM schule_vocab WHERE userId = ? AND dueAt <= NOW() ORDER BY dueAt ASC, id ASC LIMIT ?', [req.user.id, limit])
      res.json({ items: rows.map(publicWord), counts: await counts(req.user.id) })
    } catch (err) { fail(res, 'due', err) }
  })

  app.post('/api/vocab/:id/review', ...studentWrite, async (req, res) => {
    try {
      const id = parseInt(req.params.id)
      const ok = req.body?.ok === true
      const mode = req.body?.mode === 'write' ? 'write' : 'flip'
      const [rows] = await pool.query('SELECT id, step, learnedAt FROM schule_vocab WHERE id = ? AND userId = ? LIMIT 1', [id, req.user.id])
      const w = rows[0]
      if (!w) return res.status(404).json({ error: 'Palabra no encontrada.' })

      // «Me equivoqué al teclear»: deshace el fallo recién apuntado.
      if (req.body?.fix === true) {
        const [last] = await pool.query(
          `SELECT id, stepBefore FROM schule_vocab_reviews
            WHERE userId = ? AND vocabId = ? AND ok = 0 AND createdAt >= DATE_SUB(NOW(), INTERVAL 15 MINUTE)
            ORDER BY id DESC LIMIT 1`, [req.user.id, id])
        if (!last.length) return res.status(409).json({ error: 'Ya no se puede corregir esa respuesta.' })
        const fixed = Math.min(last[0].stepBefore + 1, STEP_DAYS.length - 1)
        const learnedFix = fixed >= LEARNED_STEP && !w.learnedAt
        await pool.query(
          `UPDATE schule_vocab SET step = ?, lapses = GREATEST(lapses - 1, 0), dueAt = DATE_ADD(NOW(), INTERVAL ? DAY)
                  ${learnedFix ? ', learnedAt = NOW()' : ''} WHERE id = ?`, [fixed, STEP_DAYS[fixed], id])
        await pool.query('UPDATE schule_vocab_reviews SET ok = 1 WHERE id = ?', [last[0].id])
        return res.json({ ok: true, step: fixed, nextInDays: STEP_DAYS[fixed], learnedNow: learnedFix })
      }

      const step = ok ? Math.min(w.step + 1, STEP_DAYS.length - 1) : 0
      const learnedNow = ok && step >= LEARNED_STEP && !w.learnedAt
      await pool.query(
        `UPDATE schule_vocab SET step = ?, reviews = reviews + 1, lapses = lapses + ?, lastReviewedAt = NOW(),
                dueAt = ${ok ? 'DATE_ADD(NOW(), INTERVAL ? DAY)' : 'DATE_ADD(NOW(), INTERVAL ? MINUTE)'}
                ${learnedNow ? ', learnedAt = NOW()' : ''}
          WHERE id = ?`,
        [step, ok ? 0 : 1, ok ? STEP_DAYS[step] : RETRY_MINUTES, id])
      await pool.query('INSERT INTO schule_vocab_reviews (userId, vocabId, day, ok, mode, stepBefore) VALUES (?, ?, CURDATE(), ?, ?, ?)',
        [req.user.id, id, ok ? 1 : 0, mode, w.step])
      res.json({ ok: true, step, nextInDays: ok ? STEP_DAYS[step] : 0, learnedNow })
    } catch (err) { fail(res, 'review', err) }
  })

  // ─── Traducir una palabra tocada en un texto ─────────────────────────
  const WORD_RE = /^[\p{L}][\p{L}\-' ]{0,59}$/u
  app.post('/api/vocab/lookup', ...studentWrite, aiRateLimit, async (req, res) => {
    try {
      await ready
      const word = clean(req.body?.word, 60)
      const sentence = clean(req.body?.sentence, 400)
      if (!WORD_RE.test(word) || word.split(' ').length > 4) return res.status(400).json({ error: 'Selecciona una sola palabra o una expresión corta.' })
      const keyHash = crypto.createHash('sha256').update(`v2|${word.toLowerCase()}|${sentence.toLowerCase()}`).digest('hex')
      const [hit] = await pool.query('SELECT payload FROM schule_vocab_lookup WHERE keyHash = ? LIMIT 1', [keyHash])
      if (hit.length) { try { return res.json({ ...JSON.parse(hit[0].payload), example: sentence || null, cached: true }) } catch { /* se vuelve a pedir */ } }

      if (!hasAI) return res.status(503).json({ error: 'El traductor no está disponible ahora.' })
      const [[u]] = await pool.query(
        'SELECT COUNT(*) AS n FROM schule_ai_usage WHERE userId = ? AND endpoint = ? AND cacheHit = 0 AND createdAt >= DATE_SUB(NOW(), INTERVAL 24 HOUR)',
        [req.user.id, LOOKUP_ENDPOINT])
      if (num(u.n) >= LOOKUPS_PER_DAY && !['admin', 'superadmin', 'teacher'].includes(req.user.role)) {
        return res.status(429).json({ error: `Has llegado al límite de ${LOOKUPS_PER_DAY} traducciones de hoy. Mañana puedes seguir.` })
      }
      const system = `Eres un diccionario alemán-español para estudiantes hispanohablantes de alemán. Recibes una palabra o expresión alemana y la frase donde aparece. Responde SOLO con un objeto JSON, sin texto alrededor, con estas claves:
"de": la forma de diccionario. Sustantivos con artículo (der/die/das) en singular. Verbos en infinitivo; si en la frase es un verbo separable, el infinitivo completo. Adjetivos sin declinar. Expresiones tal cual.
"es": la traducción al español SOLO de esa palabra o expresión, en la forma de diccionario y con el sentido que tiene en la frase. Nunca traduzcas la frase entera. Sustantivos en singular y con artículo ("la autoridad"), verbos en infinitivo ("ir"). Máximo 5 palabras; si hay dos sentidos válidos, sepáralos con coma.
"note": para sustantivos el plural ("Pl. die Häuser"); para verbos irregulares o con auxiliar sein, "Prät. ging · Perf. ist gegangen"; para verbos con preposición o caso fijo, eso ("+ Dativ", "warten auf + Akk."). Si no hay nada útil, cadena vacía.
Si no es alemán o no tiene sentido, responde {"de":"","es":"","note":""}.`
      const text = await callAnthropicRaw(model, system,
        [{ role: 'user', content: `Palabra: ${word}\nFrase: ${sentence || '(sin frase)'}` }], 200,
        { userId: req.user.id, endpoint: LOOKUP_ENDPOINT, cacheKey: keyHash })
      let out = null
      try { out = JSON.parse(String(text).slice(String(text).indexOf('{'), String(text).lastIndexOf('}') + 1)) } catch { /* abajo */ }
      const payload = { de: clean(out?.de, 160), es: clean(out?.es, 255), note: clean(out?.note, 255) || null }
      if (!payload.de || !payload.es) return res.status(422).json({ error: 'No he podido traducir esa palabra.' })
      await pool.query('INSERT IGNORE INTO schule_vocab_lookup (keyHash, payload) VALUES (?, ?)', [keyHash, JSON.stringify(payload)])
      res.json({ ...payload, example: sentence || null })
    } catch (err) {
      console.error('[vocab] lookup:', err.message)
      res.status(503).json({ error: 'El traductor no responde ahora. Inténtalo en un momento.' })
    }
  })

  // ─── Karteikarten fijas: avance en la cuenta ─────────────────────────
  app.get('/api/flashcards/progress', authMiddleware, async (req, res) => {
    try {
      await ready
      const [rows] = await pool.query('SELECT cardId, intervalDays, repetition, easeFactor, nextReview FROM schule_flashcard_progress WHERE userId = ?', [req.user.id])
      res.json({ cards: Object.fromEntries(rows.map(r => [r.cardId, { interval: r.intervalDays, repetition: r.repetition, easeFactor: Number(r.easeFactor), nextReview: Number(r.nextReview) }])) })
    } catch (err) { fail(res, 'flashcards get', err) }
  })

  app.put('/api/flashcards/progress', authMiddleware, blockIfReadOnly, async (req, res) => {
    try {
      await ready
      const entries = Object.entries(req.body?.cards && typeof req.body.cards === 'object' ? req.body.cards : {}).slice(0, 800)
      const rows = []
      for (const [cardId, s] of entries) {
        const id = String(cardId).slice(0, 191)
        const interval = Math.min(Math.max(parseInt(s?.interval) || 0, 0), 3650)
        const repetition = Math.min(Math.max(parseInt(s?.repetition) || 0, 0), 1000)
        const ease = Math.min(Math.max(Number(s?.easeFactor) || 2.5, 1.3), 5)
        const next = Math.max(Number(s?.nextReview) || 0, 0)
        if (id) rows.push([req.user.id, id, interval, repetition, ease, Math.round(next)])
      }
      if (rows.length) {
        await pool.query(
          `INSERT INTO schule_flashcard_progress (userId, cardId, intervalDays, repetition, easeFactor, nextReview) VALUES ?
           ON DUPLICATE KEY UPDATE intervalDays = VALUES(intervalDays), repetition = VALUES(repetition), easeFactor = VALUES(easeFactor), nextReview = VALUES(nextReview)`,
          [rows])
      }
      res.json({ ok: true, saved: rows.length })
    } catch (err) { fail(res, 'flashcards put', err) }
  })

  // ─── Listas de los profes ────────────────────────────────────────────
  const parseItems = v => { try { const a = JSON.parse(v); return Array.isArray(a) ? a : [] } catch { return [] } }
  const publicList = (r, withItems) => {
    const items = parseItems(r.items)
    return { id: r.id, code: r.code, title: r.title, description: r.description, level: r.level, teacher: r.ownerName, count: items.length, updatedAt: r.updatedAt, ...(withItems ? { items } : {}) }
  }
  function listBody(body) {
    const title = clean(body?.title, 120)
    const level = LEVELS.includes(String(body?.level || '').toUpperCase()) ? String(body.level).toUpperCase() : null
    const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 200)
      .map(i => normItem(i)).filter(Boolean).map(i => ({ de: i.de, es: i.es, example: i.example, note: i.note }))
    if (!title) return { error: 'Ponle un título a la lista.' }
    if (!items.length) return { error: 'La lista necesita al menos una palabra con su traducción.' }
    return { title, level, description: clean(body?.description, 255) || null, items }
  }

  app.get('/api/vocab/lists', ...student, async (req, res) => {
    try {
      await ready
      const [rows] = await pool.query('SELECT * FROM schule_vocab_lists ORDER BY updatedAt DESC LIMIT 200')
      res.json({ lists: rows.map(r => publicList(r, false)) })
    } catch (err) { fail(res, 'lists', err) }
  })

  app.get('/api/vocab/lists/:code', ...student, async (req, res) => {
    try {
      const [rows] = await pool.query('SELECT * FROM schule_vocab_lists WHERE code = ? LIMIT 1', [String(req.params.code).slice(0, 16)])
      if (!rows.length) return res.status(404).json({ error: 'Esa lista ya no existe.' })
      res.json({ list: publicList(rows[0], true) })
    } catch (err) { fail(res, 'list get', err) }
  })

  app.post('/api/vocab/lists/:code/add', ...studentWrite, async (req, res) => {
    try {
      const [rows] = await pool.query('SELECT * FROM schule_vocab_lists WHERE code = ? LIMIT 1', [String(req.params.code).slice(0, 16)])
      if (!rows.length) return res.status(404).json({ error: 'Esa lista ya no existe.' })
      const l = rows[0]
      const items = parseItems(l.items).map(i => normItem(i, { source: 'liste', sourceRef: `liste:${l.id}`, level: l.level })).filter(Boolean)
        .map(i => ({ ...i, source: 'liste', sourceRef: `liste:${l.id}` }))
      const added = await saveWords(req.user.id, items)
      res.json({ ok: true, added, total: items.length, keys: items.map(i => i.key), counts: await counts(req.user.id) })
    } catch (err) { fail(res, 'list add', err) }
  })

  app.get('/api/admin/vocab/lists', authMiddleware, staffOnly, async (req, res) => {
    try {
      await ready
      const [rows] = await pool.query('SELECT * FROM schule_vocab_lists ORDER BY updatedAt DESC LIMIT 200')
      const ids = rows.map(r => `liste:${r.id}`)
      const [use] = ids.length
        ? await pool.query('SELECT sourceRef, COUNT(DISTINCT userId) AS n FROM schule_vocab WHERE sourceRef IN (?) GROUP BY sourceRef', [ids])
        : [[]]
      const students = Object.fromEntries(use.map(u => [u.sourceRef, num(u.n)]))
      res.json({ lists: rows.map(r => ({ ...publicList(r, true), students: students[`liste:${r.id}`] || 0, mine: r.ownerId === req.user.id })) })
    } catch (err) { fail(res, 'admin lists', err) }
  })

  app.post('/api/admin/vocab/lists', authMiddleware, staffOnly, async (req, res) => {
    try {
      await ready
      const b = listBody(req.body)
      if (b.error) return res.status(400).json({ error: b.error })
      const code = crypto.randomBytes(5).toString('hex')
      const [r] = await pool.query(
        'INSERT INTO schule_vocab_lists (ownerId, ownerName, title, description, level, code, items) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [req.user.id, clean(req.user.fullName, 191) || null, b.title, b.description, b.level, code, JSON.stringify(b.items)])
      res.json({ ok: true, id: r.insertId, code })
    } catch (err) { fail(res, 'list create', err) }
  })

  app.put('/api/admin/vocab/lists/:id', authMiddleware, staffOnly, async (req, res) => {
    try {
      const b = listBody(req.body)
      if (b.error) return res.status(400).json({ error: b.error })
      const [r] = await pool.query('UPDATE schule_vocab_lists SET title = ?, description = ?, level = ?, items = ? WHERE id = ?',
        [b.title, b.description, b.level, JSON.stringify(b.items), parseInt(req.params.id)])
      if (!r.affectedRows) return res.status(404).json({ error: 'Lista no encontrada.' })
      res.json({ ok: true })
    } catch (err) { fail(res, 'list edit', err) }
  })

  // Borrar la lista no quita las palabras que los alumnos ya guardaron.
  app.delete('/api/admin/vocab/lists/:id', authMiddleware, staffOnly, async (req, res) => {
    try {
      const [r] = await pool.query('DELETE FROM schule_vocab_lists WHERE id = ?', [parseInt(req.params.id)])
      if (!r.affectedRows) return res.status(404).json({ error: 'Lista no encontrada.' })
      res.json({ ok: true })
    } catch (err) { fail(res, 'list delete', err) }
  })

  // ─── Equipo docente: el vocabulario de un alumno ─────────────────────
  app.get('/api/admin/vocab/students', authMiddleware, staffOnly, async (req, res) => {
    try {
      await ready
      const q = clean(req.query.q, 80)
      let ids = null
      if (q) {
        const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
        const [found] = await pool.query('SELECT id FROM users WHERE fullName LIKE ? OR email LIKE ? LIMIT 300', [like, like])
        if (!found.length) return res.json({ students: [] })
        ids = found.map(u => u.id)
      }
      const [rows] = await pool.query(
        `SELECT userId, COUNT(*) AS total, COALESCE(SUM(step >= ?), 0) AS learned, COALESCE(SUM(dueAt <= NOW()), 0) AS due,
                COALESCE(SUM(lapses), 0) AS lapses, MAX(lastReviewedAt) AS lastReviewedAt
           FROM schule_vocab ${ids ? 'WHERE userId IN (?)' : ''}
          GROUP BY userId ORDER BY MAX(COALESCE(lastReviewedAt, createdAt)) DESC LIMIT 100`,
        ids ? [LEARNED_STEP, ids] : [LEARNED_STEP])
      const userIds = rows.map(r => r.userId)
      const [users] = userIds.length ? await pool.query('SELECT id, fullName, email FROM users WHERE id IN (?)', [userIds]) : [[]]
      const [days] = userIds.length
        ? await pool.query('SELECT userId, COUNT(DISTINCT day) AS n FROM schule_vocab_reviews WHERE userId IN (?) AND day >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) GROUP BY userId', [userIds])
        : [[]]
      const byId = Object.fromEntries(users.map(u => [u.id, u]))
      const dayBy = Object.fromEntries(days.map(d => [d.userId, num(d.n)]))
      res.json({
        students: rows.map(r => ({
          userId: r.userId, name: byId[r.userId]?.fullName || '—', email: byId[r.userId]?.email || '',
          total: num(r.total), learned: num(r.learned), due: num(r.due), lapses: num(r.lapses),
          lastReviewedAt: r.lastReviewedAt, daysThisWeek: dayBy[r.userId] || 0,
        })),
      })
    } catch (err) { fail(res, 'admin students', err) }
  })

  app.get('/api/admin/vocab/students/:userId', authMiddleware, staffOnly, async (req, res) => {
    try {
      const userId = String(req.params.userId).slice(0, 191)
      const [users] = await pool.query('SELECT id, fullName, email FROM users WHERE id = ? LIMIT 1', [userId])
      if (!users.length) return res.status(404).json({ error: 'Alumno no encontrado.' })
      const [rows] = await pool.query('SELECT * FROM schule_vocab WHERE userId = ? ORDER BY lapses DESC, createdAt DESC LIMIT ?', [userId, MAX_WORDS])
      res.json({
        student: { name: users[0].fullName || '—', email: users[0].email },
        counts: await counts(userId),
        hardest: rows.filter(r => r.lapses > 0).slice(0, 30).map(publicWord),
        words: rows.map(publicWord),
      })
    } catch (err) { fail(res, 'admin student', err) }
  })

  // ─── Administración: ¿está sirviendo? ────────────────────────────────
  app.get('/api/admin/vocab/metrics', authMiddleware, adminMiddleware, async (req, res) => {
    try {
      await ready
      const q = async (sql, p = []) => (await pool.query(sql, p))[0]
      const [tot] = await q('SELECT COUNT(*) AS words, COUNT(DISTINCT userId) AS savers, COALESCE(SUM(step >= ?), 0) AS learned FROM schule_vocab', [LEARNED_STEP])
      const [active] = await q('SELECT COUNT(*) AS n FROM schule_progress WHERE lastActivityDate >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)').catch(() => [{ n: 0 }])
      const weekly = await q('SELECT userId FROM schule_vocab_reviews WHERE day >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) GROUP BY userId HAVING COUNT(DISTINCT day) >= 3')
      const [anyWeek] = await q('SELECT COUNT(DISTINCT userId) AS n FROM schule_vocab_reviews WHERE day >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)')
      const ret = async minStep => {
        const [r] = await q('SELECT COUNT(*) AS n, COALESCE(SUM(ok), 0) AS ok FROM schule_vocab_reviews WHERE stepBefore >= ? AND day >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)', [minStep])
        return { reviews: num(r.n), pct: num(r.n) ? Math.round((num(r.ok) / num(r.n)) * 100) : null }
      }
      const bySource = await q('SELECT source, COUNT(*) AS n FROM schule_vocab GROUP BY source ORDER BY n DESC')

      // Simulacros antes y después de empezar a guardar palabras. Es solo un
      // indicio: quien más estudia también mejora por otras razones.
      const firsts = await q('SELECT userId, MIN(createdAt) AS first FROM schule_vocab GROUP BY userId LIMIT 2000')
      let sims = { students: 0, before: null, after: null }
      if (firsts.length) {
        const firstBy = Object.fromEntries(firsts.map(f => [f.userId, new Date(f.first).getTime()]))
        const att = await q(
          `SELECT userId, finishedAt, score, maxScore FROM schule_pruefungen_attempts
            WHERE userId IN (?) AND mode <> 'real' AND finishedAt IS NOT NULL AND maxScore > 0`, [firsts.map(f => f.userId)])
        const per = {}
        for (const a of att) {
          const side = new Date(a.finishedAt).getTime() < firstBy[a.userId] ? 'b' : 'a'
          ;(per[a.userId] ||= { b: [], a: [] })[side].push((num(a.score) / num(a.maxScore)) * 100)
        }
        const avg = xs => xs.reduce((s, x) => s + x, 0) / xs.length
        const both = Object.values(per).filter(p => p.b.length && p.a.length)
        if (both.length) sims = { students: both.length, before: Math.round(avg(both.map(p => avg(p.b)))), after: Math.round(avg(both.map(p => avg(p.a)))) }
      }
      res.json({
        words: num(tot.words), learned: num(tot.learned), savers: num(tot.savers), activeStudents: num(active.n),
        reviewersThisWeek: num(anyWeek.n), steadyReviewers: weekly.length,
        retentionWeek: await ret(3), retentionMonth: await ret(5),
        bySource: bySource.map(s => ({ source: s.source, n: num(s.n) })), sims,
      })
    } catch (err) { fail(res, 'metrics', err) }
  })

  // ─── Hans ────────────────────────────────────────────────────────────
  /** Palabras que el alumno está aprendiendo, para que Hans las practique con él. */
  async function hansWords(userId) {
    try {
      await ready
      const [rows] = await pool.query(
        `SELECT de, es, lapses, step FROM schule_vocab WHERE userId = ? AND step < ?
          ORDER BY lapses DESC, (dueAt <= NOW()) DESC, createdAt DESC LIMIT 12`, [userId, STEP_DAYS.length - 1])
      return rows.map(r => ({ de: r.de, es: r.es, hard: r.lapses > 0 }))
    } catch { return [] }
  }

  // Hans (app aparte) puede pedir las palabras de un alumno por su correo.
  app.get('/api/internal/hans/vocab', async (req, res) => {
    const key = process.env.HANS_SYNC_KEY
    if (!key) return res.status(503).json({ error: 'not_configured' })
    const given = String(req.headers.authorization || '')
    const expected = `Bearer ${key}`
    if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      return res.status(401).json({ error: 'unauthorized' })
    }
    try {
      const email = clean(req.query.email, 191).toLowerCase()
      const [users] = email ? await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email]) : [[]]
      res.set('Cache-Control', 'no-store')
      res.json({ words: users.length ? await hansWords(users[0].id) : [] })
    } catch (err) {
      console.error('[vocab] hans:', err.message)
      res.status(500).json({ error: 'internal' })
    }
  })

  return { hansWords, LOOKUP_ENDPOINT }
}
