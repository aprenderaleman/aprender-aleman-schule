import express from 'express'
import cors from 'cors'
import mysql from 'mysql2/promise'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import Stripe from 'stripe'
import dotenv from 'dotenv'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import crypto from 'node:crypto'
import cron from 'node-cron'
import * as b2c from './b2cClient.js'
import { createMagicLink, consumeMagicLink, purgeOld as purgeMagicLinks, TTL_MS as MAGIC_LINK_TTL_MS } from './magicLink.js'
import { sendEmail, magicLinkTemplate } from './emailSender.js'
import {
  assertCanStartRealAttempt, withinTimeLimit, examSpec, levelPassStatus, PRUEFUNG_PASS_PCT,
  READINESS_MIN_SIM_PCT, getExam, poolOf, realExamFor, catalog, catalogEntry, publicExam,
  gradeExam, partScores, studentDetail, audioClips, needsGeneratedAudio, speechSegments,
  REVIEW_COUNTS_SQL,
} from './realExam.js'
import { setupExamReview } from './examReview.js'
import { setupHeftProgress } from './heftProgress.js'
import { setupLeads } from './leads.js'
import { setupClub } from './club.js'
import { setupDirectCheckout } from './directCheckout.js'
import { setupAnalytics } from './analytics.js'
import { setupVocab } from './vocab.js'
import { LEVEL_TEST_QUESTIONS, computeLevel as computeLevelTestLevel } from './level-test-bank.js'
import { getCourseIndex as getC1Index, getLesson as getC1Lesson } from './deutschc1/index.js'
import { getCourseIndex as getB2Index, getLesson as getB2Lesson } from './deutschb2/index.js'
import { getCourseIndex as getB1Index, getLesson as getB1Lesson } from './deutschb1/index.js'
import { getCourseIndex as getA2Index, getLesson as getA2Lesson } from './deutscha2/index.js'
import { getCourseIndex as getA1Index, getLesson as getA1Lesson } from './deutscha1/index.js'

dotenv.config()

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const app = express()

// CORS: restrict to allowed origins
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:5173', 'http://localhost:3001']
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) cb(null, true)
    else cb(new Error('CORS not allowed'))
  },
  credentials: true,
}))
// Parse JSON for all routes except Stripe webhook (needs raw body).
// Speech in/out is now done in the browser via the Web Speech API, so we
// no longer have any raw-audio uploads to skip past the JSON parser.
app.use((req, res, next) => {
  if (req.originalUrl === '/api/stripe/webhook') return next()
  // CSV upload can be large (thousands of ad rows)
  const limit = req.originalUrl === '/api/admin/ads-report/upload' ? '15mb' : '50kb'
  express.json({ limit })(req, res, next)
})

// Rate limiting for login
const loginAttempts = new Map()
function loginRateLimit(req, res, next) {
  const ip = req.ip
  const now = Date.now()
  const window = 15 * 60 * 1000 // 15 min
  const max = 10
  const attempts = loginAttempts.get(ip) || []
  const recent = attempts.filter(t => now - t < window)
  if (recent.length >= max) {
    return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' })
  }
  recent.push(now)
  loginAttempts.set(ip, recent)
  next()
}

// Rate limiting for AI calls
const aiAttempts = new Map()
function aiRateLimit(req, res, next) {
  const userId = req.user?.id || req.ip
  const now = Date.now()
  const window = 60 * 1000 // 1 min
  const max = 10
  const attempts = aiAttempts.get(userId) || []
  const recent = attempts.filter(t => now - t < window)
  if (recent.length >= max) {
    return res.status(429).json({ error: 'Demasiadas solicitudes de IA. Espera un minuto.' })
  }
  recent.push(now)
  aiAttempts.set(userId, recent)
  next()
}

// Clean up rate limit maps every 30 minutes
setInterval(() => {
  const now = Date.now()
  for (const [ip, attempts] of loginAttempts) {
    const recent = attempts.filter(t => now - t < 15 * 60 * 1000)
    if (recent.length === 0) loginAttempts.delete(ip)
    else loginAttempts.set(ip, recent)
  }
  for (const [id, attempts] of aiAttempts) {
    const recent = attempts.filter(t => now - t < 60 * 1000)
    if (recent.length === 0) aiAttempts.delete(id)
    else aiAttempts.set(id, recent)
  }
}, 30 * 60 * 1000)

// Validate required env vars
const JWT_SECRET = process.env.JWT_SECRET
if (!JWT_SECRET) { console.error('FATAL: JWT_SECRET not set in .env'); process.exit(1) }

// Database connection pool
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '3307'),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  // Force UTC for all Date↔string conversions so a Node-vs-MySQL TZ
  // mismatch can never silently shift timestamps again (see the
  // magic-link "born expired" bug fixed in 1435861).
  // Anything time-sensitive should additionally use server-side
  // NOW()/DATE_ADD() so the value never even round-trips through JS.
  timezone: 'Z',
})

// ─── STRIPE SETUP ────────────────────────────────────
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET
const STRIPE_PRICE_ID = process.env.STRIPE_PRICE_ID // monthly 15€ price
const STRIPE_PRICE_ID_YEARLY = process.env.STRIPE_PRICE_ID_YEARLY // annual 99€ price
const stripe = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null

// Planes de venta. «profe» y «anual» reutilizan los precios históricos
// (15 €/mes y 99 €/año); «entrena» y «habla» necesitan su propio precio.
// El Club pasó de 145 a 95 €/mes. Si Coolify aún tiene el precio retirado, se
// usa el nuevo: nadie debe pagar 145 €.
const CLUB_PRICE_RETIRED = 'price_1Ul8Mj2KdZIeUfmjplSbSFeh'
const CLUB_PRICE = 'price_1UnKqm2KdZIeUfmjg14mnx9O'
const PLAN_PRICES = {
  entrena: process.env.STRIPE_PRICE_ID_ENTRENA,
  profe: STRIPE_PRICE_ID,
  habla: process.env.STRIPE_PRICE_ID_HABLA === CLUB_PRICE_RETIRED ? CLUB_PRICE : process.env.STRIPE_PRICE_ID_HABLA,
  anual: STRIPE_PRICE_ID_YEARLY,
}
const PLAN_ALIASES = { monthly: 'profe', yearly: 'anual' }
const normalizePlan = p => {
  const key = PLAN_ALIASES[p] || p
  return Object.hasOwn(PLAN_PRICES, key) ? key : null
}
// Fecha (unix) en que acaba una suscripción cancelada; null si se renueva.
const cancelTsOf = s => s.cancel_at
  || (s.cancel_at_period_end ? (s.items?.data?.[0]?.current_period_end || s.current_period_end || null) : null)

// La cuenta de Stripe es compartida con la academia: el webhook recibe también
// sus pagos. Solo son de Schule las suscripciones marcadas como tales o cuyo
// precio es uno de los planes.
const isSchuleSubscription = s =>
  s?.metadata?.product_family === 'schule' || !!planFromPriceId(s?.items?.data?.[0]?.price?.id)
// Precios de los enlaces de pago: se reconocen aunque Coolify tenga otros.
const LINK_PRICES = {
  price_1Ul8MZ2KdZIeUfmjPHqRPV6d: 'entrena',
  price_1Ul8Mi2KdZIeUfmjIb7j2Rwo: 'profe',
  price_1Ul8Mk2KdZIeUfmj3hhDJ6Ja: 'anual',
  [CLUB_PRICE]: 'habla',
  [CLUB_PRICE_RETIRED]: 'habla',
}
const planFromPriceId = id => Object.keys(PLAN_PRICES).find(k => PLAN_PRICES[k] && PLAN_PRICES[k] === id) || LINK_PRICES[id] || null
// La oferta nueva (cuatro planes, sin prueba gratis para cuentas nuevas) se
// activa sola cuando los cuatro precios están configurados. Hasta entonces
// todo sigue como antes.
const NEW_PLANS_LIVE = !!stripe && Object.values(PLAN_PRICES).every(Boolean)
const REFUND_WINDOW_DAYS = 14

// Auto-create schule_subscriptions table
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL UNIQUE,
        trialEndsAt DATETIME NOT NULL,
        subscriptionStatus ENUM('trialing','active','past_due','canceled','none') DEFAULT 'trialing',
        stripeCustomerId VARCHAR(255) DEFAULT NULL,
        stripeSubscriptionId VARCHAR(255) DEFAULT NULL,
        ssoUser TINYINT(1) DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_userId (userId),
        INDEX idx_stripeCustomerId (stripeCustomerId)
      )
    `)
  } catch (err) {
    console.error('Failed to create schule_subscriptions table:', err.message)
  }
})()

// Columnas de la oferta por planes (aditivas).
;(async () => {
  for (const sql of [
    'ALTER TABLE schule_subscriptions ADD COLUMN plan VARCHAR(16) NULL',
    'ALTER TABLE schule_subscriptions ADD COLUMN subscribedAt DATETIME NULL',
    'ALTER TABLE schule_subscriptions ADD COLUMN refundedAt DATETIME NULL',
    'ALTER TABLE schule_subscriptions ADD COLUMN noTrial TINYINT(1) DEFAULT 0',
    // Unix (s) en que termina una suscripción ya cancelada. NULL = se renueva.
    'ALTER TABLE schule_subscriptions ADD COLUMN cancelAtTs BIGINT NULL',
  ]) {
    try { await pool.query(sql) }
    catch (err) { if (!err.message.includes('Duplicate column')) console.error('[plans-migration]', err.message) }
  }
})()

// Auto-create reviews table
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_reviews (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        rating TINYINT NOT NULL,
        comment TEXT,
        published TINYINT(1) DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_user (userId),
        INDEX idx_published (published, rating, createdAt)
      )
    `)
  } catch (err) {
    console.error('Failed to create schule_reviews table:', err.message)
  }
})()

// Auto-create Prüfungen tables
;(async () => {
  try {
    // User exam preparation plan (one per user)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_pruefungen_plans (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL UNIQUE,
        provider VARCHAR(32) NOT NULL DEFAULT 'goethe',
        level VARCHAR(8) NOT NULL,
        examDate DATE DEFAULT NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_userId (userId)
      )
    `)
    // Each attempt at a simulation/practice (one row per started attempt)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_pruefungen_attempts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        provider VARCHAR(32) NOT NULL DEFAULT 'goethe',
        level VARCHAR(8) NOT NULL,
        module VARCHAR(16) NOT NULL,
        examId VARCHAR(64) NOT NULL,
        mode ENUM('practice','simulation','real') NOT NULL DEFAULT 'simulation',
        startedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        finishedAt DATETIME DEFAULT NULL,
        score DECIMAL(5,2) DEFAULT NULL,
        maxScore DECIMAL(5,2) DEFAULT NULL,
        passed TINYINT(1) DEFAULT NULL,
        durationSeconds INT DEFAULT NULL,
        responses JSON DEFAULT NULL,
        feedback JSON DEFAULT NULL,
        frozenAt DATETIME DEFAULT NULL,
        INDEX idx_user_module (userId, module),
        INDEX idx_user_level (userId, level),
        INDEX idx_user_finished (userId, finishedAt)
      )
    `)
    // Idempotent migration: existing installs need to widen the enum + gain frozenAt.
    try {
      await pool.query(`ALTER TABLE schule_pruefungen_attempts
        MODIFY COLUMN mode ENUM('practice','simulation','real') NOT NULL DEFAULT 'simulation'`)
    } catch (e) { /* already correct */ }
    try {
      await pool.query(`ALTER TABLE schule_pruefungen_attempts ADD COLUMN frozenAt DATETIME DEFAULT NULL`)
    } catch (e) { /* already exists */ }

    // Certificates: immutable snapshot of a level-guarantee issuance.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_certificates (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        level VARCHAR(8) NOT NULL,
        issuedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        attemptIds JSON NOT NULL,
        scoreSnapshot JSON NOT NULL,
        pathPctSnapshot INT NOT NULL,
        issuedBy VARCHAR(191) DEFAULT NULL,
        INDEX idx_user_level (userId, level)
      )
    `)
  } catch (err) {
    console.error('Failed to create Pruefungen tables:', err.message)
  }
})()

// ─── AI USAGE TRACKING + EVAL CACHE ─────────────────
// schule_ai_usage:        per-call token counter (for visibility + daily cap)
// schule_ai_eval_cache:   memoised AI evaluations so identical re-submissions
//                         don't burn another Anthropic credit.
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_ai_usage (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        endpoint VARCHAR(64) NOT NULL,
        model VARCHAR(64) NOT NULL,
        inputTokens INT NOT NULL DEFAULT 0,
        outputTokens INT NOT NULL DEFAULT 0,
        cacheKey VARCHAR(64) DEFAULT NULL,
        cacheHit TINYINT(1) NOT NULL DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_created (userId, createdAt),
        INDEX idx_endpoint_created (endpoint, createdAt)
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_ai_eval_cache (
        cacheKey VARCHAR(64) PRIMARY KEY,
        endpoint VARCHAR(64) NOT NULL,
        result MEDIUMTEXT NOT NULL,
        hits INT NOT NULL DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        lastHitAt DATETIME DEFAULT NULL,
        INDEX idx_endpoint_created (endpoint, createdAt)
      )
    `)
  } catch (err) {
    console.error('Failed to create AI usage/cache tables:', err.message)
  }
})()

// Daily per-user cap on Anthropic-billed calls. Cache hits don't count.
const AI_DAILY_CAP_PER_USER = 50

async function recordAIUsage({ userId, endpoint, model, inputTokens = 0, outputTokens = 0, cacheKey = null, cacheHit = 0 }) {
  try {
    await pool.query(
      `INSERT INTO schule_ai_usage (userId, endpoint, model, inputTokens, outputTokens, cacheKey, cacheHit)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId || 'anonymous', endpoint, model, inputTokens, outputTokens, cacheKey, cacheHit ? 1 : 0]
    )
  } catch (e) {
    console.warn('[ai-usage] insert failed:', e.message)
  }
}

// Lookup memoised evaluation by hash; returns parsed result or null.
async function getCachedEvaluation(cacheKey) {
  if (!cacheKey) return null
  try {
    const [rows] = await pool.query(
      'SELECT result FROM schule_ai_eval_cache WHERE cacheKey = ? LIMIT 1',
      [cacheKey]
    )
    if (rows.length === 0) return null
    // Bump hit counter best-effort
    pool.query(
      'UPDATE schule_ai_eval_cache SET hits = hits + 1, lastHitAt = NOW() WHERE cacheKey = ?',
      [cacheKey]
    ).catch(() => {})
    return JSON.parse(rows[0].result)
  } catch (e) {
    console.warn('[ai-cache] lookup failed:', e.message)
    return null
  }
}

async function putCachedEvaluation(cacheKey, endpoint, result) {
  if (!cacheKey) return
  try {
    await pool.query(
      `INSERT IGNORE INTO schule_ai_eval_cache (cacheKey, endpoint, result) VALUES (?, ?, ?)`,
      [cacheKey, endpoint, JSON.stringify(result)]
    )
  } catch (e) {
    console.warn('[ai-cache] insert failed:', e.message)
  }
}

function evalCacheKey(endpoint, parts) {
  const raw = endpoint + '|' + parts.map(p => String(p ?? '').trim()).join('||')
  return crypto.createHash('sha256').update(raw).digest('hex')
}

// Middleware: per-user daily cap on AI evaluations (Anthropic-billed only).
// Staff (admin/superadmin/teacher) bypasses the cap. Cache hits don't count.
async function aiDailyCap(req, res, next) {
  try {
    const userId = req.user?.id
    if (!userId) return next()
    if (['admin', 'superadmin', 'teacher'].includes(req.user?.role)) return next()
    const [rows] = await pool.query(
      `SELECT COUNT(*) AS n FROM schule_ai_usage
       WHERE userId = ?
         AND cacheHit = 0
         AND endpoint <> 'vocab-lookup'
         AND createdAt >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
      [userId]
    )
    if ((rows[0]?.n || 0) >= AI_DAILY_CAP_PER_USER) {
      return res.status(429).json({
        error: 'Du hast heute dein Tageslimit für KI-Bewertungen erreicht. Versuche es morgen wieder.',
        code: 'ai_daily_cap_reached',
      })
    }
    next()
  } catch (e) {
    // Fail open — never block users on a counter error
    console.warn('[aiDailyCap] error:', e.message)
    next()
  }
}

// Free trial threshold — XP based. Users keep free access until they reach
// this amount of total XP (across all exercises + exams).
const FREE_XP_LIMIT = 10000
// Bonus XP awarded when the user submits a review (any rating).
// This replaces the legacy Explorer Challenge bonus.
const REVIEW_BONUS_XP = 2000
// (Legacy — kept so admin endpoints don't break, no longer awarded.)
const EXPLORER_CHALLENGE_ID = 'explorer_challenge'
const EXPLORER_CHALLENGE_BONUS_XP = 2000

// Helper: has the user submitted a review? Used to grant the +2000 XP bonus.
async function hasReviewBonus(userId) {
  try {
    const [rows] = await pool.query(
      'SELECT 1 FROM schule_reviews WHERE userId = ? LIMIT 1',
      [userId]
    )
    return rows.length > 0
  } catch (e) {
    console.error('hasReviewBonus error:', e.message)
    return false
  }
}

// Helper: get the list of distinct skill types the user has completed at least one exercise in
async function getExplorerSkills(userId) {
  try {
    const [rows] = await pool.query(
      "SELECT DISTINCT exerciseType FROM schule_exercise_results WHERE userId = ?",
      [userId]
    )
    return rows.map(r => r.exerciseType).filter(Boolean)
  } catch (e) {
    console.error('getExplorerSkills error:', e.message)
    return []
  }
}

// Helper: has the user claimed the Explorer Challenge bonus?
async function hasExplorerBonus(userId) {
  try {
    const [rows] = await pool.query(
      'SELECT 1 FROM schule_achievements WHERE userId = ? AND achievementId = ? LIMIT 1',
      [userId, EXPLORER_CHALLENGE_ID]
    )
    return rows.length > 0
  } catch (e) {
    console.error('hasExplorerBonus error:', e.message)
    return false
  }
}

// Helper: total XP earned by a user (stored in schule_progress.xp)
async function getUserXP(userId) {
  try {
    const [rows] = await pool.query('SELECT COALESCE(xp, 0) as xp FROM schule_progress WHERE userId = ?', [userId])
    return parseInt(rows[0]?.xp) || 0
  } catch (e) {
    console.error('getUserXP error:', e.message)
    return 0
  }
}

// Helper: get user subscription status
async function getSubscriptionInfo(userId) {
  // subscribedTs se calcula en SQL para no depender de la zona horaria con
  // la que el driver interpreta los DATETIME.
  const [rows] = await pool.query(
    'SELECT *, UNIX_TIMESTAMP(subscribedAt) AS subscribedTs FROM schule_subscriptions WHERE userId = ?',
    [userId]
  )
  if (rows.length === 0) return null
  const sub = rows[0]
  const paid = sub.subscriptionStatus === 'active'
  const isSso = sub.ssoUser === 1
  // Cuentas creadas con la oferta nueva: sin prueba gratis.
  const noTrial = sub.noTrial === 1

  // XP earned (only relevant if not paid/SSO)
  const xpEarned = (paid || isSso) ? 0 : await getUserXP(userId)
  // Review bonus: +2000 XP to the limit once the user has left a review
  const bonusXP = (paid || isSso) ? 0 : ((await hasReviewBonus(userId)) ? REVIEW_BONUS_XP : 0)
  const effectiveLimit = FREE_XP_LIMIT + bonusXP
  const xpRemaining = Math.max(0, effectiveLimit - xpEarned)
  const freeAccess = !paid && !isSso && !noTrial && xpEarned < effectiveLimit
  // Una suscripción sin plan guardado es de antes de los planes: 15 €/mes.
  const plan = paid ? (sub.plan || 'profe') : null
  const refundableUntil = paid && sub.subscribedTs && !sub.refundedAt
    ? (Number(sub.subscribedTs) + REFUND_WINDOW_DAYS * 86400) * 1000
    : null

  return {
    status: sub.subscriptionStatus,
    trialEndsAt: sub.trialEndsAt, // legacy, no longer used for gating
    trialActive: freeAccess, // alias so legacy UI keeps working
    paid,
    ssoUser: isSso,
    hasAccess: isSso || paid || freeAccess,
    plan,
    hasHans: isSso || freeAccess || (paid && plan !== 'entrena'),
    hasClub: paid && plan === 'habla',
    noTrial,
    plansLive: NEW_PLANS_LIVE,
    refundableUntil: refundableUntil && refundableUntil > Date.now() ? new Date(refundableUntil).toISOString() : null,
    cancelAt: paid && sub.cancelAtTs ? new Date(Number(sub.cancelAtTs) * 1000).toISOString() : null,
    // XP-based trial fields
    xpEarned,
    freeXpLimit: effectiveLimit,
    freeXpBaseLimit: FREE_XP_LIMIT,
    freeXpBonus: bonusXP,
    xpRemaining,
    // Legacy aliases so existing frontend keeps working during migration
    lessonsPassed: xpEarned,
    freeLessonsLimit: effectiveLimit,
    freeLessonsBaseLimit: FREE_XP_LIMIT,
    freeLessonsBonus: bonusXP,
    freeLessonsRemaining: xpRemaining,
    stripeCustomerId: sub.stripeCustomerId,
    stripeSubscriptionId: sub.stripeSubscriptionId,
  }
}

// Middleware: require active access.
// Order of checks:
//   1. Staff (admin/superadmin/teacher) → always allowed.
//   2. b2c verification (cached 15min) — fail OPEN on 5xx/timeouts so a b2c
//      outage doesn't kick out legitimate users; fail CLOSED on auth errors.
//   3. Local subscription state — fallback if b2c not configured at all.
async function subscriptionMiddleware(req, res, next) {
  try {
    const role = req.user?.role
    // Staff bypass
    if (role === 'superadmin' || role === 'admin' || role === 'teacher') return next()

    // b2c-driven gating (preferred when configured)
    if (b2c.isConfigured() && req.user?.email) {
      try {
        const verdict = await b2c.verifyEmailCached(req.user.email)
        // Staff role coming from b2c also bypasses
        if (verdict.role && verdict.role !== 'student') return next()
        if (verdict.isActiveStudent) {
          req.b2cVerdict = verdict
          return next()
        }
        return res.status(403).json({
          error: 'subscription_expired',
          message: 'Tu suscripción no está activa. Contactá con la academia.',
        })
      } catch (err) {
        if (err.code === 'B2C_AUTH') {
          // Misconfig — fail closed once, but don't 500 the whole app
          console.error('[gating] b2c auth failed:', err.message)
          return res.status(503).json({ error: 'service_unavailable', message: 'Servicio no disponible.' })
        }
        // 5xx / timeout → fail OPEN (let user through), continue to local check below
        console.warn('[gating] b2c unavailable, fail-open:', err.message)
      }
    }

    // Fallback: legacy local subscription check
    const sub = await getSubscriptionInfo(req.user.id)
    if (!sub) return res.status(403).json({ error: 'subscription_required', message: 'Suscripción requerida.' })
    if (!sub.hasAccess) return res.status(403).json({ error: 'subscription_expired', message: 'Tu prueba ha terminado. Suscríbete para continuar.' })
    req.subscription = sub
    next()
  } catch (err) {
    console.error('Subscription check error:', err)
    res.status(500).json({ error: 'Error al verificar suscripción.' })
  }
}

// Middleware to verify JWT token
function authMiddleware(req, res, next) {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No autorizado' })
  }
  try {
    const decoded = jwt.verify(header.slice(7), JWT_SECRET)
    req.user = decoded
    next()
  } catch {
    return res.status(401).json({ error: 'Token inválido o expirado' })
  }
}

// ─── LOGIN ────────────────────────────────────────────
app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  let stage = 'init'
  try {
    const { email, password } = req.body
    if (!email || !password) {
      return res.status(400).json({ error: 'Email y contraseña son obligatorios.' })
    }

    // Try the full query with students JOIN. If that fails (e.g. students
    // table is missing), fall back to a simple users lookup so login still
    // works for schule_student users.
    let users
    stage = 'users-query-with-join'
    try {
      ;[users] = await pool.query(
        'SELECT u.id, u.fullName, u.email, u.password, u.role, u.status, u.studentId, s.level, s.classType FROM users u LEFT JOIN students s ON u.studentId = s.id WHERE u.email = ? LIMIT 1',
        [email.trim().toLowerCase()]
      )
    } catch (joinErr) {
      console.error('[login] students JOIN failed, falling back:', joinErr.message)
      stage = 'users-query-fallback'
      ;[users] = await pool.query(
        'SELECT id, fullName, email, password, role, status, studentId FROM users WHERE email = ? LIMIT 1',
        [email.trim().toLowerCase()]
      )
      if (users[0]) { users[0].level = null; users[0].classType = null }
    }

    if (users.length === 0) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' })
    }

    const user = users[0]

    // Check if account is active
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Tu cuenta está inactiva. Contacta al soporte.' })
    }

    // Verify password with bcrypt
    stage = 'bcrypt-compare'
    const valid = await bcrypt.compare(password, user.password)
    if (!valid) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' })
    }

    // Generate JWT
    stage = 'jwt-sign'
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        studentId: user.studentId,
        level: user.level ? user.level.toUpperCase() : 'A1',
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    )

    // Get subscription info — wrapped so a subscription lookup failure
    // doesn't block login. The /me endpoint will retry on next page load.
    let subscription = null
    if (user.role === 'student' || user.role === 'schule_student') {
      stage = 'subscription-info'
      try {
        const sub = await getSubscriptionInfo(user.id)
        if (sub) {
          subscription = { status: sub.status, plan: sub.plan, hasHans: sub.hasHans, hasClub: sub.hasClub, noTrial: sub.noTrial, refundableUntil: sub.refundableUntil, cancelAt: sub.cancelAt, trialEndsAt: sub.trialEndsAt, trialActive: sub.trialActive, paid: sub.paid, ssoUser: sub.ssoUser, hasAccess: sub.hasAccess }
        }
      } catch (subErr) {
        console.error('[login] getSubscriptionInfo failed for user', user.id, ':', subErr.message)
        // Continue without subscription info; the user can still log in
      }
    }

    res.json({
      token,
      user: {
        id: user.id,
        name: user.fullName,
        email: user.email,
        role: user.role,
        level: user.level ? user.level.toUpperCase() : 'A1',
        studentId: user.studentId,
        classType: user.classType,
        subscription,
      },
    })
  } catch (err) {
    console.error(`[login] error at stage="${stage}":`, err)
    // Surface the failure stage so we can diagnose without enabling
    // verbose error mode in production. The actual error message is
    // only included in non-production environments.
    const debug = process.env.NODE_ENV !== 'production'
    res.status(500).json({
      error: 'Error interno del servidor.',
      stage,
      ...(debug ? { detail: err.message } : {}),
    })
  }
})

// ─── VERIFY TOKEN / GET CURRENT USER ──────────────────
app.get('/api/auth/me', authMiddleware, async (req, res) => {
  let stage = 'init'
  try {
    let users
    stage = 'users-query-with-join'
    try {
      ;[users] = await pool.query(
        'SELECT u.id, u.fullName, u.email, u.role, u.status, u.studentId, s.level, s.classType FROM users u LEFT JOIN students s ON u.studentId = s.id WHERE u.id = ? LIMIT 1',
        [req.user.id]
      )
    } catch (joinErr) {
      console.error('[me] students JOIN failed, falling back:', joinErr.message)
      stage = 'users-query-fallback'
      ;[users] = await pool.query(
        'SELECT id, fullName, email, role, status, studentId FROM users WHERE id = ? LIMIT 1',
        [req.user.id]
      )
      if (users[0]) { users[0].level = null; users[0].classType = null }
    }

    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' })
    }

    const user = users[0]

    // Block inactive users immediately (e.g. deactivated from the other app)
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Tu cuenta está inactiva. Contacta al soporte.' })
    }

    // Auto-create schule_progress if missing (e.g. user registered on the other app)
    stage = 'progress-upsert'
    try {
      await pool.query('INSERT IGNORE INTO schule_progress (userId) VALUES (?)', [user.id])
    } catch (e) {
      console.error('[me] progress upsert failed:', e.message)
    }

    // Get subscription info (academy students + schule-only users)
    let subscription = null
    if (user.role === 'student' || user.role === 'schule_student') {
      stage = 'subscription-info'
      try {
        subscription = await getSubscriptionInfo(user.id)
      } catch (subErr) {
        console.error('[me] getSubscriptionInfo failed for user', user.id, ':', subErr.message)
        // Continue without subscription — user can still use the app
      }
    }

    res.json({
      id: user.id,
      name: user.fullName,
      email: user.email,
      role: user.role,
      level: user.level ? user.level.toUpperCase() : 'A1',
      studentId: user.studentId,
      classType: user.classType,
      subscription: subscription ? {
        status: subscription.status,
        trialEndsAt: subscription.trialEndsAt,
        trialActive: subscription.trialActive,
        paid: subscription.paid,
        ssoUser: subscription.ssoUser,
        hasAccess: subscription.hasAccess,
        plan: subscription.plan,
        hasHans: subscription.hasHans,
        hasClub: subscription.hasClub,
        noTrial: subscription.noTrial,
        refundableUntil: subscription.refundableUntil,
        cancelAt: subscription.cancelAt,
        xpEarned: subscription.xpEarned,
        xpRemaining: subscription.xpRemaining,
        freeXpLimit: subscription.freeXpLimit,
        freeLessonsLimit: subscription.freeLessonsLimit,
        freeLessonsRemaining: subscription.freeLessonsRemaining,
      } : null,
    })
  } catch (err) {
    console.error(`[me] error at stage="${stage}":`, err)
    const debug = process.env.NODE_ENV !== 'production'
    res.status(500).json({
      error: 'Error interno del servidor.',
      stage,
      ...(debug ? { detail: err.message } : {}),
    })
  }
})

// ─── MAGIC LINK: REQUEST ─────────────────────────────────────────────
// User enters email → we verify with b2c → send magic link if active.
// Always returns 200 (no email enumeration). Rate-limited by IP.
app.post('/api/auth/magic-link', loginRateLimit, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase()
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Email inválido.' })
    }

    // Resolve user state. Two sources:
    //   1. LOCAL DB — if user exists locally as staff (admin/superadmin/teacher)
    //      we let them in regardless of b2c. SCHULE-only admins live here.
    //   2. b2c — la fuente de verdad. Aceptamos tanto alumnos activos
    //      como profesores/admins (para que puedan ver como alumno).
    let canReceiveLink = false
    let langPref = null
    let role = null

    // Step 1: local lookup first
    const [localRows] = await pool.query(
      "SELECT id, role, languagePreference FROM users WHERE email = ? AND status = 'active' LIMIT 1",
      [email]
    )
    const localUser = localRows[0] || null
    const isLocalStaff = localUser && ['admin', 'superadmin', 'teacher'].includes(localUser.role)

    if (isLocalStaff) {
      // SCHULE-owned staff bypasses b2c entirely
      canReceiveLink = true
      role = localUser.role
      langPref = localUser.languagePreference
    } else if (b2c.isConfigured()) {
      // Step 2: ask b2c
      try {
        const result = await b2c.verifyEmailCached(email)
        // Alumnos activos → OK. Profesores/admins de b2c también reciben
        // link porque necesitan poder loguearse (view-as-student, etc.).
        const b2cRole = result.role || null
        const isStaffRole = ['teacher', 'admin', 'superadmin'].includes(b2cRole)
        canReceiveLink = !!result.isActiveStudent || isStaffRole
        role = b2cRole
        langPref = result.raw?.language_preference || null
      } catch (err) {
        if (err.code === 'B2C_AUTH') {
          console.error('[magic-link] b2c auth failed:', err.message)
          return res.status(503).json({ error: 'Servicio temporalmente no disponible.' })
        }
        // 5xx / timeout → fail open: if user exists locally + active, let in
        console.warn('[magic-link] b2c unavailable, fail-open:', err.message)
        if (localUser) {
          canReceiveLink = true
          role = localUser.role
          langPref = localUser.languagePreference
        }
      }
    } else if (localUser) {
      // No b2c configured at all → fall back to local existence
      canReceiveLink = true
      role = localUser.role
      langPref = localUser.languagePreference
    }

    if (!canReceiveLink) {
      // Don't reveal whether the email exists. Always 200.
      return res.json({ ok: true })
    }

    // Generate token + send email
    const { token } = await createMagicLink(pool, {
      email,
      ip: req.ip,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 512),
    })

    const baseUrl = process.env.PUBLIC_APP_URL || `${req.protocol}://${req.headers.host}`
    const url = `${baseUrl}/auto-login?magicToken=${encodeURIComponent(token)}`

    const lang = langPref === 'de' ? 'de' : 'es'
    const tpl = magicLinkTemplate({ url, lang, expiresInMin: Math.round(MAGIC_LINK_TTL_MS / 60000) })

    try {
      await sendEmail({ to: email, subject: tpl.subject, html: tpl.html, text: tpl.text })
    } catch (emailErr) {
      console.error('[magic-link] email send failed:', emailErr.message)
      // Still return 200 to avoid enumeration; user can retry
    }

    res.json({ ok: true })
  } catch (err) {
    console.error('[magic-link] request error:', err)
    // Still don't enumerate
    res.json({ ok: true })
  }
})

// ─── MAGIC LINK: CONSUME ─────────────────────────────────────────────
// Frontend hits this after clicking the email link. Returns a JWT.
app.post('/api/auth/magic-link/consume', async (req, res) => {
  try {
    const token = String(req.body?.token || '')
    if (!token) return res.status(400).json({ error: 'Token requerido.' })

    const consumed = await consumeMagicLink(pool, token)
    if (!consumed) {
      return res.status(401).json({ error: 'Enlace inválido, expirado o ya usado.' })
    }

    // Look up the user (must already exist — the bulk sync or a previous request inserted them)
    const [users] = await pool.query(
      `SELECT u.id, u.fullName, u.email, u.role, u.status, u.studentId, u.b2cRole,
              s.level, s.classType
       FROM users u LEFT JOIN students s ON u.studentId = s.id
       WHERE u.email = ? LIMIT 1`,
      [consumed.email]
    )

    let user = users[0]
    if (!user) {
      // Race case: bulk sync hasn't run yet but b2c said the email is active.
      // Fetch from b2c on-demand and insert.
      try {
        const verified = await b2c.verifyEmailCached(consumed.email)
        const b2cRole = verified.role || null
        const isStaffRole = ['teacher', 'admin', 'superadmin'].includes(b2cRole)
        // Aceptamos alumnos activos + staff (teacher/admin) — la fase
        // request ya validó lo mismo, este check es defensa en profundidad.
        if (!verified.isActiveStudent && !isStaffRole) {
          return res.status(403).json({ error: 'Cuenta no activa.' })
        }
        const newId = verified.userId || crypto.randomUUID()
        await pool.query(
          `INSERT INTO users (id, email, fullName, role, status, b2cUserId, b2cRole,
                              lastB2cCheckAt, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, 'active', ?, ?, NOW(), NOW(), NOW())`,
          [newId, consumed.email, verified.fullName || null, verified.role || 'student',
           verified.userId || null, verified.role || 'student']
        )
        if ((verified.role || 'student') === 'student') {
          await pool.query("INSERT IGNORE INTO schule_progress (userId) VALUES (?)", [newId])
          await pool.query(
            `INSERT IGNORE INTO schule_subscriptions
               (userId, trialEndsAt, subscriptionStatus, ssoUser, stripeCustomerId)
             VALUES (?, DATE_ADD(NOW(), INTERVAL 100 YEAR), 'active', 1, ?)`,
            [newId, verified.stripeCustomerId || null]
          )
        }
        const [refetch] = await pool.query(
          `SELECT id, fullName, email, role, status, studentId, b2cRole, NULL as level, NULL as classType
           FROM users WHERE id = ? LIMIT 1`, [newId]
        )
        user = refetch[0]
      } catch (e) {
        console.error('[magic-link] on-demand provisioning failed:', e.message)
        return res.status(500).json({ error: 'No se pudo provisionar la cuenta.' })
      }
    }

    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Tu cuenta está inactiva. Contacta con la academia.' })
    }

    // Sign JWT same shape as /api/auth/login
    const token2 = jwt.sign(
      {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        studentId: user.studentId,
        level: user.level ? user.level.toUpperCase() : 'A1',
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    )

    let subscription = null
    if (user.role === 'student' || user.role === 'schule_student') {
      try {
        const sub = await getSubscriptionInfo(user.id)
        if (sub) subscription = { status: sub.status, plan: sub.plan, hasHans: sub.hasHans, hasClub: sub.hasClub, noTrial: sub.noTrial, refundableUntil: sub.refundableUntil, cancelAt: sub.cancelAt, trialActive: sub.trialActive, paid: sub.paid, ssoUser: sub.ssoUser, hasAccess: sub.hasAccess }
      } catch { /* swallow */ }
    }

    res.json({
      token: token2,
      user: {
        id: user.id,
        name: user.fullName,
        email: user.email,
        role: user.role,
        level: user.level ? user.level.toUpperCase() : 'A1',
        studentId: user.studentId,
        classType: user.classType,
        subscription,
      },
    })
  } catch (err) {
    console.error('[magic-link/consume] error:', err)
    res.status(500).json({ error: 'Error interno.' })
  }
})

// ─── ADMIN: TRIGGER B2C SYNC MANUALLY ────────────────────────────────
app.post('/api/admin/b2c/sync', authMiddleware, adminMiddleware, async (req, res) => {
  const result = await runB2cSync(`admin:${req.user.id}`)
  res.json(result)
})

// ─── ADMIN: RECENT B2C SYNC RUNS ─────────────────────────────────────
app.get('/api/admin/b2c/sync/logs', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, ranAt, triggeredBy, ok, bulkCount, inserted, updated, deactivated,
              durationMs, error
       FROM schule_b2c_sync_log
       ORDER BY ranAt DESC LIMIT 50`
    )
    res.json({ runs: rows })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ─── SSO: AUTO-LOGIN BY USER ID ───────────────────────
// The main app (b2c.aprender-aleman.de) calls this to generate a one-time SSO token,
// then redirects the student to the new app with that token in the URL.
//
// Step 1: Main app backend calls POST /api/auth/sso-token { userId }
// Step 2: This returns a short-lived JWT
// Step 3: Main app redirects to: https://nueva-app.com/auto-login?token=JWT
// Step 4: New app frontend reads token, calls GET /api/auth/sso-verify?token=JWT
// Step 5: New app gets back user data + session token

// Generate SSO token (called by main app backend)
app.post('/api/auth/sso-token', async (req, res) => {
  try {
    const { userId, secret } = req.body

    // Verify shared secret so only the main app can generate SSO tokens
    const SSO_SECRET = process.env.SSO_SECRET
    if (!SSO_SECRET) return res.status(500).json({ error: 'SSO no configurado.' })
    if (secret !== SSO_SECRET) {
      return res.status(403).json({ error: 'Acceso denegado.' })
    }

    if (!userId) {
      return res.status(400).json({ error: 'userId es obligatorio.' })
    }

    // Verify user exists and is active
    const [users] = await pool.query(
      'SELECT u.id, u.fullName, u.email, u.role, u.status, u.studentId, s.level FROM users u LEFT JOIN students s ON u.studentId = s.id WHERE u.id = ? AND u.status = ? LIMIT 1',
      [userId, 'active']
    )

    if (users.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado o inactivo.' })
    }

    // Generate short-lived SSO token (5 minutes)
    const ssoToken = jwt.sign(
      { userId: users[0].id, sso: true },
      JWT_SECRET,
      { expiresIn: '5m' }
    )

    res.json({ ssoToken })
  } catch (err) {
    console.error('SSO token error:', err)
    res.status(500).json({ error: 'Error interno del servidor.' })
  }
})

// Verify SSO token and return session (called by new app frontend)
app.get('/api/auth/sso-verify', async (req, res) => {
  try {
    const { token } = req.query
    if (!token) {
      return res.status(400).json({ error: 'Token es obligatorio.' })
    }

    // Verify the SSO token
    let decoded
    try {
      decoded = jwt.verify(token, JWT_SECRET)
    } catch {
      return res.status(401).json({ error: 'Token SSO inválido o expirado.' })
    }

    if (!decoded.sso || !decoded.userId) {
      return res.status(401).json({ error: 'Token no es un token SSO válido.' })
    }

    // Fetch user data
    const [users] = await pool.query(
      'SELECT u.id, u.fullName, u.email, u.role, u.status, u.studentId, s.level, s.classType FROM users u LEFT JOIN students s ON u.studentId = s.id WHERE u.id = ? LIMIT 1',
      [decoded.userId]
    )

    if (users.length === 0 || users[0].status !== 'active') {
      return res.status(404).json({ error: 'Usuario no encontrado o inactivo.' })
    }

    const user = users[0]

    // Auto-create or update subscription for SSO users (free access)
    await pool.query(
      `INSERT INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, ssoUser)
       VALUES (?, DATE_ADD(NOW(), INTERVAL 100 YEAR), 'active', 1)
       ON DUPLICATE KEY UPDATE ssoUser = 1, subscriptionStatus = 'active'`,
      [user.id]
    )

    // Impersonation flags propagate from the short SSO token to the
    // session token. Impersonated sessions get a SHORT life (2 h) so el
    // teacher no queda logueado como el alumno indefinidamente.
    const isImpersonating = !!decoded.impersonating
    const sessionPayload = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      studentId: user.studentId,
      level: user.level ? user.level.toUpperCase() : 'A1',
    }
    if (isImpersonating) {
      sessionPayload.impersonating = true
      sessionPayload.impersonatedBy = decoded.impersonatedBy || null
      sessionPayload.readOnly = !!decoded.readOnly
    }
    const sessionToken = jwt.sign(
      sessionPayload,
      JWT_SECRET,
      { expiresIn: isImpersonating ? '2h' : '30d' }
    )

    res.json({
      token: sessionToken,
      user: {
        id: user.id,
        name: user.fullName,
        email: user.email,
        role: user.role,
        level: user.level ? user.level.toUpperCase() : 'A1',
        studentId: user.studentId,
        classType: user.classType,
        subscription: { status: 'active', trialActive: false, paid: false, ssoUser: true, hasAccess: true },
        impersonating: isImpersonating || undefined,
        impersonatedBy: sessionPayload.impersonatedBy || undefined,
        readOnly: sessionPayload.readOnly || undefined,
      },
    })
  } catch (err) {
    console.error('SSO verify error:', err)
    res.status(500).json({ error: 'Error interno del servidor.' })
  }
})

// ─── B2C INTEGRATION: one-shot SSO link for active b2c students ──────
// Called server-to-server by b2c.aprender-aleman.de whenever a b2c
// student needs a direct-link to auto-login into Schule. Guarantees:
//
//   1. User exists in MySQL — created on-demand if not (same flow as
//      /register, but with a random unguessable password and ssoUser=1).
//   2. schule_subscriptions row is upserted to status='active' with a
//      100-year trial, matching the SSO flow. Free access as long as
//      b2c keeps calling this endpoint.
//   3. Returns an SSO JWT + the /auto-login redirect URL the student
//      should be sent to. Token expires in 5 minutes — one-shot.
//
// Auth: shared secret in env.B2C_SYNC_SECRET (separate from SSO_SECRET).
// Both b2c and Schule must have the same value set.
//
// Body: { email, full_name?, phone?, secret }
// Returns: { ssoToken, userId, redirectUrl }
// Nivel del alumno según b2c (students.current_level). Hasta 2026-09-25
// ningún alumno creado por SSO tenía fila en `students`, así que todos
// aparecían en A1 aunque b2c los tuviera en A2/B1 (caso Yenny). b2c lo
// manda en el sso-link y en el bulk sync; aquí se persiste igual que lo
// hace el admin de SCHULE al editar un usuario.
const SCHULE_LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2']
async function upsertStudentLevelFromB2c(userId, rawLevel) {
  if (!userId || !rawLevel) return
  let level = String(rawLevel).trim().toLowerCase()
  if (level === 'a0') level = 'a1'
  if (!SCHULE_LEVELS.includes(level)) return
  const [stu] = await pool.query('SELECT id, level FROM students WHERE userId = ? LIMIT 1', [userId])
  if (stu.length > 0) {
    if (stu[0].level !== level) {
      await pool.query('UPDATE students SET level = ? WHERE userId = ?', [level, userId])
    }
    return
  }
  const studentId = crypto.randomUUID()
  await pool.query('SET FOREIGN_KEY_CHECKS=0')
  await pool.query('INSERT INTO students (id, level, userId, classType) VALUES (?, ?, ?, ?)',
    [studentId, level, userId, null])
  await pool.query('UPDATE users SET studentId = ? WHERE id = ?', [studentId, userId])
  await pool.query('SET FOREIGN_KEY_CHECKS=1')
}

app.post('/api/b2c/sso-link', async (req, res) => {
  try {
    const {
      email, full_name, phone, secret,
      // Nivel de curso del alumno en b2c (A1..C1). Opcional.
      level: incomingLevel = null,
      // Rol a asignar si el usuario NO existe todavía en Schule.
      // Alumnos: 'schule_student' (default). Teachers: 'teacher'. Admins: 'admin'.
      // Si el usuario ya existe, su role local se respeta.
      role: incomingRole = null,
      // Impersonation: cuando un profesor de b2c aprieta "Ver como alumno",
      // b2c manda estos dos campos. El teacher se loguea COMO el alumno
      // pero SCHULE muestra un banner y bloquea las mutations para no
      // ensuciar el progreso.
      impersonatedBy = null,   // { id, email, fullName } del teacher
      readOnly = false,        // true = solo lectura (recomendado para teachers)
      // Deep-link opcional. Si b2c manda `next` (ej. "/deutschb1"), tras
      // el auto-login el usuario aterriza ahi en vez del dashboard default.
      // Se valida a path relativo para evitar open-redirect a otros dominios.
      next: nextPath = null,
    } = req.body || {}

    const B2C_SYNC_SECRET = process.env.B2C_SYNC_SECRET
    if (!B2C_SYNC_SECRET) {
      return res.status(500).json({ error: 'B2C_SYNC_SECRET no configurado en Schule.' })
    }
    if (secret !== B2C_SYNC_SECRET) {
      return res.status(403).json({ error: 'Acceso denegado.' })
    }
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'email es obligatorio.' })
    }

    const normEmail = email.trim().toLowerCase()

    // 1. Look up or create the user
    let [users] = await pool.query(
      'SELECT id, fullName, email, status FROM users WHERE email = ? LIMIT 1',
      [normEmail]
    )

    let userId
    if (users.length > 0) {
      userId = users[0].id
      // Re-activate if inactive (edge case: previously disabled user)
      if (users[0].status !== 'active') {
        await pool.query(
          'UPDATE users SET status = ?, updatedAt = NOW() WHERE id = ?',
          ['active', userId]
        )
      }
    } else {
      // Create a schule-only user with a random unguessable password.
      // They log in via SSO, so this password is never used — we use 48
      // hex chars of randomness + bcrypt at the default cost.
      //
      // NOTE: this file is ESM ("type":"module") and uses the `crypto`
      // import from the top. The old code had `require('crypto')` here
      // which throws ReferenceError in ESM — every NEW b2c student going
      // through this endpoint was failing with 500. Fixed by using the
      // imported binding directly.
      userId = crypto.randomUUID()
      const randomPassword = crypto.randomBytes(48).toString('hex')
      const hashed = await bcrypt.hash(randomPassword, 10)
      const now = new Date()

      // Rol a crear: si b2c pasa 'teacher'/'admin'/'superadmin' → staff.
      // Sino, alumno (schule_student). Impersonation NUNCA cambia el
      // role del target — el target es siempre el alumno.
      const validStaffRoles = ['teacher', 'admin', 'superadmin']
      const newRole = validStaffRoles.includes(incomingRole)
        ? incomingRole
        : 'schule_student'

      const conn = await pool.getConnection()
      await conn.beginTransaction()
      try {
        await conn.query('SET FOREIGN_KEY_CHECKS=0')
        await conn.query(
          'INSERT INTO users (id, fullName, email, password, role, status, studentId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [userId, (full_name || (newRole === 'schule_student' ? 'Estudiante' : 'Profesor')).trim(),
           normEmail, hashed, newRole, 'active', null, now, now]
        )
        await conn.query('SET FOREIGN_KEY_CHECKS=1')
        // Solo alumnos tienen progress + subscription. Los teachers no
        // consumen XP/trial; usan la app para ver como alumno o para
        // navegar el contenido.
        if (newRole === 'schule_student') {
          await conn.query('INSERT INTO schule_progress (userId) VALUES (?)', [userId])
        }
        await conn.commit()
      } catch (txErr) {
        await conn.rollback()
        throw txErr
      } finally {
        conn.release()
      }
    }

    // 2. Upsert subscription solo para alumnos (staff no consume trial).
    //    Chequeamos el role FINAL en la DB porque puede ser un usuario
    //    pre-existente con role distinto al que b2c mandó ahora.
    const [roleRows] = await pool.query(
      'SELECT role FROM users WHERE id = ? LIMIT 1', [userId]
    )
    const currentRole = roleRows[0]?.role
    const isStudent = !['teacher', 'admin', 'superadmin'].includes(currentRole)
    if (isStudent) {
      await pool.query(
        `INSERT INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, ssoUser)
         VALUES (?, DATE_ADD(NOW(), INTERVAL 100 YEAR), 'active', 1)
         ON DUPLICATE KEY UPDATE ssoUser = 1, subscriptionStatus = 'active',
                                 trialEndsAt = DATE_ADD(NOW(), INTERVAL 100 YEAR)`,
        [userId]
      )
      // Nivel según b2c — no bloquea el SSO si falla.
      await upsertStudentLevelFromB2c(userId, incomingLevel).catch(e =>
        console.error('[sso-link] level upsert failed:', e?.message || e))
    }

    // 3. Generate the SSO token — incluye info de impersonación si aplica
    const jwtPayload = { userId, sso: true }
    if (impersonatedBy && typeof impersonatedBy === 'object') {
      jwtPayload.impersonating = true
      jwtPayload.impersonatedBy = {
        id: impersonatedBy.id || null,
        email: impersonatedBy.email || null,
        fullName: impersonatedBy.fullName || impersonatedBy.name || null,
      }
      jwtPayload.readOnly = !!readOnly
      // Log de auditoría — quién vio como quién y cuándo.
      pool.query(
        `INSERT INTO schule_impersonation_log (teacherId, teacherEmail, studentUserId, studentEmail, readOnly)
         VALUES (?, ?, ?, ?, ?)`,
        [impersonatedBy.id, impersonatedBy.email, userId, normEmail, readOnly ? 1 : 0]
      ).catch(() => {}) // fail-silent; sin log no bloquea la impersonación
    }
    const ssoToken = jwt.sign(jwtPayload, JWT_SECRET, { expiresIn: '5m' })

    // 4. Return the ready-to-use redirect URL. The /auto-login page is
    //    served by the FRONTEND (Vite on Vercel), NOT by this Express
    //    backend. Use CLIENT_URL if set, otherwise derive from the
    //    request host by stripping the "api-" prefix when present.
    let frontendOrigin = process.env.CLIENT_URL
    if (!frontendOrigin) {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'schule.aprender-aleman.de')
      const frontendHost = host.replace(/^api-/, '')
      frontendOrigin = `https://${frontendHost}`
    }
    // Validar `next` a path relativo (empieza con "/" pero NO con "//" ni
    // esquema). Rechazar cualquier otra cosa para prevenir open-redirect.
    let safeNext = null
    if (typeof nextPath === 'string' && nextPath.length > 0 && nextPath.length < 500) {
      if (/^\/[^/\\]/.test(nextPath) && !/^\/\//.test(nextPath)) {
        safeNext = nextPath
      }
    }
    const nextParam = safeNext ? `&next=${encodeURIComponent(safeNext)}` : ''
    const redirectUrl = `${frontendOrigin.replace(/\/$/, '')}/auto-login?token=${ssoToken}${nextParam}`

    res.json({ ssoToken, userId, redirectUrl })
  } catch (err) {
    console.error('B2C SSO-link error:', err)
    res.status(500).json({ error: 'Error interno del servidor.' })
  }
})

// ─── REGISTER ────────────────────────────────────────
// SCHULE-only registration.  Uses role = 'schule_student' so that these
// users do NOT appear in the academy app (b2c.aprender-aleman.de), which
// queries WHERE role = 'student'.  No `students` record is created —
// level defaults to A1 via COALESCE / fallback.
app.post('/api/auth/register', loginRateLimit, async (req, res) => {
  try {
    const { fullName, email, password } = req.body
    if (!fullName || !email || !password) {
      return res.status(400).json({ error: 'Nombre, email y contraseña son obligatorios.' })
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' })
    }

    // Check if email exists
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email.trim().toLowerCase()])
    if (existing.length > 0) {
      return res.status(409).json({ error: 'Este correo ya está registrado.' })
    }

    const { randomUUID } = await import('crypto')
    const userId = randomUUID()
    const hashedPassword = await bcrypt.hash(password, 10)
    const now = new Date()

    const conn = await pool.getConnection()
    await conn.beginTransaction()
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS=0')

      // Create user with role 'schule_student' and NO studentId
      // (no students record → invisible to the academy app)
      await conn.query(
        'INSERT INTO users (id, fullName, email, password, role, status, studentId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [userId, fullName.trim(), email.trim().toLowerCase(), hashedPassword, 'schule_student', 'active', null, now, now]
      )

      await conn.query('SET FOREIGN_KEY_CHECKS=1')

      // Create initial progress
      await conn.query(
        'INSERT INTO schule_progress (userId) VALUES (?)',
        [userId]
      )

      // Create subscription (free trial, not SSO).
      // Compute trialEndsAt server-side to avoid any TZ skew.
      await conn.query(
        `INSERT INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, ssoUser, noTrial)
         VALUES (?, DATE_ADD(NOW(), INTERVAL 5 DAY), 'trialing', 0, ?)`,
        [userId, NEW_PLANS_LIVE ? 1 : 0]
      )

      await conn.commit()
      conn.release()
    } catch (txErr) {
      await conn.rollback()
      conn.release()
      throw txErr
    }

    // Generate JWT — note: studentId is null, level defaults to A1
    const token = jwt.sign(
      { id: userId, email: email.trim().toLowerCase(), fullName: fullName.trim(), role: 'schule_student', studentId: null, level: 'A1' },
      JWT_SECRET,
      { expiresIn: '30d' }
    )

    // Display-only echo of the trial end (DB value was set server-side above).
    // Safe to compute in JS now that the pool runs in UTC.
    const trialEndsAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)

    res.status(201).json({
      token,
      user: {
        id: userId, name: fullName.trim(), email: email.trim().toLowerCase(), role: 'schule_student', level: 'A1', studentId: null, classType: null,
        subscription: {
          status: 'trialing', trialEndsAt, paid: false, ssoUser: false,
          trialActive: !NEW_PLANS_LIVE, hasAccess: !NEW_PLANS_LIVE, hasHans: !NEW_PLANS_LIVE,
          noTrial: NEW_PLANS_LIVE, plan: null, hasClub: false, refundableUntil: null,
        },
      },
    })
  } catch (err) {
    console.error('Register error:', err)
    res.status(500).json({ error: 'Error al registrar usuario.' })
  }
})

// ─── PROGRESS: GET ───────────────────────────────────
app.get('/api/progress', authMiddleware, subscriptionMiddleware, async (req, res) => {
  try {
    const userId = req.user.id

    // Get or create progress
    let [rows] = await pool.query('SELECT * FROM schule_progress WHERE userId = ?', [userId])
    if (rows.length === 0) {
      await pool.query('INSERT INTO schule_progress (userId) VALUES (?)', [userId])
      ;[rows] = await pool.query('SELECT * FROM schule_progress WHERE userId = ?', [userId])
    }
    const p = rows[0]

    // Get completed exercises (feedback solo se devuelve para los ultimos
    // 100 — writing/speaking almacenan JSON estructurado en esa columna;
    // el resto es null).
    const [results] = await pool.query(
      'SELECT exerciseId, exerciseType, score, perfect, xpEarned, feedback, completedAt FROM schule_exercise_results WHERE userId = ? ORDER BY completedAt DESC LIMIT 100',
      [userId]
    )

    // Get achievements
    const [achievements] = await pool.query(
      'SELECT achievementId, earnedAt FROM schule_achievements WHERE userId = ?',
      [userId]
    )

    res.json({
      xp: p.xp,
      streak: p.streak,
      lastActivityDate: p.lastActivityDate,
      perfectStreak: p.perfectStreak,
      skillScores: {
        grammar: p.skillGrammar,
        reading: p.skillReading,
        listening: p.skillListening,
        writing: p.skillWriting,
        speaking: p.skillSpeaking || 0,
      },
      completedExercises: [...new Set(results.map(r => r.exerciseId))],
      exerciseHistory: results.map(r => {
        let feedback = null
        if (r.feedback) {
          // mysql2 devuelve JSON como objeto ya parseado, pero por si acaso
          // llega como string (driver antiguo) intentamos parsearlo tambien.
          feedback = typeof r.feedback === 'string'
            ? (() => { try { return JSON.parse(r.feedback) } catch { return null } })()
            : r.feedback
        }
        return {
          exerciseId: r.exerciseId,
          type: r.exerciseType,
          score: r.score,
          perfect: !!r.perfect,
          xpEarned: r.xpEarned,
          completedAt: r.completedAt,
          feedback,
        }
      }),
      achievements: achievements.map(a => a.achievementId),
    })
  } catch (err) {
    console.error('Get progress error:', err)
    res.status(500).json({ error: 'Error al obtener progreso.' })
  }
})

// ─── PROGRESS: RECORD EXERCISE ───────────────────────
app.post('/api/progress/exercise', authMiddleware, subscriptionMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const userId = req.user.id
    const { exerciseId, exerciseType, score, perfect, xpEarned, timeSpent, feedback } = req.body
    if (!exerciseId || score === undefined) {
      return res.status(400).json({ error: 'Faltan datos del ejercicio.' })
    }

    // Feedback JSON solo para writing/speaking (grammar/reading/listening
    // no producen feedback estructurado). Se serializa aca; null si no viene.
    const feedbackJson = feedback && typeof feedback === 'object'
      ? JSON.stringify(feedback)
      : null

    // Insert exercise result
    await pool.query(
      'INSERT INTO schule_exercise_results (userId, exerciseId, exerciseType, score, perfect, xpEarned, timeSpent, feedback) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, exerciseId, exerciseType || 'grammar', score, perfect ? 1 : 0, xpEarned || 0, timeSpent || 0, feedbackJson]
    )

    // Update progress totals
    const skillCol = { grammar: 'skillGrammar', reading: 'skillReading', listening: 'skillListening', writing: 'skillWriting', speaking: 'skillSpeaking' }[exerciseType] || 'skillGrammar'

    // Calculate new skill score (average of last 20 exercises of this type)
    const [recentScores] = await pool.query(
      'SELECT score FROM schule_exercise_results WHERE userId = ? AND exerciseType = ? ORDER BY completedAt DESC LIMIT 20',
      [userId, exerciseType]
    )
    const avgScore = Math.round(recentScores.reduce((sum, r) => sum + r.score, 0) / recentScores.length)

    // Update streak
    const today = new Date().toISOString().split('T')[0]
    const [prog] = await pool.query('SELECT lastActivityDate, streak, perfectStreak FROM schule_progress WHERE userId = ?', [userId])
    let newStreak = 1
    let newPerfectStreak = perfect ? 1 : 0
    if (prog.length > 0) {
      const last = prog[0].lastActivityDate ? new Date(prog[0].lastActivityDate).toISOString().split('T')[0] : null
      if (last === today) {
        newStreak = prog[0].streak
        newPerfectStreak = perfect ? prog[0].perfectStreak + 1 : 0
      } else {
        const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0]
        newStreak = last === yesterday ? prog[0].streak + 1 : 1
        newPerfectStreak = perfect ? prog[0].perfectStreak + 1 : 0
      }
    }

    await pool.query(
      `UPDATE schule_progress SET xp = xp + ?, streak = ?, perfectStreak = ?, lastActivityDate = ?, ${skillCol} = ? WHERE userId = ?`,
      [xpEarned || 0, newStreak, newPerfectStreak, today, avgScore, userId]
    )

    res.json({ ok: true, streak: newStreak, perfectStreak: newPerfectStreak })
  } catch (err) {
    console.error('Record exercise error:', err)
    res.status(500).json({ error: 'Error al guardar resultado.' })
  }
})

// ─── PROGRESS: SAVE ACHIEVEMENT ──────────────────────
app.post('/api/progress/achievement', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { achievementId } = req.body
    if (!achievementId) return res.status(400).json({ error: 'Falta achievementId.' })

    await pool.query(
      'INSERT IGNORE INTO schule_achievements (userId, achievementId) VALUES (?, ?)',
      [req.user.id, achievementId]
    )
    res.json({ ok: true })
  } catch (err) {
    console.error('Achievement error:', err)
    res.status(500).json({ error: 'Error al guardar logro.' })
  }
})

// ─── EXPLORER CHALLENGE: STATUS ──────────────────────
// Returns which of the 5 skill types the user has tried, whether the challenge
// is completed, and whether the +10 lesson bonus has already been claimed.
const EXPLORER_SKILLS = ['grammar', 'reading', 'listening', 'writing', 'speaking']

app.get('/api/explorer-challenge', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id
    const done = await getExplorerSkills(userId)
    const skillsDone = EXPLORER_SKILLS.filter(s => done.includes(s))
    const completed = skillsDone.length >= EXPLORER_SKILLS.length
    const claimed = await hasExplorerBonus(userId)
    res.json({
      skills: EXPLORER_SKILLS,
      skillsDone,
      completed,
      claimed,
      bonus: EXPLORER_CHALLENGE_BONUS_XP,
    })
  } catch (err) {
    console.error('Explorer challenge status error:', err)
    res.status(500).json({ error: 'Error al obtener el reto explorador.' })
  }
})

// ─── EXPLORER CHALLENGE: CLAIM BONUS ─────────────────
// Awards +10 free lessons once the user has completed ≥1 exercise in each
// of the 5 skill types. Tracked via the schule_achievements table.
app.post('/api/explorer-challenge/claim', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id
    const alreadyClaimed = await hasExplorerBonus(userId)
    if (alreadyClaimed) {
      return res.json({ ok: true, alreadyClaimed: true, bonus: EXPLORER_CHALLENGE_BONUS_XP })
    }
    const done = await getExplorerSkills(userId)
    const missing = EXPLORER_SKILLS.filter(s => !done.includes(s))
    if (missing.length > 0) {
      return res.status(400).json({ error: 'Challenge noch nicht abgeschlossen.', missing })
    }
    await pool.query(
      'INSERT IGNORE INTO schule_achievements (userId, achievementId) VALUES (?, ?)',
      [userId, EXPLORER_CHALLENGE_ID]
    )
    res.json({ ok: true, alreadyClaimed: false, bonus: EXPLORER_CHALLENGE_BONUS_XP })
  } catch (err) {
    console.error('Explorer challenge claim error:', err)
    res.status(500).json({ error: 'Error al reclamar bonificación.' })
  }
})

// ─── REVIEWS ──────────────────────────────────────────
// Get the current user's review (if any) — used by frontend to know
// whether to show the prompt and to allow editing.
app.get('/api/reviews/me', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, rating, comment, published, createdAt FROM schule_reviews WHERE userId = ? LIMIT 1',
      [req.user.id]
    )
    res.json({ review: rows[0] || null })
  } catch (err) {
    console.error('Get my review error:', err)
    res.status(500).json({ error: 'Error al obtener reseña.' })
  }
})

// Submit / update a review. Auto-publishes if rating >= 4.
app.post('/api/reviews', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { rating, comment } = req.body
    const r = parseInt(rating)
    if (!r || r < 1 || r > 5) return res.status(400).json({ error: 'Bewertung muss zwischen 1 und 5 liegen.' })
    const text = String(comment || '').trim().slice(0, 1000)
    const autoPublish = r >= 4 ? 1 : 0
    const [result] = await pool.query(
      `INSERT INTO schule_reviews (userId, rating, comment, published)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment),
         published = VALUES(published), createdAt = NOW()`,
      [req.user.id, r, text, autoPublish]
    )
    // affectedRows is 1 for a fresh insert and 2 for an update, so the bonus
    // can only be granted once even if two submits race.
    const firstReview = result.affectedRows === 1

    // Trial users get the bonus as a higher free limit (see getSubscriptionInfo).
    // Paid and SSO users have no limit, so their thank-you is real XP.
    let bonusKind = 'limit'
    if (firstReview) {
      const sub = await getSubscriptionInfo(req.user.id).catch(() => null)
      if (sub && (sub.paid || sub.ssoUser)) {
        await pool.query(
          'UPDATE schule_progress SET xp = xp + ? WHERE userId = ?',
          [REVIEW_BONUS_XP, req.user.id]
        )
        bonusKind = 'xp'
      }
    }
    res.json({
      ok: true,
      published: !!autoPublish,
      bonusAwarded: firstReview,
      bonusXP: firstReview ? REVIEW_BONUS_XP : 0,
      bonusKind,
    })
  } catch (err) {
    console.error('Submit review error:', err)
    res.status(500).json({ error: 'Error al guardar reseña.' })
  }
})

// Public list of published reviews (rating >= 4) for the landing page.
app.get('/api/reviews/public', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.rating, r.comment, r.createdAt, u.fullName as name
       FROM schule_reviews r
       JOIN users u ON u.id = r.userId
       WHERE r.published = 1 AND r.rating >= 4 AND r.comment IS NOT NULL AND r.comment != ''
       ORDER BY r.rating DESC, r.createdAt DESC
       LIMIT 12`
    )
    // Anonymize: use first name + last-initial
    const reviews = rows.map(r => {
      const parts = String(r.name || '').trim().split(/\s+/)
      const display = parts[0] + (parts[1] ? ` ${parts[1][0]}.` : '')
      return { name: display || 'Schüler', rating: r.rating, comment: r.comment, date: r.createdAt }
    })
    res.json({ reviews })
  } catch (err) {
    console.error('Public reviews error:', err)
    res.json({ reviews: [] })
  }
})

// ─── IMPERSONATION log + read-only middleware ─────────
// schule_impersonation_log: audit trail de cada vez que un teacher (o
// admin) inicia sesión como un alumno. Se completa desde /api/b2c/sso-link
// y desde /api/admin/impersonate.
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_impersonation_log (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        teacherId VARCHAR(191),
        teacherEmail VARCHAR(255),
        studentUserId VARCHAR(191) NOT NULL,
        studentEmail VARCHAR(255),
        readOnly TINYINT(1) NOT NULL DEFAULT 1,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_teacher (teacherEmail, createdAt),
        INDEX idx_student (studentUserId, createdAt)
      )
    `)
  } catch (err) {
    console.error('Failed to create schule_impersonation_log:', err.message)
  }
})()

/**
 * Middleware que bloquea mutations cuando el JWT viene con readOnly=true.
 * Usar en todos los endpoints que modifiquen estado del alumno:
 * /api/progress/*, /api/chat, /api/pruefungen/attempts, /api/reviews,
 * /api/ai/*, etc. Los GET/HEAD nunca se bloquean.
 */
function blockIfReadOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  if (req.user?.readOnly) {
    return res.status(403).json({
      error: 'Estás viendo como alumno en modo solo lectura. No podés modificar su progreso.',
      code: 'read_only_impersonation',
    })
  }
  next()
}

// ─── PUSH NOTIFICATIONS: register device token ────────
// Called by the Capacitor shell after FCM/APNs hands back a token.
// The backend later uses this to target the alumno with server-initiated
// pushes (streak reminders, exam-real cooldown expired, new content).
//
// Table is auto-created below. Upsert by (userId, platform, token) so
// re-registering the same device is idempotent.
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_device_tokens (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        platform VARCHAR(16) NOT NULL,
        token VARCHAR(512) NOT NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_token (token(191)),
        INDEX idx_user (userId)
      )
    `)
  } catch (err) {
    console.error('Failed to create schule_device_tokens:', err.message)
  }
})()

app.post('/api/notifications/register-token', authMiddleware, async (req, res) => {
  try {
    const { token, platform } = req.body || {}
    if (!token || typeof token !== 'string' || token.length < 20) {
      return res.status(400).json({ error: 'Token inválido.' })
    }
    if (!['ios', 'android'].includes(platform)) {
      return res.status(400).json({ error: 'Plataforma inválida.' })
    }
    await pool.query(
      `INSERT INTO schule_device_tokens (userId, platform, token)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE userId = VALUES(userId), platform = VALUES(platform), updatedAt = NOW()`,
      [req.user.id, platform, token]
    )
    res.json({ ok: true })
  } catch (err) {
    console.error('register-token error:', err.message)
    res.status(500).json({ error: 'Error al registrar dispositivo.' })
  }
})

// ─── REFERRAL (proxy a b2c, fail-silent) ──────────────
// b2c owns el sistema de referidos. Schule solo lo muestra si el alumno
// viene de la academia (ssoUser=1 o b2c dice isActiveStudent). Cualquier
// error o alumno no-academia → 404, así el frontend esconde el botón sin
// mostrar mensajes de error.
app.get('/api/referral', authMiddleware, async (req, res) => {
  const HIDE = () => res.status(404).json({ available: false })
  try {
    if (!b2c.isConfigured()) return HIDE()

    // Solo alumnos de la academia. Bypass staff explícito (no ven referidos).
    if (['admin', 'superadmin', 'teacher'].includes(req.user?.role)) return HIDE()

    // ssoUser=1 en la subscription → creado vía b2c SSO
    let isAcademy = false
    try {
      const sub = await getSubscriptionInfo(req.user.id)
      if (sub?.ssoUser) isAcademy = true
    } catch {}

    // Doble check contra b2c si el flag local no lo dice
    if (!isAcademy) {
      try {
        const verdict = await b2c.verifyEmailCached(req.user.email)
        if (verdict?.isActiveStudent) isAcademy = true
      } catch {
        // b2c caído → no exponemos referidos
        return HIDE()
      }
    }
    if (!isAcademy) return HIDE()

    const data = await b2c.fetchReferralCached(req.user.email)
    if (!data || !data.code) return HIDE()

    res.json({
      available: true,
      code: data.code,
      link: data.link,
      invited_count: data.invited_count,
      classes_earned: data.classes_earned,
    })
  } catch (err) {
    // Fail-silent — nunca romper la app por el referral
    console.warn('[referral] hidden:', err.message)
    HIDE()
  }
})

// ─── INTERNAL: STUDENT PROGRESS (for b2c / CRM) ───────
// Consumed by b2c when a student's `clases_restantes` reaches 0 (or
// whenever the academy wants to check level-guarantee eligibility). Also
// used to populate certificates with real numbers instead of estimates.
//
// Auth: header `X-Internal-Api-Key` matching env B2C_SYNC_SECRET.
//       (Same shared secret used by /api/b2c/sso-link, so no new env var
//       to distribute.)
//
// Returns per-level:
//   • path.pct  — % of that level's exercises the student has completed
//                 with score >= PATH_PASS_THRESHOLD.
//   • pruefung  — best result per exam module (Lesen/Hören/Schreiben/
//                 Sprechen) for the student's current level.
//   • guarantee — flags the CRM can act on directly, e.g. eligibility
//                 for the level-guarantee refund.
//
// Denominators come from server/exerciseTotals.json, generated from
// src/data by scripts/exercise-totals.mjs (Coolify's server container
// doesn't ship the src/ tree). `npm run build` fails if it is stale.
const LEVEL_EXERCISE_TOTALS = JSON.parse(fs.readFileSync(new URL('./exerciseTotals.json', import.meta.url), 'utf8'))
const PATH_PASS_THRESHOLD = 70        // % score needed to count an exercise as "done"
const GUARANTEE_PATH_THRESHOLD = 85   // % of the path needed for the level-guarantee flag

// Hasta noviembre 2026 los totales estaban desfasados (faltaban 15
// ejercicios por nivel) y el % salía inflado. Quien llegó al 85 % con
// aquellos totales, con ejercicios hechos antes del corte, lo conserva.
const LEGACY_EXERCISE_TOTALS = { A1: 142, A2: 139, B1: 138, B2: 138, C1: 138 }
const LEGACY_PATH_CUTOFF = '2026-11-10 00:00:00'

async function pathProgress(userId, level) {
  const lvl = String(level || '').toUpperCase()
  const [rows] = await pool.query(
    `SELECT COUNT(DISTINCT exerciseId) AS n,
            COUNT(DISTINCT CASE WHEN completedAt < ? THEN exerciseId END) AS legacyN
       FROM schule_exercise_results
      WHERE userId = ? AND score >= ? AND exerciseId LIKE ?`,
    [LEGACY_PATH_CUTOFF, userId, PATH_PASS_THRESHOLD, `%-${lvl.toLowerCase()}-%`]
  )
  const completed = Number(rows[0]?.n || 0)
  const total = LEVEL_EXERCISE_TOTALS[lvl] || 0
  const pct = total > 0 ? Math.min(100, Math.round((100 * completed) / total)) : 0
  const legacyTotal = LEGACY_EXERCISE_TOTALS[lvl] || 0
  const legacy = legacyTotal > 0 && pct < GUARANTEE_PATH_THRESHOLD &&
    Math.round((100 * Number(rows[0]?.legacyN || 0)) / legacyTotal) >= GUARANTEE_PATH_THRESHOLD
  return { completed, total, pct, legacy, meets: pct >= GUARANTEE_PATH_THRESHOLD || legacy }
}
const PRUEFUNG_MODULES = ['lesen', 'hoeren', 'schreiben', 'sprechen']

app.get('/api/internal/student/progress', async (req, res) => {
  const providedKey = req.headers['x-internal-api-key'] || ''
  const expected = process.env.B2C_SYNC_SECRET
  if (!expected || providedKey !== expected) {
    return res.status(403).json({ error: 'Forbidden' })
  }

  const email = String(req.query?.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email requerido.' })
  }

  try {
    // 1. Find user + effective level + last activity
    const [users] = await pool.query(
      `SELECT u.id, u.email, u.fullName, u.role, u.status, u.studentId,
              s.level AS studentLevel,
              sp.lastActivityDate, sp.xp
         FROM users u
         LEFT JOIN students s ON u.studentId = s.id
         LEFT JOIN schule_progress sp ON sp.userId = u.id
        WHERE u.email = ? LIMIT 1`,
      [email]
    )
    if (users.length === 0) {
      return res.json({ found: false, email })
    }
    const user = users[0]
    const level = String(user.studentLevel || 'A1').toUpperCase()

    // 2. Path progress: unique exerciseIds with score >= threshold whose
    //    ID prefix matches the level (e.g. 'g-b2-…', 'r-b2-…').
    const path = await pathProgress(user.id, level)
    const { completed, total } = path
    const pathPct = path.pct

    // 3. Prüfung: best result per module at the student's level.
    // ONLY real attempts count for the level-guarantee flag. Simulacros
    // are broken out as a separate summary for the CRM's information.
    async function bestPerModule(modeFilter) {
      const [rows] = await pool.query(
        `SELECT module,
                MAX(score / NULLIF(maxScore, 0) * 100) AS bestPct,
                COUNT(*) AS attempts,
                MAX(passed) AS everPassed,
                MAX(finishedAt) AS lastAttemptAt
           FROM schule_pruefungen_attempts
          WHERE userId = ? AND level = ? AND mode = ?
            AND finishedAt IS NOT NULL AND maxScore > 0 AND ${REVIEW_COUNTS_SQL}
          GROUP BY module`,
        [user.id, level, modeFilter]
      )
      const out = {}
      for (const m of PRUEFUNG_MODULES) out[m] = null
      for (const r of rows) {
        if (!PRUEFUNG_MODULES.includes(r.module)) continue
        out[r.module] = {
          bestPct: Math.round(Number(r.bestPct) || 0),
          attempts: Number(r.attempts) || 0,
          passed: !!r.everPassed,
          lastAttemptAt: r.lastAttemptAt,
        }
      }
      return out
    }

    const modules = await bestPerModule('real')
    const simulModules = await bestPerModule('simulation')
    const { passedCount, allPassed, compensated, avgPct } = levelPassStatus(level, modules)

    res.json({
      found: true,
      email: user.email,
      name: user.fullName,
      role: user.role,
      status: user.status,
      level,
      xp: Number(user.xp || 0),
      lastActivityDate: user.lastActivityDate,
      path: {
        completed,
        total,
        pct: pathPct,
        passThreshold: PATH_PASS_THRESHOLD,
      },
      pruefung: {
        level,
        modules,           // real-mode results (source of truth for certification)
        simulacros: simulModules,
        passedCount,
        allPassed,
        compensated,       // A1/A2: aprobado por media sin aprobar los 4 módulos
        avgPct,
      },
      guarantee: {
        pathThreshold: GUARANTEE_PATH_THRESHOLD,
        meetsPathThreshold: path.meets,
        // true = cumple solo por los totales antiguos (ejercicios previos al corte)
        meetsPathByLegacyTotals: path.legacy,
        passedPruefung: allPassed,
        // Suggested combined flag for a level certificate. The CRM can
        // still pick its own combination — both signals are exposed above.
        eligibleForLevelCertificate: allPassed || path.meets,
      },
      // Cuadernos hechos del nivel. Informativo: aún no condiciona la garantía.
      hefte: await heftProgress.levelSummary(user.id, level),
    })
  } catch (err) {
    console.error('[internal/student/progress] error:', err.message)
    res.status(500).json({ error: 'Error al consultar progreso.' })
  }
})

// ─── INTERNAL: ISSUE LEVEL CERTIFICATE ────────────────
// The CRM POSTs when the academy has decided to hand the certificate
// over to the student. We double-check eligibility, snapshot the
// current scores, and freeze the source attempts so they can't be
// re-graded afterwards.
//
// Auth: X-Internal-Api-Key against B2C_SYNC_SECRET.
app.post('/api/internal/certificate/issue', async (req, res) => {
  const providedKey = req.headers['x-internal-api-key'] || ''
  const expected = process.env.B2C_SYNC_SECRET
  if (!expected || providedKey !== expected) {
    return res.status(403).json({ error: 'Forbidden' })
  }
  const { email, level, issuedBy = 'crm' } = req.body || {}
  if (!email || !level) return res.status(400).json({ error: 'email y level son obligatorios.' })

  try {
    const emailLc = String(email).trim().toLowerCase()
    const lvl = String(level).toUpperCase()

    const [users] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [emailLc])
    if (users.length === 0) return res.status(404).json({ error: 'Alumno no encontrado.' })
    const userId = users[0].id

    // Best real attempt per module (id + score) at this level
    const [rows] = await pool.query(
      `SELECT module,
              (SELECT id FROM schule_pruefungen_attempts a2
                WHERE a2.userId = a.userId AND a2.level = a.level AND a2.module = a.module
                  AND a2.mode = 'real' AND a2.finishedAt IS NOT NULL AND a2.maxScore > 0
                  AND (a2.reviewStatus IS NULL OR a2.reviewStatus = 'confirmed')
                ORDER BY (a2.score / a2.maxScore) DESC, a2.finishedAt ASC LIMIT 1) AS attemptId,
              MAX(score / NULLIF(maxScore, 0) * 100) AS bestPct,
              MAX(passed) AS everPassed
         FROM schule_pruefungen_attempts a
        WHERE a.userId = ? AND a.level = ? AND a.mode = 'real'
          AND a.finishedAt IS NOT NULL AND a.maxScore > 0
          AND (a.reviewStatus IS NULL OR a.reviewStatus = 'confirmed')
        GROUP BY module`,
      [userId, lvl]
    )
    const modules = {}
    for (const m of PRUEFUNG_MODULES) modules[m] = null
    const attemptIds = []
    for (const r of rows) {
      if (!PRUEFUNG_MODULES.includes(r.module)) continue
      modules[r.module] = {
        bestPct: Math.round(Number(r.bestPct) || 0),
        passed: !!r.everPassed,
        attemptId: r.attemptId,
      }
      if (r.attemptId) attemptIds.push(r.attemptId)
    }
    const { allPassed, compensated } = levelPassStatus(lvl, modules)

    // Path % (same rule as /api/internal/student/progress)
    const path = await pathProgress(userId, lvl)
    const pathPct = path.pct

    if (!allPassed && !path.meets) {
      return res.status(400).json({
        error: 'El alumno no cumple los requisitos para certificar (necesita aprobar los 4 módulos reales —A1/A2: media del 60 % sin ningún módulo por debajo del 40 %; B1-C2: un único módulo entre 50 y 59 % vale con media del 65 %— O alcanzar 85% de la ruta).',
        allPassed,
        pathPct,
      })
    }

    // Snapshot + issue
    const [certResult] = await pool.query(
      `INSERT INTO schule_certificates (userId, level, attemptIds, scoreSnapshot, pathPctSnapshot, issuedBy)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, lvl, JSON.stringify(attemptIds), JSON.stringify(modules), pathPct, issuedBy]
    )

    // Freeze the source attempts so their scores never change again
    if (attemptIds.length > 0) {
      await pool.query(
        `UPDATE schule_pruefungen_attempts SET frozenAt = NOW()
          WHERE id IN (${attemptIds.map(() => '?').join(',')}) AND frozenAt IS NULL`,
        attemptIds
      )
    }

    res.json({
      certificateId: certResult.insertId,
      userId,
      level: lvl,
      modules,
      pathPct,
      basedOn: allPassed ? (compensated ? 'pruefung_passed_compensated' : 'pruefung_passed') : 'path_threshold_reached',
      frozenAttemptIds: attemptIds,
    })
  } catch (err) {
    console.error('[certificate/issue] error:', err.message)
    res.status(500).json({ error: 'Error al emitir certificado.' })
  }
})

// ─── AUTH DEBUG (admin only) ──────────────────────────
// Quick triage tool: tells the admin exactly why a given email can't log in.
// Returns local-user state, b2c verdict and the last 5 magic-link rows.
app.get('/api/admin/auth-debug', authMiddleware, async (req, res) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Acceso denegado.' })
  }
  const email = String(req.query?.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email requerido.' })
  }

  const out = { email, local: null, b2c: null, magicLinks: [] }

  // 1. Local user
  try {
    const [rows] = await pool.query(
      'SELECT id, fullName, email, role, status, b2cRole, studentId, languagePreference, createdAt FROM users WHERE email = ? LIMIT 1',
      [email]
    )
    out.local = rows[0] || null
  } catch (e) {
    out.local = { error: e.message }
  }

  // 2. b2c
  if (b2c.isConfigured()) {
    try {
      const verdict = await b2c.verifyEmailCached(email)
      out.b2c = {
        isActiveStudent: !!verdict.isActiveStudent,
        role: verdict.role || null,
        raw: verdict.raw || null,
      }
    } catch (e) {
      out.b2c = { error: e.message, code: e.code }
    }
  } else {
    out.b2c = { configured: false }
  }

  // 3. Recent magic links for this email
  try {
    const [rows] = await pool.query(
      `SELECT id, expiresAt, usedAt, requesterIp, createdAt
         FROM schule_magic_links
        WHERE email = ?
        ORDER BY createdAt DESC
        LIMIT 5`,
      [email]
    )
    out.magicLinks = rows
  } catch (e) {
    out.magicLinks = { error: e.message }
  }

  res.json(out)
})

// ─── ADMIN: AI USAGE / COST OVERVIEW ──────────────────
// Summary of Anthropic spending over the last N days. Helps decide where
// to optimise next. Cache hits are listed separately so you can see how
// much the eval-cache is actually saving.
app.get('/api/admin/ai-usage', authMiddleware, async (req, res) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Acceso denegado.' })
  }
  const days = Math.min(90, Math.max(1, parseInt(req.query?.days) || 7))

  try {
    // Tokens + calls per endpoint (only billed calls — cacheHit=0)
    const [perEndpoint] = await pool.query(
      `SELECT endpoint,
              model,
              COUNT(*) AS calls,
              SUM(inputTokens) AS inputTokens,
              SUM(outputTokens) AS outputTokens
         FROM schule_ai_usage
        WHERE createdAt >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND cacheHit = 0
        GROUP BY endpoint, model
        ORDER BY (SUM(inputTokens) + SUM(outputTokens)) DESC`,
      [days]
    )

    // Cache savings summary
    const [cacheSummary] = await pool.query(
      `SELECT endpoint, COUNT(*) AS hits
         FROM schule_ai_usage
        WHERE createdAt >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND cacheHit = 1
        GROUP BY endpoint
        ORDER BY hits DESC`,
      [days]
    )

    // Top 10 heaviest users
    const [topUsers] = await pool.query(
      `SELECT u.id, u.email, u.fullName,
              COUNT(*) AS calls,
              SUM(a.inputTokens + a.outputTokens) AS totalTokens
         FROM schule_ai_usage a
         LEFT JOIN users u ON u.id = a.userId
        WHERE a.createdAt >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND a.cacheHit = 0
        GROUP BY a.userId
        ORDER BY totalTokens DESC
        LIMIT 10`,
      [days]
    )

    // Rough cost estimate (Haiku 4.5 pricing: $1/M in, $5/M out;
    //                     Sonnet 4 pricing:   $3/M in, $15/M out)
    const PRICE = {
      'claude-haiku-4-5':         { in: 1.0,  out: 5.0  },
      'claude-sonnet-4-20250514': { in: 3.0,  out: 15.0 },
    }
    let estimatedUsd = 0
    for (const row of perEndpoint) {
      const p = PRICE[row.model]
      if (!p) continue
      estimatedUsd += (Number(row.inputTokens) / 1_000_000) * p.in
      estimatedUsd += (Number(row.outputTokens) / 1_000_000) * p.out
    }

    res.json({
      days,
      perEndpoint,
      cacheSummary,
      topUsers,
      estimatedUsd: Number(estimatedUsd.toFixed(4)),
      dailyCapPerUser: AI_DAILY_CAP_PER_USER,
    })
  } catch (e) {
    console.error('[ai-usage] error:', e.message)
    res.status(500).json({ error: 'Error al obtener uso de IA.' })
  }
})

// ─── ADMIN MIDDLEWARE ─────────────────────────────────
function adminMiddleware(req, res, next) {
  if (req.user?.role !== 'superadmin' && req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Acceso denegado. Se requiere rol de administrador.' })
  }
  next()
}

// ─── ADMIN: DASHBOARD STATS ─────────────────────────
app.get('/api/admin/stats', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const [totalUsers] = await pool.query("SELECT COUNT(*) as n FROM users WHERE role IN ('student','schule_student')")
    const [activeUsers] = await pool.query("SELECT COUNT(*) as n FROM users WHERE role IN ('student','schule_student') AND status = 'active'")
    const [inactiveUsers] = await pool.query("SELECT COUNT(*) as n FROM users WHERE role IN ('student','schule_student') AND status = 'inactive'")

    // Users by level
    const [byLevel] = await pool.query(
      "SELECT UPPER(COALESCE(s.level, 'a1')) as level, COUNT(*) as count FROM users u LEFT JOIN students s ON u.studentId = s.id WHERE u.role IN ('student','schule_student') AND u.status = 'active' GROUP BY level"
    )

    // Exercise activity last 30 days
    const [activityByDay] = await pool.query(
      "SELECT DATE(completedAt) as date, COUNT(*) as exercises, COUNT(DISTINCT userId) as users FROM schule_exercise_results WHERE completedAt >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY DATE(completedAt) ORDER BY date"
    )

    // Top exercisers
    const [topStudents] = await pool.query(
      `SELECT u.fullName as name, u.email, UPPER(s.level) as level, p.xp, p.streak, p.skillGrammar, p.skillReading, p.skillListening, p.skillWriting,
        (SELECT COUNT(*) FROM schule_exercise_results r WHERE r.userId = u.id) as exerciseCount
      FROM schule_progress p
      JOIN users u ON u.id = p.userId
      LEFT JOIN students s ON u.studentId = s.id
      WHERE u.role IN ('student','schule_student')
      ORDER BY p.xp DESC LIMIT 10`
    )

    // Exercise type distribution
    const [byType] = await pool.query(
      "SELECT exerciseType as type, COUNT(*) as count FROM schule_exercise_results GROUP BY exerciseType"
    )

    // Average scores by type
    const [avgScores] = await pool.query(
      "SELECT exerciseType as type, ROUND(AVG(score)) as avg_score FROM schule_exercise_results GROUP BY exerciseType"
    )

    // New registrations last 30 days
    const [registrationsByDay] = await pool.query(
      "SELECT DATE(createdAt) as date, COUNT(*) as count FROM users WHERE role IN ('student','schule_student') AND createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY DATE(createdAt) ORDER BY date"
    )

    // Total XP across platform
    const [totalXP] = await pool.query("SELECT COALESCE(SUM(xp), 0) as total FROM schule_progress")

    // Total exercises completed
    const [totalExercises] = await pool.query("SELECT COUNT(*) as n FROM schule_exercise_results")

    res.json({
      totalUsers: totalUsers[0].n,
      activeUsers: activeUsers[0].n,
      inactiveUsers: inactiveUsers[0].n,
      totalXP: totalXP[0].total,
      totalExercises: totalExercises[0].n,
      byLevel,
      activityByDay,
      topStudents,
      byType,
      avgScores,
      registrationsByDay,
    })
  } catch (err) {
    console.error('Admin stats error:', err)
    res.status(500).json({ error: 'Error al obtener estadísticas.' })
  }
})

// ─── ADMIN: LIST USERS ──────────────────────────────
app.get('/api/admin/users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    // Auto-create schule_progress for any users missing it (e.g. registered on the other app)
    await pool.query(
      'INSERT IGNORE INTO schule_progress (userId) SELECT u.id FROM users u LEFT JOIN schule_progress p ON p.userId = u.id WHERE p.userId IS NULL'
    )

    const { search, level, status, page = 1, limit = 50 } = req.query
    const offset = (parseInt(page) - 1) * parseInt(limit)

    let where = "WHERE u.role IN ('student','schule_student')"
    const params = []

    if (search) {
      where += " AND (u.fullName LIKE ? OR u.email LIKE ?)"
      params.push(`%${search}%`, `%${search}%`)
    }
    if (level && level !== 'Todos') {
      where += " AND UPPER(COALESCE(s.level, 'a1')) = ?"
      params.push(level.toUpperCase())
    }
    if (status && status !== 'Todos') {
      where += " AND u.status = ?"
      params.push(status)
    }

    const [countResult] = await pool.query(
      `SELECT COUNT(*) as total FROM users u LEFT JOIN students s ON u.studentId = s.id ${where}`,
      params
    )

    const [users] = await pool.query(
      `SELECT u.id, u.fullName, u.email, u.role, u.status, u.createdAt, u.studentId,
        UPPER(COALESCE(s.level, 'A1')) as level, s.classType,
        COALESCE(p.xp, 0) as xp, COALESCE(p.streak, 0) as streak,
        COALESCE(p.skillGrammar, 0) as skillGrammar, COALESCE(p.skillReading, 0) as skillReading,
        COALESCE(p.skillListening, 0) as skillListening, COALESCE(p.skillWriting, 0) as skillWriting,
        p.lastActivityDate,
        (SELECT COUNT(*) FROM schule_exercise_results r WHERE r.userId = u.id) as exerciseCount,
        IF(u.role = 'schule_student', 'schule', 'academy') as origin
      FROM users u
      LEFT JOIN students s ON u.studentId = s.id
      LEFT JOIN schule_progress p ON p.userId = u.id
      ${where}
      ORDER BY u.createdAt DESC
      LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), offset]
    )

    res.json({ users, total: countResult[0].total, page: parseInt(page), limit: parseInt(limit) })
  } catch (err) {
    console.error('Admin list users error:', err)
    res.status(500).json({ error: 'Error al listar usuarios.' })
  }
})

// ─── ADMIN: GET USER DETAIL ─────────────────────────
app.get('/api/admin/users/:userId', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params

    const [users] = await pool.query(
      `SELECT u.id, u.fullName, u.email, u.role, u.status, u.createdAt, u.studentId,
        UPPER(COALESCE(s.level, 'A1')) as level, s.classType,
        IF(u.role = 'schule_student', 'schule', 'academy') as origin
      FROM users u
      LEFT JOIN students s ON u.studentId = s.id
      WHERE u.id = ? LIMIT 1`,
      [userId]
    )
    if (users.length === 0) return res.status(404).json({ error: 'Usuario no encontrado.' })

    const [progress] = await pool.query('SELECT * FROM schule_progress WHERE userId = ?', [userId])

    const [results] = await pool.query(
      'SELECT exerciseId, exerciseType, score, perfect, xpEarned, timeSpent, completedAt FROM schule_exercise_results WHERE userId = ? ORDER BY completedAt DESC LIMIT 200',
      [userId]
    )

    const [achievements] = await pool.query(
      'SELECT achievementId, earnedAt FROM schule_achievements WHERE userId = ?',
      [userId]
    )

    // Activity by day (last 60 days)
    const [activityByDay] = await pool.query(
      'SELECT DATE(completedAt) as date, COUNT(*) as count, ROUND(AVG(score)) as avgScore FROM schule_exercise_results WHERE userId = ? AND completedAt >= DATE_SUB(NOW(), INTERVAL 60 DAY) GROUP BY DATE(completedAt) ORDER BY date',
      [userId]
    )

    // Score distribution by type
    const [scoreByType] = await pool.query(
      'SELECT exerciseType as type, ROUND(AVG(score)) as avgScore, COUNT(*) as count FROM schule_exercise_results WHERE userId = ? GROUP BY exerciseType',
      [userId]
    )

    const user = users[0]
    const prog = progress[0] || {}

    res.json({
      user: {
        ...user,
        xp: prog.xp || 0,
        streak: prog.streak || 0,
        perfectStreak: prog.perfectStreak || 0,
        lastActivityDate: prog.lastActivityDate,
        skillScores: {
          grammar: prog.skillGrammar || 0,
          reading: prog.skillReading || 0,
          listening: prog.skillListening || 0,
          writing: prog.skillWriting || 0,
          speaking: prog.skillSpeaking || 0,
        },
      },
      exerciseResults: results,
      achievements: achievements.map(a => a.achievementId),
      activityByDay,
      scoreByType,
    })
  } catch (err) {
    console.error('Admin user detail error:', err)
    res.status(500).json({ error: 'Error al obtener usuario.' })
  }
})

// ─── ADMIN: UPDATE USER ─────────────────────────────
app.patch('/api/admin/users/:userId', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params
    const { fullName, email, status, level, password } = req.body

    if (fullName) await pool.query('UPDATE users SET fullName = ?, updatedAt = NOW() WHERE id = ?', [fullName, userId])
    if (email) await pool.query('UPDATE users SET email = ?, updatedAt = NOW() WHERE id = ?', [email.trim().toLowerCase(), userId])
    if (status && ['active', 'inactive'].includes(status)) await pool.query('UPDATE users SET status = ?, updatedAt = NOW() WHERE id = ?', [status, userId])
    if (password) {
      const hash = await bcrypt.hash(password, 10)
      await pool.query('UPDATE users SET password = ?, updatedAt = NOW() WHERE id = ?', [hash, userId])
    }
    if (level && ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'].includes(level.toLowerCase())) {
      const [stu] = await pool.query('SELECT id FROM students WHERE userId = ?', [userId])
      if (stu.length > 0) {
        await pool.query('UPDATE students SET level = ? WHERE userId = ?', [level.toLowerCase(), userId])
      } else {
        // schule_student without a students record — create one so level is persisted
        const { randomUUID } = await import('crypto')
        const newStudentId = randomUUID()
        await pool.query('SET FOREIGN_KEY_CHECKS=0')
        await pool.query('INSERT INTO students (id, level, userId, classType) VALUES (?, ?, ?, ?)',
          [newStudentId, level.toLowerCase(), userId, null])
        await pool.query('UPDATE users SET studentId = ? WHERE id = ?', [newStudentId, userId])
        await pool.query('SET FOREIGN_KEY_CHECKS=1')
      }
    }

    res.json({ ok: true })
  } catch (err) {
    console.error('Admin update user error:', err)
    res.status(500).json({ error: 'Error al actualizar usuario.' })
  }
})

// ─── ADMIN: REVIEWS ────────────────────────────────
app.get('/api/admin/reviews', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.id, r.userId, r.rating, r.comment, r.published, r.createdAt,
        u.fullName as userName, u.email as userEmail
       FROM schule_reviews r
       JOIN users u ON u.id = r.userId
       ORDER BY r.createdAt DESC`
    )
    // Aggregate stats
    const total = rows.length
    const avgRating = total > 0 ? rows.reduce((s, r) => s + r.rating, 0) / total : 0
    const distribution = [1,2,3,4,5].reduce((acc, n) => {
      acc[n] = rows.filter(r => r.rating === n).length
      return acc
    }, {})
    res.json({ reviews: rows, total, avgRating: parseFloat(avgRating.toFixed(2)), distribution })
  } catch (err) {
    console.error('Admin reviews error:', err)
    res.status(500).json({ error: 'Error al obtener reseñas.' })
  }
})

app.patch('/api/admin/reviews/:id', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { id } = req.params
    const { published } = req.body
    if (published === undefined) return res.status(400).json({ error: 'published requerido.' })
    await pool.query('UPDATE schule_reviews SET published = ? WHERE id = ?', [published ? 1 : 0, id])
    res.json({ ok: true })
  } catch (err) {
    console.error('Admin patch review error:', err)
    res.status(500).json({ error: 'Error al actualizar reseña.' })
  }
})

// ─── ADMIN: DELETE USER ─────────────────────────────
app.delete('/api/admin/users/:userId', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params
    // Don't allow deleting superadmin
    const [u] = await pool.query('SELECT role FROM users WHERE id = ?', [userId])
    if (u.length > 0 && u[0].role === 'superadmin') {
      return res.status(403).json({ error: 'No se puede eliminar al superadmin.' })
    }
    // Delete cascade: progress, results, achievements are FK cascaded
    await pool.query('DELETE FROM schule_achievements WHERE userId = ?', [userId])
    await pool.query('DELETE FROM schule_exercise_results WHERE userId = ?', [userId])
    await pool.query('DELETE FROM schule_progress WHERE userId = ?', [userId])
    await pool.query('DELETE FROM students WHERE userId = ?', [userId])
    await pool.query('DELETE FROM users WHERE id = ?', [userId])
    res.json({ ok: true })
  } catch (err) {
    console.error('Admin delete user error:', err)
    res.status(500).json({ error: 'Error al eliminar usuario.' })
  }
})

// ─── ADMIN: CREATE USER ─────────────────────────────
// Users created from the SCHULE admin panel get role 'schule_student' (no students record).
app.post('/api/admin/users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { fullName, email, password, level, status } = req.body
    if (!fullName || !email || !password) {
      return res.status(400).json({ error: 'Nombre, email y contraseña son obligatorios.' })
    }
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email.trim().toLowerCase()])
    if (existing.length > 0) return res.status(409).json({ error: 'Este correo ya está registrado.' })

    const { randomUUID } = await import('crypto')
    const userId = randomUUID()
    const hash = await bcrypt.hash(password, 10)
    const now = new Date()

    await pool.query('SET FOREIGN_KEY_CHECKS=0')
    await pool.query('INSERT INTO users (id, fullName, email, password, role, status, studentId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, fullName.trim(), email.trim().toLowerCase(), hash, 'schule_student', status || 'active', null, now, now])
    await pool.query('SET FOREIGN_KEY_CHECKS=1')
    await pool.query('INSERT INTO schule_progress (userId) VALUES (?)', [userId])

    // Create subscription (trial) — compute trialEndsAt server-side
    await pool.query(
      `INSERT INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, ssoUser)
       VALUES (?, DATE_ADD(NOW(), INTERVAL 5 DAY), 'trialing', 0)`,
      [userId]
    )

    // If admin set a level other than A1, create a students record to persist it
    if (level && level.toLowerCase() !== 'a1') {
      const studentId = randomUUID()
      await pool.query('SET FOREIGN_KEY_CHECKS=0')
      await pool.query('INSERT INTO students (id, level, userId, classType) VALUES (?, ?, ?, ?)',
        [studentId, level.toLowerCase(), userId, null])
      await pool.query('UPDATE users SET studentId = ? WHERE id = ?', [studentId, userId])
      await pool.query('SET FOREIGN_KEY_CHECKS=1')
    }

    res.status(201).json({ ok: true, userId })
  } catch (err) {
    console.error('Admin create user error:', err)
    res.status(500).json({ error: 'Error al crear usuario.' })
  }
})

// ─── ADMIN: SCHULE USER MIGRATION ─────────────────────
// GET  → diagnostic: shows all tables, group junction, and users to migrate
// POST → executes the migration
app.get('/api/admin/migrate-schule-users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    // 1. List ALL tables in the database
    const [allTables] = await pool.query('SHOW TABLES')
    const tableNames = allTables.map(r => Object.values(r)[0])

    // 2. Find group junction tables (anything with 'group' or 'Group')
    const groupTables = tableNames.filter(t => /group/i.test(t))

    // 3. Try to find the student-group junction
    let junctionInfo = null
    for (const t of groupTables) {
      try {
        const [cols] = await pool.query(`SHOW COLUMNS FROM \`${t}\``)
        const [count] = await pool.query(`SELECT COUNT(*) as n FROM \`${t}\``)
        junctionInfo = { table: t, columns: cols.map(c => c.Field), rows: count[0].n }
        break
      } catch { /* skip */ }
    }

    // 4. Find users with role='student' who are NOT ssoUser=1
    const [candidates] = await pool.query(
      `SELECT u.id, u.fullName, u.email, u.studentId,
        (SELECT sub.ssoUser FROM schule_subscriptions sub WHERE sub.userId = u.id LIMIT 1) as ssoUser,
        (SELECT COUNT(*) FROM schule_progress p WHERE p.userId = u.id) as hasProgress,
        (SELECT COUNT(*) FROM schule_subscriptions sub WHERE sub.userId = u.id) as hasSub
       FROM users u
       WHERE u.role = 'student'
         AND u.id NOT IN (SELECT userId FROM schule_subscriptions WHERE ssoUser = 1)
       ORDER BY u.fullName`
    )

    // 5. Check which of these have group membership
    let withGroups = []
    let withoutGroups = [...candidates]
    if (junctionInfo) {
      // Try to match students in the junction table
      for (const c of candidates) {
        if (c.studentId) {
          try {
            const col = junctionInfo.columns.find(col => /B|student/i.test(col)) || junctionInfo.columns[1]
            const [match] = await pool.query(`SELECT 1 FROM \`${junctionInfo.table}\` WHERE \`${col}\` = ? LIMIT 1`, [c.studentId])
            if (match.length > 0) {
              withGroups.push(c)
            }
          } catch { /* ignore */ }
        }
      }
      withoutGroups = candidates.filter(c => !withGroups.find(g => g.id === c.id))
    }

    res.json({
      allTables: tableNames,
      groupTables,
      junctionInfo,
      summary: {
        totalCandidates: candidates.length,
        withGroups: withGroups.length,
        withoutGroups: withoutGroups.length,
      },
      willMigrate: withoutGroups.map(u => ({ id: u.id, name: u.fullName, email: u.email, studentId: u.studentId })),
      willKeep: withGroups.map(u => ({ id: u.id, name: u.fullName, email: u.email })),
    })
  } catch (err) {
    console.error('Migration diagnostic error:', err)
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/admin/migrate-schule-users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    // Find ALL users with role='student' who are NOT ssoUser=1
    const [candidates] = await pool.query(
      `SELECT u.id, u.studentId
       FROM users u
       WHERE u.role = 'student'
         AND u.id NOT IN (SELECT userId FROM schule_subscriptions WHERE ssoUser = 1)`
    )

    if (candidates.length === 0) {
      return res.json({ ok: true, migrated: 0, message: 'No users to migrate.' })
    }

    // Try to detect group junction table to protect academy students
    const [allTables] = await pool.query('SHOW TABLES')
    const tableNames = allTables.map(r => Object.values(r)[0])
    const groupTables = tableNames.filter(t => /group/i.test(t))

    // Find students who ARE in groups (these are academy students, protect them)
    const protectedStudentIds = new Set()
    for (const t of groupTables) {
      try {
        const [cols] = await pool.query(`SHOW COLUMNS FROM \`${t}\``)
        const studentCol = cols.find(c => /B|student/i.test(c.Field))
        if (studentCol) {
          const [rows] = await pool.query(`SELECT DISTINCT \`${studentCol.Field}\` as sid FROM \`${t}\``)
          rows.forEach(r => protectedStudentIds.add(r.sid))
        }
      } catch { /* skip */ }
    }

    // Filter: only migrate users whose studentId is NOT in any group
    const toMigrate = candidates.filter(u => !u.studentId || !protectedStudentIds.has(u.studentId))
    const protected_ = candidates.filter(u => u.studentId && protectedStudentIds.has(u.studentId))

    if (toMigrate.length === 0) {
      return res.json({ ok: true, migrated: 0, protected: protected_.length, message: 'All candidates are in groups (academy students).' })
    }

    // Execute migration
    const conn = await pool.getConnection()
    await conn.beginTransaction()
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS=0')
      for (const u of toMigrate) {
        await conn.query("UPDATE users SET role = 'schule_student', studentId = NULL WHERE id = ?", [u.id])
        if (u.studentId) {
          await conn.query('DELETE FROM students WHERE id = ?', [u.studentId])
        }
      }
      await conn.query('SET FOREIGN_KEY_CHECKS=1')
      await conn.commit()
      conn.release()
    } catch (txErr) {
      await conn.rollback()
      conn.release()
      throw txErr
    }

    // Auto-create schule_subscriptions for migrated users that don't have one
    for (const u of toMigrate) {
      try {
        await pool.query(
          `INSERT IGNORE INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, ssoUser) VALUES (?, DATE_ADD(NOW(), INTERVAL 5 DAY), 'trialing', 0)`,
          [u.id]
        )
      } catch { /* ignore */ }
    }

    res.json({
      ok: true,
      migrated: toMigrate.length,
      protected: protected_.length,
      migratedUsers: toMigrate.map(u => u.id),
    })
  } catch (err) {
    console.error('Migration execute error:', err)
    res.status(500).json({ error: err.message })
  }
})

// ─── HEALTH CHECK ─────────────────────────────────────
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ status: 'ok', db: 'connected' })
  } catch {
    res.status(500).json({ status: 'error', db: 'disconnected' })
  }
})

// Diagnostic endpoint: verifies which tables exist and which are missing.
// Useful for debugging "Error interno del servidor" on login etc.
app.get('/api/health/full', async (req, res) => {
  const requiredTables = [
    'users',
    'students',
    'schule_subscriptions',
    'schule_progress',
    'schule_exercise_results',
    'schule_achievements',
    'schule_reviews',
  ]
  const tableStatus = {}
  let dbOk = true
  try {
    await pool.query('SELECT 1')
  } catch {
    dbOk = false
  }
  if (dbOk) {
    for (const t of requiredTables) {
      try {
        const [rows] = await pool.query(`SELECT COUNT(*) as n FROM \`${t}\``)
        tableStatus[t] = { exists: true, rowCount: rows[0].n }
      } catch (e) {
        tableStatus[t] = { exists: false, error: e.message }
      }
    }
  }
  // Try the problematic JOIN that login depends on
  let loginJoinOk = false
  let loginJoinErr = null
  try {
    await pool.query('SELECT u.id FROM users u LEFT JOIN students s ON u.studentId = s.id LIMIT 1')
    loginJoinOk = true
  } catch (e) {
    loginJoinErr = e.message
  }
  res.json({
    status: dbOk ? 'ok' : 'db-error',
    db: dbOk,
    tables: tableStatus,
    loginJoin: { ok: loginJoinOk, error: loginJoinErr },
    env: {
      hasJwtSecret: !!JWT_SECRET,
      hasDbHost: !!process.env.DB_HOST,
      hasStripeKey: !!process.env.STRIPE_SECRET_KEY,
      nodeEnv: process.env.NODE_ENV || 'unset',
    },
  })
})

// ─── LEVEL TEST ──────────────────────────────────────────────────────
// Public endpoints — no auth required so the test acts as a marketing
// funnel for new users. Rate-limited to prevent abuse.

const levelTestAttempts = new Map()
function levelTestRateLimit(req, res, next) {
  const ip = req.ip
  const now = Date.now()
  const window = 60 * 60 * 1000 // 1h
  const max = 30 // up to 30 submissions per hour per IP
  const attempts = levelTestAttempts.get(ip) || []
  const recent = attempts.filter(t => now - t < window)
  if (recent.length >= max) {
    return res.status(429).json({ error: 'Demasiados intentos. Espera un poco.' })
  }
  recent.push(now)
  levelTestAttempts.set(ip, recent)
  next()
}

// Question bank: imported statically from server/level-test-bank.js so it
// ships with the backend container regardless of whether src/ is bundled.
function loadLevelTestBank() {
  return { questions: LEVEL_TEST_QUESTIONS, computeLevel: computeLevelTestLevel }
}

// Public: returns the bank stripped of correct answers (only the prompt + options).
app.get('/api/level-test/questions', async (req, res) => {
  const bank = await loadLevelTestBank()
  if (!bank) return res.status(500).json({ error: 'Banco no disponible.' })
  const safe = bank.questions.map(q => ({
    id: q.id,
    level: q.level,
    type: q.type,
    prompt: q.prompt,
    options: q.options,                    // for MC
    audioPrompt: q.audioPrompt || null,    // listening — text gets TTS'd client-side or via /api/level-test/audio
    passage: q.passage || null,            // reading
    minWords: q.minWords || null,          // writing
    maxWords: q.maxWords || null,
    minSeconds: q.minSeconds || null,      // speaking
    maxSeconds: q.maxSeconds || null,
  }))
  res.json({ questions: safe, total: safe.length })
})

// Return the raw audio prompt text for a listening question so the
// frontend can synthesise it with the browser's SpeechSynthesis API.
// (Formerly this hit OpenAI tts-1; we now do TTS in the browser for free.)
app.get('/api/level-test/audio/:questionId', async (req, res) => {
  const { questionId } = req.params
  const bank = await loadLevelTestBank()
  if (!bank) return res.status(500).json({ error: 'Banco no disponible.' })
  const q = bank.questions.find(x => x.id === questionId)
  if (!q || !q.audioPrompt) return res.status(404).json({ error: 'Sin audio.' })
  res.set('Cache-Control', 'public, max-age=31536000, immutable')
  res.json({ text: q.audioPrompt, lang: 'de-DE' })
})

// Public: submit answers, evaluate AI portions if needed, save, return level.
app.post('/api/level-test/submit', levelTestRateLimit, async (req, res) => {
  try {
    const { answers = {}, openResponses = {}, email = null, name = null, consent = false, durationSeconds = 0, source = 'app' } = req.body
    const bank = await loadLevelTestBank()
    if (!bank) return res.status(500).json({ error: 'Banco no disponible.' })

    // Resolve userId from JWT if present (optional auth)
    let userId = null
    try {
      const auth = req.headers.authorization
      if (auth && auth.startsWith('Bearer ')) {
        const decoded = jwt.verify(auth.slice(7), JWT_SECRET)
        userId = decoded.id || null
      }
    } catch { /* anonymous */ }

    // Sin cuenta, el resultado se entrega a cambio del email. Se comprueba
    // antes de gastar corrección con IA.
    if (!userId && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim())) {
      return res.status(400).json({ error: 'Necesitamos tu email para enviarte el resultado.', code: 'email_required' })
    }

    // Score writing/speaking with AI in parallel
    const aiScores = {}
    const aiPromises = []
    for (const q of bank.questions) {
      if (q.type !== 'writing' && q.type !== 'speaking') continue
      const response = openResponses[q.id]
      if (!response) continue
      aiPromises.push(scoreOpenResponse(q, response).then(score => { aiScores[q.id] = score }))
    }
    await Promise.allSettled(aiPromises)

    const { level, breakdown } = bank.computeLevel({ answers, aiScores })

    // Save the test
    await pool.query(
      `INSERT INTO schule_level_tests
         (userId, email, answers, aiScores, scoreByLevel, resultLevel, durationSeconds, source, ip, userAgent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        email ? String(email).trim().toLowerCase().slice(0, 255) : null,
        JSON.stringify(answers),
        JSON.stringify(aiScores),
        JSON.stringify(breakdown),
        level,
        parseInt(durationSeconds) || 0,
        String(source).slice(0, 32),
        req.ip,
        String(req.headers['user-agent'] || '').slice(0, 512),
      ]
    )

    // If logged in: also bump the user's level if our test result is higher than current
    if (userId) {
      try {
        const [u] = await pool.query('SELECT studentId FROM users WHERE id = ?', [userId])
        const sId = u[0]?.studentId
        if (sId) {
          await pool.query(
            'UPDATE students SET level = ? WHERE id = ? AND (level IS NULL OR level = "a1" OR ? IN ("b1","b2","c1"))',
            [level.toLowerCase(), sId, level.toLowerCase()]
          )
        } else {
          // Create a students record so the level sticks
          const newSid = crypto.randomUUID()
          await pool.query('SET FOREIGN_KEY_CHECKS=0')
          await pool.query(
            'INSERT INTO students (id, level, userId, classType) VALUES (?, ?, ?, ?)',
            [newSid, level.toLowerCase(), userId, null]
          )
          await pool.query('UPDATE users SET studentId = ? WHERE id = ?', [newSid, userId])
          await pool.query('SET FOREIGN_KEY_CHECKS=1')
        }
      } catch (e) {
        console.warn('[level-test] could not update user level:', e.message)
      }
    }

    if (!userId) {
      leads.captureLevelTestLead({ email, name, level, consent: consent === true })
        .catch(err => console.error('[level-test] lead capture failed:', err.message))
    }

    res.json({
      level,
      breakdown,
      aiScores,
      durationSeconds,
      saved: true,
    })
  } catch (err) {
    console.error('[level-test/submit] error:', err)
    res.status(500).json({ error: 'No se pudo procesar el test.' })
  }
})

// AI scoring helper for writing/speaking responses in the level test.
// Returns 0..1 (0 = nothing, 1 = perfect for that level). Uses Haiku 4.5
// with 16 output tokens — costs a fraction of a cent per response.
async function scoreOpenResponse(question, response) {
  if (!ANTHROPIC_API_KEY) return 0.5

  const systemPrompt = `Du bewertest eine ${question.type === 'writing' ? 'schriftliche' : 'mündliche'} Antwort eines Deutschschülers auf Niveau ${question.level}. Vergib einen Wert zwischen 0 und 1 (Dezimal). Antworte AUSSCHLIESSLICH mit einer Zahl, ohne Text, ohne Erklärung.

Bewertungskriterien:
- 1.0 = perfekt für ${question.level}
- 0.7 = solide, erreicht das Niveau
- 0.5 = grenzwertig
- 0.3 = unter dem Niveau
- 0.0 = leer oder völlig falsch`

  const userPrompt = `Aufgabe: ${question.prompt}\n\nAntwort des Schülers:\n"""\n${String(response).slice(0, 1500)}\n"""\n\nWert (nur Zahl):`

  try {
    const text = await callAnthropicRaw(DEFAULT_ANTHROPIC_MODEL, systemPrompt, [{ role: 'user', content: userPrompt }], 16)
    const score = parseFloat(String(text || '').match(/[0-9]\.?[0-9]*/)?.[0] || '0.5')
    return Math.min(1, Math.max(0, score))
  } catch (err) {
    console.error('[level-test] AI score failed:', err.message)
    return 0.5
  }
}

// ─── AUTO-CREATE FINANCIAL TRACKING TABLES ──────────
;(async () => {
  try {
    // Ads agent logs
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_ads_agent_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        status ENUM('success','error') DEFAULT 'success',
        summary TEXT,
        changes JSON,
        recommendations JSON,
        metrics JSON,
        INDEX idx_timestamp (timestamp)
      )
    `)
    // Monthly financial snapshots for tracking
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_financial_snapshots (
        id INT AUTO_INCREMENT PRIMARY KEY,
        month VARCHAR(7) NOT NULL,
        revenue DECIMAL(10,2) DEFAULT 0,
        adSpend DECIMAL(10,2) DEFAULT 0,
        activeSubscribers INT DEFAULT 0,
        newSubscribers INT DEFAULT 0,
        canceled INT DEFAULT 0,
        trialUsers INT DEFAULT 0,
        conversions INT DEFAULT 0,
        impressions INT DEFAULT 0,
        clicks INT DEFAULT 0,
        cpa DECIMAL(10,2) DEFAULT 0,
        ctr DECIMAL(5,3) DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE INDEX idx_month (month)
      )
    `)
    // Uploaded Google Ads CSV reports
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_ads_reports (
        id INT AUTO_INCREMENT PRIMARY KEY,
        uploadedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        reportDate VARCHAR(10),
        campaignName VARCHAR(255),
        adGroupName VARCHAR(255),
        keyword VARCHAR(255),
        matchType VARCHAR(50),
        impressions INT DEFAULT 0,
        clicks INT DEFAULT 0,
        costMicros BIGINT DEFAULT 0,
        conversions DECIMAL(10,2) DEFAULT 0,
        conversionValue DECIMAL(10,2) DEFAULT 0,
        ctr DECIMAL(8,4) DEFAULT 0,
        avgCpc DECIMAL(10,2) DEFAULT 0,
        rawRow JSON,
        INDEX idx_date (reportDate),
        INDEX idx_campaign (campaignName)
      )
    `)
    console.log('Financial tracking tables ready')
  } catch (err) {
    console.error('Financial tables error:', err.message)
  }
})()

// ─── CSV PARSER HELPER ──────────────────────────────
// Regex matching any header keyword in EN/DE/ES for auto-detecting the header row
const HEADER_KEYWORDS_RE = /campaign|kampagne|campa[ñn]a|date|day|tag|datum|fecha|d[ií]a|impressions|impressionen|impresiones|clicks|klicks|clics|cost|kosten|coste|conversions|konversionen|conversiones|keyword|suchbegriff|palabra.?clave|t[ée]rmino|search.?term/i

function splitCsvLine(line, sep) {
  const values = []
  let current = '', inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; continue } // escaped quote
      inQuotes = !inQuotes
      continue
    }
    if (ch === sep && !inQuotes) { values.push(current.trim()); current = ''; continue }
    current += ch
  }
  values.push(current.trim())
  return values
}

function detectSeparator(line) {
  // Count occurrences outside quotes and pick the most frequent
  const counts = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (const ch of line) {
    if (ch === '"') { inQuotes = !inQuotes; continue }
    if (!inQuotes && counts[ch] !== undefined) counts[ch]++
  }
  // Prefer tab > semicolon > comma if tie, because Google Ads exports often use tabs
  if (counts['\t'] >= 2) return '\t'
  if (counts[';'] > counts[',']) return ';'
  return ','
}

function parseGoogleAdsCsv(csvText) {
  if (!csvText) return []
  // Strip BOM
  if (csvText.charCodeAt(0) === 0xFEFF) csvText = csvText.slice(1)
  // Handle UTF-16 (some Google Ads exports) — detect NUL bytes
  if (csvText.indexOf('\u0000') !== -1) {
    csvText = csvText.replace(/\u0000/g, '')
  }

  const lines = csvText.split(/\r?\n/).map(l => l).filter(l => l.length > 0)
  if (lines.length < 2) return []

  // Find the header row by scanning for a line that has >=3 separators AND
  // contains at least one recognizable column keyword.
  let headerIdx = -1
  let sep = ','
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const line = lines[i]
    if (!line.trim()) continue
    const s = detectSeparator(line)
    const parts = splitCsvLine(line, s)
    if (parts.length < 3) continue
    const joined = parts.join('|')
    if (HEADER_KEYWORDS_RE.test(joined)) {
      headerIdx = i
      sep = s
      break
    }
  }

  // Fallback: if no keyword match, use the first line with >=3 separators
  if (headerIdx === -1) {
    for (let i = 0; i < Math.min(lines.length, 30); i++) {
      const s = detectSeparator(lines[i])
      const parts = splitCsvLine(lines[i], s)
      if (parts.length >= 3) { headerIdx = i; sep = s; break }
    }
  }
  if (headerIdx === -1) return []

  const headers = splitCsvLine(lines[headerIdx], sep).map(h => h.replace(/^"|"$/g, '').trim())
  const rows = []
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) continue
    // Skip summary / total rows (EN/DE/ES)
    if (/^(total|gesamt|summe|suma|totales?)\b/i.test(trimmed)) continue

    const values = splitCsvLine(line, sep)
    // Skip lines with too few values (likely blank or footer)
    if (values.length < Math.max(2, Math.floor(headers.length / 2))) continue
    const obj = {}
    headers.forEach((h, idx) => { obj[h] = values[idx] || '' })
    rows.push(obj)
  }
  return rows
}

// Normalize various date formats to YYYY-MM-DD
function normalizeDate(raw) {
  if (!raw) return ''
  const s = String(raw).trim().replace(/^"|"$/g, '')
  if (!s) return ''
  // Already ISO: 2024-12-01
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  // European: 01/12/2024, 01.12.2024, 01-12-2024
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  // US: 12/01/2024 — ambiguous; assume DD/MM if first > 12, otherwise MM/DD
  // "Dec 1, 2024" or "Dez 1, 2024"
  m = s.match(/^(\w{3,})\s+(\d{1,2}),?\s+(\d{4})/)
  if (m) {
    const months = { jan:1, feb:2, mar:3, apr:4, may:5, mai:5, jun:6, jul:7, aug:8, sep:9, sept:9, oct:10, okt:10, nov:11, dec:12, dez:12 }
    const mo = months[m[1].slice(0,3).toLowerCase()]
    if (mo) return `${m[3]}-${String(mo).padStart(2,'0')}-${m[2].padStart(2,'0')}`
  }
  // Fallback: let Date parse it
  try {
    const d = new Date(s)
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10)
  } catch {}
  return s // return original if nothing matched
}

function normalizeAdsRow(row) {
  // Map common Google Ads CSV column names (EN/DE/ES) to our schema.
  // Comparison is case-insensitive, alphanumeric-only (strips spaces/punct/accents).
  const norm = s => String(s || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/[^a-z0-9]/g, '')
  const find = (keys) => {
    for (const k of keys) {
      const target = norm(k)
      const match = Object.keys(row).find(h => norm(h) === target)
      if (match) return row[match]
    }
    // Partial match: column name contains target
    for (const k of keys) {
      const target = norm(k)
      const match = Object.keys(row).find(h => norm(h).includes(target))
      if (match) return row[match]
    }
    return ''
  }
  const cost = String(find(['Cost', 'Kosten', 'Coste', 'Costo', 'Gastos'])) || '0'
  const costNum = parseFloat(cost.replace(/[^0-9.,\-]/g, '').replace(',', '.')) || 0
  return {
    reportDate: normalizeDate(find(['Day', 'Date', 'Tag', 'Datum', 'Fecha', 'Dia'])),
    campaignName: find(['Campaign', 'Kampagne', 'Campana', 'Campaña']) || '',
    adGroupName: find(['AdGroup', 'Anzeigengruppe', 'GrupoDeAnuncios', 'Grupo de anuncios']) || '',
    keyword: find(['Keyword', 'SearchTerm', 'Suchbegriff', 'PalabraClave', 'Palabra clave', 'Termino de busqueda', 'Término de búsqueda', 'Termino']) || '',
    matchType: find(['MatchType', 'Keyword match type', 'Ubereinstimmungstyp', 'Übereinstimmungstyp', 'Tipo de concordancia']) || '',
    impressions: parseInt(String(find(['Impressions', 'Impr', 'Impressionen', 'Impresiones'])).replace(/[^0-9]/g, '')) || 0,
    clicks: parseInt(String(find(['Clicks', 'Klicks', 'Clics'])).replace(/[^0-9]/g, '')) || 0,
    costMicros: Math.round(costNum * 1_000_000),
    conversions: parseFloat(String(find(['Conversions', 'Conv', 'Konversionen', 'Conversiones'])).replace(/[^0-9.,]/g, '').replace(',', '.')) || 0,
    conversionValue: parseFloat(String(find(['ConversionValue', 'Conv.value', 'Konversionswert', 'Valor de conversion', 'Valor de conversión'])).replace(/[^0-9.,]/g, '').replace(',', '.')) || 0,
    ctr: parseFloat(String(find(['CTR', 'Porcentaje de clics'])).replace(/[^0-9.,]/g, '').replace(',', '.')) || 0,
    avgCpc: parseFloat(String(find(['AvgCPC', 'Avg.CPC', 'CPC', 'DurchschnCPC', 'CPC medio', 'CPC prom.', 'CPC promedio'])).replace(/[^0-9.,]/g, '').replace(',', '.')) || 0,
  }
}

// ─── AI PROXY ────────────────────────────────────────
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
// OPENAI_API_KEY was removed — all AI text now runs through Anthropic
// (Haiku 4.5) and all audio (STT + TTS) is done in the browser via the
// Web Speech API.

function getSystemPrompt(userName, userLevel) {
  return `Du bist ein Deutschlehrer für spanischsprachige Studenten. Der Student heißt ${userName} und hat das Niveau ${userLevel}.

WICHTIGE SPRACHREGELN:
- Schreibe 95% auf Deutsch (Feedback, Kommentare, Erklärungen, Ermutigung)
- Nur 5% auf Spanisch: kurze Übersetzungen von schwierigen Grammatikbegriffen in Klammern
- Sei ermutigend, klar und pädagogisch präzise
- Sprich den Studenten immer mit seinem Namen an: ${userName}
- Passe die Sprache dem Niveau ${userLevel} an — einfaches Deutsch für A1/A2, komplexeres für B1/B2/C1`
}

// Default model for routine grading/explanations. Haiku 4.5 is ~3× cheaper
// than Sonnet for these JSON-rubric tasks and matches the quality we need.
// Override via the `model` arg if a specific endpoint genuinely needs Sonnet.
const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-4-5'

async function callAnthropicRaw(model, system, messages, maxTokens = 1024, recordCtx = null) {
  if (!ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY not configured')

  const maxRetries = 3
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
    })

    if (response.ok) {
      const data = await response.json()
      if (recordCtx?.userId && recordCtx?.endpoint) {
        // Fire-and-forget — token tracking shouldn't block the response
        recordAIUsage({
          userId: recordCtx.userId,
          endpoint: recordCtx.endpoint,
          model,
          inputTokens: data.usage?.input_tokens || 0,
          outputTokens: data.usage?.output_tokens || 0,
          cacheKey: recordCtx.cacheKey || null,
          cacheHit: 0,
        }).catch(() => {})
      }
      return data.content[0].text
    }

    // Retry on 529 (overloaded) or 500
    if ((response.status === 529 || response.status === 500) && attempt < maxRetries - 1) {
      const wait = (attempt + 1) * 2000
      console.log(`Anthropic ${response.status}, retrying in ${wait}ms (attempt ${attempt + 1}/${maxRetries})`)
      await new Promise(r => setTimeout(r, wait))
      continue
    }

    const err = await response.text()
    throw new Error(`Anthropic API error ${response.status}: ${err}`)
  }
}

async function callAnthropic(messages, userName, userLevel, maxTokens = 1024, recordCtx = null, model = DEFAULT_ANTHROPIC_MODEL) {
  return callAnthropicRaw(model, getSystemPrompt(userName, userLevel), messages, maxTokens, recordCtx)
}

// Evaluate writing exercise
app.post('/api/ai/evaluate-writing', authMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })

    const { prompt: taskPrompt, submission, userName, userLevel } = req.body
    if (!taskPrompt || !submission) return res.status(400).json({ error: 'Faltan datos.' })

    // Cache by user-level + task + submitted text. Identical re-submissions
    // hit the cache and don't spend an Anthropic credit.
    const cacheKey = evalCacheKey('evaluate-writing', [userLevel || 'A1', taskPrompt, submission])
    const cached = await getCachedEvaluation(cacheKey)
    if (cached) {
      recordAIUsage({ userId: req.user.id, endpoint: 'evaluate-writing', model: 'CACHE', cacheKey, cacheHit: 1 }).catch(() => {})
      return res.json(cached)
    }

    const message = `Bewerte diesen deutschen Schreibaufsatz von ${userName || 'Student'} (Niveau ${userLevel || 'A1'}).

Schreibaufgabe: ${taskPrompt}
Einreichung des Studenten: ${submission}

Gib detailliertes, konstruktives Feedback UND einen Musterantwort-Text, der dem Niveau entspricht und die Aufgabe gut löst (nicht perfekt — natürlich und erreichbar für dieses Niveau). Antworte NUR mit gültigem JSON:
{
  "score": 7,
  "grammar_errors": [{"error": "Fehlerhafte Stelle", "correction": "Korrektur", "explanation": "Erklärung"}],
  "vocabulary_suggestions": [{"word": "Wort", "better_alternative": "Bessere Alternative", "reason": "Grund"}],
  "structure_feedback": "Feedback zur Textstruktur",
  "positive_aspects": "Was gut gemacht wurde",
  "overall_comment": "Gesamtkommentar",
  "model_answer": "Ein natürlicher Beispieltext auf dem Niveau ${userLevel || 'A1'}, der die Aufgabe gut löst. Länge und Register passend zur Aufgabe. KEINE perfekte Prosa — das Niveau des Lerners."
}
Bewertung von 0-10. Kein Text außerhalb des JSONs.`

    // 2500 tokens: para textos de 100+ palabras el feedback estructurado
    // (grammar_errors + vocabulary_suggestions con explicacion en aleman)
    // ocupa facil 1200-1800 tokens. Con el limite anterior de 1000 el JSON
    // llegaba truncado y JSON.parse rompia → 500 sin feedback.
    const text = await callAnthropic(
      [{ role: 'user', content: message }],
      userName || 'Student',
      userLevel || 'A1',
      2500,
      { userId: req.user.id, endpoint: 'evaluate-writing', cacheKey }
    )
    const result = safeParseEvalJson(text)
    if (!result) {
      console.error('[evaluate-writing] JSON parse failed. Raw snippet:', text.slice(0, 500))
      return res.status(500).json({ error: 'Error al procesar respuesta de IA.' })
    }
    putCachedEvaluation(cacheKey, 'evaluate-writing', result).catch(() => {})
    res.json(result)
  } catch (err) {
    console.error('AI evaluate error:', err.message)
    res.status(500).json({ error: 'Error al evaluar escritura.' })
  }
})

// Parser tolerante para la respuesta JSON de Haiku: acepta JSON pelado,
// envuelto en ```json ... ``` y recupera el objeto incluso si vino con
// texto antes/despues. Si llega truncado (sin cerrar la ultima llave)
// intenta cerrar al vuelo para no perder el feedback parcial.
function safeParseEvalJson(text) {
  if (typeof text !== 'string') return null
  let candidate = text.trim()
  // Quitar markdown codeblock si viene
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
  if (fenced) candidate = fenced[1].trim()
  // Buscar primer { y ultimo }
  const first = candidate.indexOf('{')
  if (first < 0) return null
  const last = candidate.lastIndexOf('}')
  const body = last > first ? candidate.slice(first, last + 1) : candidate.slice(first)
  // Intento directo
  try { return JSON.parse(body) } catch { /* fallthrough */ }
  // Reparar: eliminar coma colgante antes de cierre y cerrar llaves si falta
  let repaired = body.replace(/,\s*([}\]])/g, '$1')
  const openCurly = (repaired.match(/\{/g) || []).length
  const closeCurly = (repaired.match(/\}/g) || []).length
  const openSq = (repaired.match(/\[/g) || []).length
  const closeSq = (repaired.match(/\]/g) || []).length
  repaired += ']'.repeat(Math.max(0, openSq - closeSq))
  repaired += '}'.repeat(Math.max(0, openCurly - closeCurly))
  try { return JSON.parse(repaired) } catch { return null }
}

// Explain a wrong answer in Reading / Listening so students learn from it.
// Cheap call (~$0.0005), and after the first request for a given
// (exerciseId, qIndex, userAnswer, correctAnswer) it's served from cache
// for free — typical wrong answers repeat across thousands of students.
app.post('/api/ai/explain-mistake', authMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })

    const {
      exerciseId, qIndex,
      level, question, userAnswer, correctAnswer,
      context, // optional reading text / audio transcript to ground the answer
    } = req.body || {}

    if (!question || !userAnswer || !correctAnswer) {
      return res.status(400).json({ error: 'Faltan datos.' })
    }

    const cacheKey = evalCacheKey('explain-mistake', [
      exerciseId, qIndex, level, question, userAnswer, correctAnswer,
    ])
    const cached = await getCachedEvaluation(cacheKey)
    if (cached) {
      recordAIUsage({ userId: req.user.id, endpoint: 'explain-mistake', model: 'CACHE', cacheKey, cacheHit: 1 }).catch(() => {})
      return res.json(cached)
    }

    const system = `Du bist ein Deutschlehrer für Niveau ${level || 'A1'}. Ein Schüler hat eine Frage falsch beantwortet und du erklärst kurz, warum seine Antwort nicht stimmt und warum die richtige korrekt ist.

REGELN:
- Antwort auf Deutsch, MAXIMAL 2-3 kurze Sätze
- Bei schweren Grammatikbegriffen kurze Übersetzung auf Spanisch in Klammern
- Sei freundlich, klar und konkret — KEINE Floskeln wie "Gut gefragt!"
- Falls hilfreich, ein zusätzliches Beispiel
- KEIN JSON, kein Markdown, nur Fließtext`

    const userPrompt = `${context ? `KONTEXT (Text/Transkript):\n"""\n${String(context).slice(0, 1500)}\n"""\n\n` : ''}FRAGE: ${question}
ANTWORT DES SCHÜLERS: ${userAnswer}
RICHTIGE ANTWORT: ${correctAnswer}

Erkläre kurz, warum die Antwort des Schülers nicht stimmt und warum die richtige korrekt ist.`

    const text = await callAnthropicRaw(
      DEFAULT_ANTHROPIC_MODEL,
      system,
      [{ role: 'user', content: userPrompt }],
      200,
      { userId: req.user.id, endpoint: 'explain-mistake', cacheKey }
    )

    const result = { explanation: String(text || '').trim() }
    putCachedEvaluation(cacheKey, 'explain-mistake', result).catch(() => {})
    res.json(result)
  } catch (err) {
    console.error('AI explain-mistake error:', err.message)
    res.status(500).json({ error: 'Error al generar explicación.' })
  }
})

// Grammar explanation
app.post('/api/ai/grammar-explanation', authMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })

    const { topic, userName, userLevel } = req.body
    if (!topic) return res.status(400).json({ error: 'Falta el tema.' })

    // Cache by (level, topic) — most students ask about the same handful of
    // grammar topics, so this is a massive saving over time.
    const cacheKey = evalCacheKey('grammar-explanation', [userLevel || 'A1', topic.toLowerCase().trim()])
    const cached = await getCachedEvaluation(cacheKey)
    if (cached) {
      recordAIUsage({ userId: req.user.id, endpoint: 'grammar-explanation', model: 'CACHE', cacheKey, cacheHit: 1 }).catch(() => {})
      return res.json(cached)
    }

    const prompt = `Erkläre dieses deutsche Grammatikthema für ${userName || 'Student'} (Niveau ${userLevel || 'A1'}): "${topic}".
Schreibe auf Deutsch. Gib 2-3 Beispiele auf Deutsch. Schwierige Grammatikbegriffe kannst du kurz auf Spanisch in Klammern erklären. Maximal 150 Wörter.`

    const text = await callAnthropic(
      [{ role: 'user', content: prompt }],
      userName || 'Student',
      userLevel || 'A1',
      300,
      { userId: req.user.id, endpoint: 'grammar-explanation', cacheKey }
    )
    const result = { explanation: text }
    putCachedEvaluation(cacheKey, 'grammar-explanation', result).catch(() => {})
    res.json(result)
  } catch (err) {
    console.error('AI grammar error:', err.message)
    res.status(500).json({ error: 'Error al generar explicación.' })
  }
})

// ─── SPEAKING EXERCISE: EVALUATE (Haiku 4.5 + eval cache) ─
// The frontend transcribes audio locally with the Web Speech API and
// hands us the transcript, so we no longer host a Whisper endpoint.
app.post('/api/ai/evaluate-speaking', authMiddleware, subscriptionMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })
    const { prompt: taskPrompt, transcript, level, durationSeconds } = req.body
    if (!taskPrompt || !transcript) {
      return res.status(400).json({ error: 'Fehlende Daten.' })
    }

    // Cache by (level + task + transcript). Same submission → free re-grade.
    const cacheKey = evalCacheKey('evaluate-speaking', [level || 'A1', taskPrompt, transcript])
    const cached = await getCachedEvaluation(cacheKey)
    if (cached) {
      recordAIUsage({ userId: req.user.id, endpoint: 'evaluate-speaking', model: 'CACHE', cacheKey, cacheHit: 1 }).catch(() => {})
      return res.json(cached)
    }

    const wordCount = String(transcript).trim().split(/\s+/).filter(Boolean).length
    const userName = req.user.fullName || req.user.name || 'Student'

    const systemPrompt = `Du bist ein erfahrener Deutschlehrer, der mündliche Antworten von Schülern bewertet. Du arbeitest mit einem automatischen Transkript aus dem Browser — du kannst Aussprache nicht direkt hören. Bewerte Inhalt, Wortschatz, Grammatik und Kohärenz. Sei ermutigend aber ehrlich. Antworte NUR mit gültigem JSON.`

    const userMessage = `Bewerte diese mündliche Antwort von ${userName} (Niveau ${level || 'A1'}).

AUFGABE: ${taskPrompt}

DAUER: ${durationSeconds || '?'} Sekunden | WÖRTER: ${wordCount}

TRANSKRIPT:
"""
${transcript}
"""

Antworte NUR mit gültigem JSON (kein Markdown, kein Codeblock):
{
  "score": 7,
  "grammar_errors": [{"error": "fehlerhafte Stelle", "correction": "Korrektur", "explanation": "kurze Erklärung"}],
  "vocabulary_suggestions": [{"word": "verwendetes Wort", "better_alternative": "bessere Alternative", "reason": "Grund"}],
  "pronunciation_tips": ["Tipp zur Aussprache basierend auf typischen Fehlern im Transkript"],
  "positive_aspects": "Was gut gemacht wurde (1-2 Sätze)",
  "fluency_feedback": "Feedback zum Sprachfluss und zur Kohärenz (1-2 Sätze)",
  "overall_comment": "Ermutigender Gesamtkommentar (1-2 Sätze)",
  "model_answer": "Eine natürliche Modellantwort als MÜNDLICHE Rede auf Niveau ${level || 'A1'}, die die Aufgabe gut löst. Dauer entsprechend der Aufgabe. Natürlicher Sprachstil, nicht perfekt — erreichbar für das Niveau."
}
Bewertung von 0-10. Kein Text außerhalb des JSONs.`

    // 2500 tokens: mismo motivo que en evaluate-writing — el JSON de
    // feedback con grammar_errors + explicaciones + pronunciation_tips se
    // acerca facil al limite de 1000 y llegaba truncado.
    const reply = await callAnthropicRaw(
      DEFAULT_ANTHROPIC_MODEL,
      systemPrompt,
      [{ role: 'user', content: userMessage }],
      2500,
      { userId: req.user.id, endpoint: 'evaluate-speaking', cacheKey }
    )
    const result = safeParseEvalJson(reply)
    if (!result) {
      console.error('[evaluate-speaking] JSON parse failed. Raw snippet:', reply.slice(0, 500))
      return res.status(500).json({ error: 'Fehler bei der KI-Antwort.' })
    }
    putCachedEvaluation(cacheKey, 'evaluate-speaking', result).catch(() => {})
    res.json(result)
  } catch (err) {
    console.error('Evaluate speaking error:', err.message)
    res.status(500).json({ error: 'Fehler bei der Bewertung.' })
  }
})

// ═══════════════════════════════════════════════════════
// ─── ADMIN: FINANCES DASHBOARD ──────────────────────
// ═══════════════════════════════════════════════════════
app.get('/api/admin/finances', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const period = req.query.period || '6months'
    const monthsBack = period === '3months' ? 3 : period === '6months' ? 6 : period === '12months' ? 12 : 36

    // ── STRIPE DATA ──
    let stripeData = { mrr: 0, mrrChange: 0, activeSubscribers: 0, trialUsers: 0, totalRevenue: 0, avgRevenuePerUser: 0, churnRate: 0, canceledThisMonth: 0 }
    let recentPayments = []

    // Subscription counts from DB
    const [activeSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'active'")
    const [trialSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'trialing'")
    const [canceledThisMonth] = await pool.query(
      "SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'canceled' AND updatedAt >= DATE_FORMAT(NOW(), '%Y-%m-01')"
    )
    const [pastDueSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'past_due'")
    const [totalPayingEver] = await pool.query(
      "SELECT COUNT(*) as n FROM schule_subscriptions WHERE stripeSubscriptionId IS NOT NULL"
    )

    const activeCount = activeSubs[0].n
    const trialCount = trialSubs[0].n
    const canceledCount = canceledThisMonth[0].n
    const pricePerMonth = 15 // €15/month
    const mrr = activeCount * pricePerMonth

    // Calculate MRR change (compare with last month active count from snapshot)
    const [lastMonthSnap] = await pool.query(
      "SELECT activeSubscribers FROM schule_financial_snapshots WHERE month < DATE_FORMAT(NOW(), '%Y-%m') ORDER BY month DESC LIMIT 1"
    )
    const lastMonthActive = lastMonthSnap[0]?.activeSubscribers || 0
    const mrrChange = lastMonthActive > 0 ? ((activeCount - lastMonthActive) / lastMonthActive) * 100 : 0

    // Churn rate = canceled this month / (active last month + new this month)
    const [newThisMonth] = await pool.query(
      "SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'active' AND updatedAt >= DATE_FORMAT(NOW(), '%Y-%m-01')"
    )
    const churnBase = lastMonthActive + newThisMonth[0].n
    const churnRate = churnBase > 0 ? (canceledCount / churnBase) * 100 : 0

    stripeData = {
      mrr,
      mrrChange: parseFloat(mrrChange.toFixed(1)),
      activeSubscribers: activeCount,
      trialUsers: trialCount,
      totalRevenue: 0,
      avgRevenuePerUser: 0,
      churnRate: parseFloat(churnRate.toFixed(1)),
      canceledThisMonth: canceledCount,
    }

    // Fetch real data from Stripe API if configured
    if (stripe) {
      try {
        // Total revenue from Stripe balance transactions
        const charges = await stripe.charges.list({ limit: 100 })
        let totalRev = 0
        recentPayments = charges.data.slice(0, 20).map(c => {
          if (c.status === 'succeeded') totalRev += c.amount
          return {
            date: new Date(c.created * 1000).toISOString(),
            name: c.billing_details?.name || '',
            email: c.billing_details?.email || c.receipt_email || '',
            amount: c.amount,
            status: c.status === 'succeeded' ? 'succeeded' : c.status === 'failed' ? 'failed' : 'pending',
            type: 'Abo',
          }
        })
        stripeData.totalRevenue = totalRev / 100
        stripeData.avgRevenuePerUser = totalPayingEver[0].n > 0 ? (totalRev / 100) / totalPayingEver[0].n : 0
      } catch (stripeErr) {
        console.error('Stripe finance fetch error:', stripeErr.message)
      }
    }

    // ── MONTHLY BREAKDOWN ──
    const [snapshots] = await pool.query(
      "SELECT * FROM schule_financial_snapshots ORDER BY month DESC LIMIT ?",
      [monthsBack]
    )
    const monthly = snapshots.reverse().map(s => ({
      month: s.month,
      revenue: parseFloat(s.revenue) || 0,
      adSpend: parseFloat(s.adSpend) || 0,
      activeSubscribers: s.activeSubscribers || 0,
      newSubscribers: s.newSubscribers || 0,
      canceled: s.canceled || 0,
    }))

    // If no snapshots yet, create current month snapshot
    if (snapshots.length === 0) {
      const currentMonth = new Date().toISOString().slice(0, 7)
      await pool.query(
        `INSERT INTO schule_financial_snapshots (month, revenue, activeSubscribers, newSubscribers, canceled, trialUsers)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE revenue=VALUES(revenue), activeSubscribers=VALUES(activeSubscribers), trialUsers=VALUES(trialUsers), updatedAt=NOW()`,
        [currentMonth, stripeData.totalRevenue, activeCount, newThisMonth[0].n, canceledCount, trialCount]
      )
      monthly.push({
        month: currentMonth,
        revenue: stripeData.totalRevenue,
        adSpend: 0,
        activeSubscribers: activeCount,
        newSubscribers: newThisMonth[0].n,
        canceled: canceledCount,
      })
    }

    // ── SUBSCRIPTION STATUS BREAKDOWN ──
    const [statusCounts] = await pool.query(
      "SELECT subscriptionStatus as status, COUNT(*) as count FROM schule_subscriptions GROUP BY subscriptionStatus"
    )
    const statusMap = { active: 'Aktiv', trialing: 'Probezeitraum', past_due: 'Überfällig', canceled: 'Gekündigt', none: 'Keine' }
    const statusBreakdown = statusCounts.map(s => ({ status: statusMap[s.status] || s.status, count: s.count }))

    // ── OVERVIEW CALCULATIONS ──
    const totalRevenue = monthly.reduce((sum, m) => sum + m.revenue, 0) || stripeData.totalRevenue
    const totalAdSpend = monthly.reduce((sum, m) => sum + m.adSpend, 0)
    const netProfit = totalRevenue - totalAdSpend
    const roas = totalAdSpend > 0 ? totalRevenue / totalAdSpend : 0
    const avgLtv = totalPayingEver[0].n > 0 ? totalRevenue / totalPayingEver[0].n : 0

    res.json({
      stripe: stripeData,
      monthly,
      subscriptions: { statusBreakdown },
      overview: {
        totalRevenue,
        totalAdSpend,
        netProfit,
        roas,
        avgLtv,
        payingUsers: totalPayingEver[0].n,
      },
      recentPayments,
    })
  } catch (err) {
    console.error('Admin finances error:', err)
    res.status(500).json({ error: 'Fehler beim Laden der Finanzdaten.' })
  }
})

// ─── ADMIN: UPLOAD ADS CSV REPORT ───────────────────
app.post('/api/admin/ads-report/upload', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { csvData } = req.body
    if (!csvData || typeof csvData !== 'string') {
      return res.status(400).json({ error: 'csvData (string) wird benötigt.' })
    }
    const rawRows = parseGoogleAdsCsv(csvData)
    if (rawRows.length === 0) {
      return res.status(400).json({
        error: 'Keine gültigen Zeilen in der CSV gefunden. Überprüfe das Format (Trennzeichen, Kodierung).',
        detectedHeaders: null,
      })
    }
    const detectedHeaders = Object.keys(rawRows[0] || {})
    const normalized = rawRows.map(r => normalizeAdsRow(r))
    let inserted = 0
    let skipped = 0
    for (let i = 0; i < normalized.length; i++) {
      const row = normalized[i]
      // Skip rows without any identifiable data
      if (!row.reportDate && !row.campaignName && !row.keyword) { skipped++; continue }
      await pool.query(
        `INSERT INTO schule_ads_reports (reportDate, campaignName, adGroupName, keyword, matchType, impressions, clicks, costMicros, conversions, conversionValue, ctr, avgCpc, rawRow)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.reportDate, row.campaignName, row.adGroupName, row.keyword, row.matchType,
         row.impressions, row.clicks, row.costMicros, row.conversions, row.conversionValue,
         row.ctr, row.avgCpc, JSON.stringify(rawRows[i] || {})]
      )
      inserted++
    }
    if (inserted === 0) {
      return res.status(400).json({
        error: `0 Zeilen importiert. ${rawRows.length} Zeilen gefunden, aber keine enthält Datum, Kampagne oder Keyword. Erkannte Spalten: ${detectedHeaders.slice(0, 8).join(', ')}…`,
        detectedHeaders,
        sampleRow: rawRows[0],
      })
    }

    // Update financial snapshots with ad spend data
    const monthsInReport = [...new Set(normalized.filter(r => r.reportDate).map(r => r.reportDate.slice(0, 7)))]
    for (const month of monthsInReport) {
      const monthRows = normalized.filter(r => r.reportDate?.startsWith(month))
      const totalSpend = monthRows.reduce((s, r) => s + r.costMicros, 0) / 1_000_000
      const totalConv = monthRows.reduce((s, r) => s + r.conversions, 0)
      const totalImpr = monthRows.reduce((s, r) => s + r.impressions, 0)
      const totalClicks = monthRows.reduce((s, r) => s + r.clicks, 0)
      const cpa = totalConv > 0 ? totalSpend / totalConv : 0
      const ctr = totalImpr > 0 ? (totalClicks / totalImpr) * 100 : 0
      await pool.query(
        `INSERT INTO schule_financial_snapshots (month, adSpend, conversions, impressions, clicks, cpa, ctr)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE adSpend=VALUES(adSpend), conversions=VALUES(conversions),
           impressions=VALUES(impressions), clicks=VALUES(clicks), cpa=VALUES(cpa), ctr=VALUES(ctr), updatedAt=NOW()`,
        [month, totalSpend.toFixed(2), Math.round(totalConv), totalImpr, totalClicks, cpa.toFixed(2), ctr.toFixed(3)]
      )
    }

    res.json({ ok: true, rowsImported: inserted, skipped, months: monthsInReport, detectedHeaders })
  } catch (err) {
    console.error('CSV upload error:', err)
    res.status(500).json({ error: 'Fehler beim Import: ' + err.message })
  }
})

// ─── ADMIN: ADS METRICS (from uploaded CSV data) ────
app.get('/api/admin/ads-metrics', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    // Check if we have any uploaded data
    const [countResult] = await pool.query('SELECT COUNT(*) as n FROM schule_ads_reports')
    const hasData = countResult[0].n > 0

    if (!hasData) {
      return res.json({ hasData: false, currentMonth: {}, dailyMetrics: [], campaigns: [] })
    }

    // Current month metrics
    const today = new Date()
    const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`

    const [monthlyAgg] = await pool.query(
      `SELECT SUM(costMicros) as totalCost, SUM(impressions) as totalImpr, SUM(clicks) as totalClicks,
              SUM(conversions) as totalConv
       FROM schule_ads_reports WHERE reportDate LIKE ?`, [`${currentMonth}%`]
    )
    const m = monthlyAgg[0] || {}
    const spend = (parseInt(m.totalCost) || 0) / 1_000_000
    const impressions = parseInt(m.totalImpr) || 0
    const clicks = parseInt(m.totalClicks) || 0
    const conversions = parseFloat(m.totalConv) || 0
    const cpa = conversions > 0 ? spend / conversions : 0
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0

    // Previous month for comparison
    const prevDate = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`
    const [prevAgg] = await pool.query(
      `SELECT SUM(costMicros) as totalCost FROM schule_ads_reports WHERE reportDate LIKE ?`, [`${prevMonth}%`]
    )
    const prevSpend = (parseInt(prevAgg[0]?.totalCost) || 0) / 1_000_000
    const changeVsPrev = prevSpend > 0 ? ((spend - prevSpend) / prevSpend) * 100 : 0

    // Daily metrics (last 30 days)
    const thirtyDaysAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const [dailyRows] = await pool.query(
      `SELECT reportDate as date, SUM(costMicros) as cost, SUM(impressions) as impr, SUM(clicks) as cl, SUM(conversions) as conv
       FROM schule_ads_reports WHERE reportDate >= ? GROUP BY reportDate ORDER BY reportDate`, [thirtyDaysAgo]
    )
    const dailyMetrics = dailyRows.map(d => ({
      date: d.date,
      spend: parseFloat(((parseInt(d.cost) || 0) / 1_000_000).toFixed(2)),
      impressions: parseInt(d.impr) || 0,
      clicks: parseInt(d.cl) || 0,
      conversions: parseFloat(d.conv) || 0,
    }))

    // Campaign breakdown
    const [campaignRows] = await pool.query(
      `SELECT campaignName, SUM(costMicros) as cost, SUM(impressions) as impr, SUM(clicks) as cl, SUM(conversions) as conv
       FROM schule_ads_reports WHERE reportDate LIKE ? GROUP BY campaignName ORDER BY cost DESC`, [`${currentMonth}%`]
    )
    const campaigns = campaignRows.map(c => ({
      name: c.campaignName,
      spend: parseFloat(((parseInt(c.cost) || 0) / 1_000_000).toFixed(2)),
      impressions: parseInt(c.impr) || 0,
      clicks: parseInt(c.cl) || 0,
      conversions: parseFloat(c.conv) || 0,
      cpa: parseFloat(c.conv) > 0 ? parseFloat(((parseInt(c.cost) / 1_000_000) / parseFloat(c.conv)).toFixed(2)) : 0,
    }))

    // Last upload date
    const [lastUpload] = await pool.query('SELECT MAX(uploadedAt) as lastDate FROM schule_ads_reports')

    res.json({
      hasData: true,
      lastUpload: lastUpload[0]?.lastDate || null,
      currentMonth: {
        spend: parseFloat(spend.toFixed(2)),
        impressions, clicks,
        conversions: Math.round(conversions),
        cpa: parseFloat(cpa.toFixed(2)),
        ctr: parseFloat(ctr.toFixed(2)),
        changeVsPrev: parseFloat(changeVsPrev.toFixed(1)),
      },
      dailyMetrics,
      campaigns,
    })
  } catch (err) {
    console.error('Ads metrics error:', err.message)
    res.json({ hasData: false, error: err.message, currentMonth: {}, dailyMetrics: [], campaigns: [] })
  }
})

// ─── ADMIN: ADS AGENT LOGS ──────────────────────────
app.get('/api/admin/ads-agent/logs', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const [logs] = await pool.query(
      'SELECT * FROM schule_ads_agent_logs ORDER BY timestamp DESC LIMIT 30'
    )
    res.json(logs.map(l => ({
      ...l,
      changes: typeof l.changes === 'string' ? JSON.parse(l.changes) : l.changes,
      recommendations: typeof l.recommendations === 'string' ? JSON.parse(l.recommendations) : l.recommendations,
      metrics: typeof l.metrics === 'string' ? JSON.parse(l.metrics) : l.metrics,
    })))
  } catch (err) {
    console.error('Agent logs error:', err)
    res.json([])
  }
})

// ─── ADMIN: RUN AI AD AGENT (CSV-based, propose only) ─
app.post('/api/admin/ads-agent/run', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Anthropic nicht konfiguriert.' })

    // 1. Gather metrics from uploaded CSV data
    const today = new Date()
    const todayStr = today.toISOString().slice(0, 10)
    let currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`

    // Fall back to the latest month with data if current month is empty
    const [latestMonthRow] = await pool.query(
      "SELECT SUBSTRING(MAX(reportDate), 1, 7) as latestMonth FROM schule_ads_reports"
    )
    const latestMonth = latestMonthRow[0]?.latestMonth
    if (latestMonth && latestMonth !== currentMonth) {
      const [currCheck] = await pool.query(
        "SELECT COUNT(*) as n FROM schule_ads_reports WHERE reportDate LIKE ?", [`${currentMonth}%`]
      )
      if (currCheck[0].n === 0) currentMonth = latestMonth
    }

    // Analyze the last 7 days of data available (not just last 7 calendar days)
    const [recentRow] = await pool.query(
      "SELECT DISTINCT reportDate FROM schule_ads_reports ORDER BY reportDate DESC LIMIT 7"
    )
    const sevenDaysAgo = recentRow.length > 0
      ? recentRow[recentRow.length - 1].reportDate
      : new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

    // Monthly totals from uploaded data
    const [monthAgg] = await pool.query(
      `SELECT SUM(costMicros) as cost, SUM(impressions) as impr, SUM(clicks) as cl, SUM(conversions) as conv
       FROM schule_ads_reports WHERE reportDate LIKE ?`, [`${currentMonth}%`]
    )
    const mSpend = (parseInt(monthAgg[0]?.cost) || 0) / 1_000_000
    const mImpr = parseInt(monthAgg[0]?.impr) || 0
    const mClicks = parseInt(monthAgg[0]?.cl) || 0
    const mConv = parseFloat(monthAgg[0]?.conv) || 0

    // Campaign breakdown (last 7 days)
    const [campaignRows] = await pool.query(
      `SELECT campaignName, SUM(costMicros) as cost, SUM(impressions) as impr, SUM(clicks) as cl, SUM(conversions) as conv
       FROM schule_ads_reports WHERE reportDate >= ? GROUP BY campaignName ORDER BY cost DESC`, [sevenDaysAgo]
    )

    // Top keywords (last 7 days)
    const [kwRows] = await pool.query(
      `SELECT keyword, matchType, SUM(costMicros) as cost, SUM(impressions) as impr, SUM(clicks) as cl, SUM(conversions) as conv
       FROM schule_ads_reports WHERE reportDate >= ? AND keyword != '' GROUP BY keyword, matchType ORDER BY cost DESC LIMIT 30`, [sevenDaysAgo]
    )

    // Previous month for comparison
    const prevDate = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`
    const [prevAgg] = await pool.query(
      `SELECT SUM(costMicros) as cost, SUM(conversions) as conv FROM schule_ads_reports WHERE reportDate LIKE ?`, [`${prevMonth}%`]
    )
    const prevSpend = (parseInt(prevAgg[0]?.cost) || 0) / 1_000_000
    const prevConv = parseFloat(prevAgg[0]?.conv) || 0

    const metrics = {
      monthlySpend: mSpend.toFixed(2),
      monthlyImpressions: mImpr,
      monthlyClicks: mClicks,
      monthlyConversions: Math.round(mConv),
      monthlyCPA: mConv > 0 ? (mSpend / mConv).toFixed(2) : 'N/A',
      monthlyCTR: mImpr > 0 ? ((mClicks / mImpr) * 100).toFixed(2) + '%' : '0%',
      previousMonth: { spend: prevSpend.toFixed(2), conversions: Math.round(prevConv) },
      campaigns: campaignRows.map(c => ({
        name: c.campaignName,
        spend: ((parseInt(c.cost) || 0) / 1_000_000).toFixed(2),
        impressions: parseInt(c.impr) || 0,
        clicks: parseInt(c.cl) || 0,
        conversions: parseFloat(c.conv) || 0,
        cpa: parseFloat(c.conv) > 0 ? ((parseInt(c.cost) / 1_000_000) / parseFloat(c.conv)).toFixed(2) : 'N/A',
      })),
      topKeywords: kwRows.map(k => ({
        keyword: k.keyword,
        matchType: k.matchType,
        spend: ((parseInt(k.cost) || 0) / 1_000_000).toFixed(2),
        clicks: parseInt(k.cl) || 0,
        conversions: parseFloat(k.conv) || 0,
      })),
    }

    // Platform stats
    const [activeSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'active'")
    const [trialSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'trialing'")
    metrics.activeSubscribers = activeSubs[0].n
    metrics.trialUsers = trialSubs[0].n
    metrics.pricePerMonth = 15

    // 2. AI Analysis — propose only, no auto-apply
    const systemPrompt = `Du bist ein Google Ads Optimierungs-Agent für "Schule – Aprender Alemán", eine Online-Plattform zum Deutschlernen (Zielgruppe: Spanischsprachige).
Preis: €15/Monat. Ziel: 200 zahlende Nutzer/Monat bei minimalem CPA.

Deine Aufgabe:
1. Analysiere die hochgeladenen Google Ads Metriken (CSV-Daten)
2. Identifiziere Probleme und Chancen
3. SCHLAGE konkrete Änderungen VOR — du kannst KEINE Änderungen direkt durchführen
4. Gib strategische Empfehlungen mit konkreten Zahlen

Antworte NUR mit gültigem JSON:
{
  "summary": "Kurze Zusammenfassung der Analyse (2-3 Sätze auf Deutsch)",
  "proposedChanges": ["Liste konkreter vorgeschlagener Änderungen, die der Admin manuell umsetzen soll"],
  "recommendations": ["Strategische Empfehlungen für die nächste Woche"],
  "budgetSuggestions": [{"campaignName": "...", "currentSpend": 10, "suggestedBudget": 12, "reason": "..."}],
  "keywordSuggestions": [{"action": "pausieren|Gebot erhöhen|Gebot senken|hinzufügen", "keyword": "...", "reason": "..."}]
}`

    const userMessage = `Hier sind die aktuellen Metriken aus dem hochgeladenen CSV-Bericht:\n\n${JSON.stringify(metrics, null, 2)}\n\nAnalysiere die Performance und schlage Optimierungen vor. Du kannst KEINE Änderungen direkt durchführen — schlage sie nur vor.`

    const aiReply = await callAnthropicRaw(
      DEFAULT_ANTHROPIC_MODEL, systemPrompt,
      [{ role: 'user', content: userMessage }],
      1500,
      { userId: req.user.id, endpoint: 'ads-agent' }
    )
    const jsonMatch = aiReply.match(/\{[\s\S]*\}/)
    let agentResult = { summary: aiReply, proposedChanges: [], recommendations: [] }

    if (jsonMatch) {
      try {
        agentResult = JSON.parse(jsonMatch[0])
      } catch {}
    }

    // 3. Save log (no auto-apply, only proposals)
    const logEntry = {
      status: 'success',
      summary: agentResult.summary || 'Analyse abgeschlossen',
      changes: JSON.stringify(agentResult.proposedChanges || agentResult.changes || []),
      recommendations: JSON.stringify(agentResult.recommendations || []),
      metrics: JSON.stringify(metrics),
    }

    await pool.query(
      'INSERT INTO schule_ads_agent_logs (status, summary, changes, recommendations, metrics) VALUES (?, ?, ?, ?, ?)',
      [logEntry.status, logEntry.summary, logEntry.changes, logEntry.recommendations, logEntry.metrics]
    )

    res.json({
      timestamp: new Date().toISOString(),
      status: 'success',
      summary: agentResult.summary,
      proposedChanges: agentResult.proposedChanges || agentResult.changes || [],
      recommendations: agentResult.recommendations || [],
      budgetSuggestions: agentResult.budgetSuggestions || [],
      keywordSuggestions: agentResult.keywordSuggestions || [],
    })
  } catch (err) {
    console.error('Agent run error:', err)
    try {
      await pool.query(
        'INSERT INTO schule_ads_agent_logs (status, summary) VALUES (?, ?)',
        ['error', `Agent-Fehler: ${err.message}`]
      )
    } catch {}
    res.status(500).json({ error: 'Agent-Fehler: ' + err.message })
  }
})

// ─── ADMIN: UPDATE MONTHLY FINANCIAL SNAPSHOT (cron-friendly) ───
app.post('/api/admin/finances/snapshot', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const currentMonth = new Date().toISOString().slice(0, 7)
    const [activeSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'active'")
    const [trialSubs] = await pool.query("SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'trialing'")
    const [canceledThisMonth] = await pool.query(
      "SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'canceled' AND updatedAt >= DATE_FORMAT(NOW(), '%Y-%m-01')"
    )
    const [newThisMonth] = await pool.query(
      "SELECT COUNT(*) as n FROM schule_subscriptions WHERE subscriptionStatus = 'active' AND updatedAt >= DATE_FORMAT(NOW(), '%Y-%m-01')"
    )

    const revenue = activeSubs[0].n * 15 // €15/month per subscriber

    await pool.query(
      `INSERT INTO schule_financial_snapshots (month, revenue, activeSubscribers, newSubscribers, canceled, trialUsers)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE revenue=VALUES(revenue), activeSubscribers=VALUES(activeSubscribers),
         newSubscribers=VALUES(newSubscribers), canceled=VALUES(canceled), trialUsers=VALUES(trialUsers), updatedAt=NOW()`,
      [currentMonth, revenue, activeSubs[0].n, newThisMonth[0].n, canceledThisMonth[0].n, trialSubs[0].n]
    )

    res.json({ ok: true, month: currentMonth })
  } catch (err) {
    console.error('Snapshot error:', err)
    res.status(500).json({ error: err.message })
  }
})

// ─── STRIPE: CREATE CHECKOUT SESSION ─────────────────
// Body: { plan?: 'monthly' | 'yearly' } — defaults to 'monthly'
// Hans (hans.aprender-aleman.de) es una app aparte con sus propias cuentas.
// Da acceso gratis e ilimitado a los emails que figuran en sus listas de
// alumnos; Schule le sirve la suya con los suscriptores cuyo plan incluye
// a Hans. Hans la consulta al registrarse alguien y cada pocas horas.
const HANS_URL = (process.env.HANS_URL || 'https://hans.aprender-aleman.de').replace(/\/$/, '')

app.get('/api/internal/hans/students', async (req, res) => {
  const key = process.env.HANS_SYNC_KEY
  if (!key) return res.status(503).json({ error: 'not_configured' })
  const given = String(req.headers.authorization || '')
  const expected = `Bearer ${key}`
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return res.status(401).json({ error: 'unauthorized' })
  }
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.email, u.fullName
       FROM schule_subscriptions s JOIN users u ON u.id = s.userId
       WHERE s.subscriptionStatus = 'active' AND s.ssoUser = 0
         AND (s.plan IS NULL OR s.plan <> 'entrena')`
    )
    res.set('Cache-Control', 'no-store')
    res.json(rows.map(r => ({
      id: `schule:${r.id}`,
      email: String(r.email).toLowerCase(),
      fullName: r.fullName || null,
      cefrLevel: null,
      status: 'active',
      nativeLanguage: 'es',
    })))
  } catch (err) {
    console.error('[hans] students list failed:', err.message)
    res.status(500).json({ error: 'internal' })
  }
})

// Datos para abrir Hans desde Schule: la dirección y el email con el que el
// alumno debe entrar allí para que Hans lo reconozca.
app.post('/api/hans/link', authMiddleware, async (req, res) => {
  try {
    const staff = isExamStaff(req.user.role)
    const sub = staff ? null : await getSubscriptionInfo(req.user.id)
    if (!staff && !sub?.hasHans) {
      return res.status(403).json({ error: 'Hans está incluido en el plan Schule + Hans.', code: 'hans_not_in_plan' })
    }
    const [rows] = await pool.query('SELECT email FROM users WHERE id = ? LIMIT 1', [req.user.id])
    res.json({ url: HANS_URL, email: rows[0]?.email || null })
  } catch (err) {
    console.error('[hans] link error:', err.message)
    res.status(500).json({ error: 'No se pudo abrir Hans.' })
  }
})

// Qué planes se pueden comprar ahora mismo. El frontend lo usa para decidir
// entre la oferta nueva y la anterior.
app.get('/api/plans', (req, res) => {
  res.json({
    live: NEW_PLANS_LIVE,
    available: Object.fromEntries(Object.entries(PLAN_PRICES).map(([k, v]) => [k, !!stripe && !!v])),
    refundWindowDays: REFUND_WINDOW_DAYS,
    // El servidor crea la cuenta al confirmarse el pago (pago sin registro previo).
    direct: true,
  })
})

app.post('/api/stripe/create-checkout', authMiddleware, async (req, res) => {
  try {
    if (!stripe) {
      return res.status(503).json({ error: 'Stripe no está configurado.' })
    }

    const plan = normalizePlan(req.body?.plan) || 'profe'
    const priceId = PLAN_PRICES[plan]
    if (!priceId) {
      return res.status(503).json({ error: 'Este plan todavía no está disponible.', code: 'plan_not_configured' })
    }

    const userId = req.user.id
    const current = await getSubscriptionInfo(userId).catch(() => null)
    if (current?.paid) {
      return res.status(409).json({
        error: 'Ya tienes una suscripción activa. Puedes gestionarla desde tu perfil.',
        code: 'already_subscribed',
      })
    }
    const [users] = await pool.query('SELECT email, fullName FROM users WHERE id = ?', [userId])
    if (users.length === 0) return res.status(404).json({ error: 'Usuario no encontrado.' })

    const { email, fullName } = users[0]

    // Check if user already has a Stripe customer
    const [subs] = await pool.query('SELECT stripeCustomerId FROM schule_subscriptions WHERE userId = ?', [userId])
    let customerId = subs[0]?.stripeCustomerId

    if (!customerId) {
      const customer = await stripe.customers.create({ email, name: fullName, metadata: { userId } })
      customerId = customer.id
      await pool.query(
        'UPDATE schule_subscriptions SET stripeCustomerId = ? WHERE userId = ?',
        [customerId, userId]
      )
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://schule.aprender-aleman.de'
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${frontendUrl}/dashboard?payment=success&plan=${plan}`,
      cancel_url: `${frontendUrl}/pricing?payment=canceled`,
      metadata: { userId, plan, product_family: 'schule' },
      subscription_data: { metadata: { userId, plan, product_family: 'schule' } },
      allow_promotion_codes: true,
      locale: 'es',
    })

    res.json({ url: session.url, plan })
  } catch (err) {
    console.error('Stripe checkout error:', err.message)
    res.status(500).json({ error: 'Error al crear sesión de pago.' })
  }
})

// ─── STRIPE: CUSTOMER PORTAL ─────────────────────────
app.post('/api/stripe/portal', authMiddleware, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: 'Stripe no está configurado.' })

    const [subs] = await pool.query('SELECT stripeCustomerId FROM schule_subscriptions WHERE userId = ?', [req.user.id])
    if (!subs[0]?.stripeCustomerId) {
      return res.status(400).json({ error: 'No tienes una suscripción activa.' })
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://schule.aprender-aleman.de'
    const session = await stripe.billingPortal.sessions.create({
      customer: subs[0].stripeCustomerId,
      return_url: `${frontendUrl}/perfil`,
    })

    res.json({ url: session.url })
  } catch (err) {
    console.error('Stripe portal error:', err.message)
    res.status(500).json({ error: 'Error al abrir portal de facturación.' })
  }
})

// ─── STRIPE: CANCELAR SUSCRIPCIÓN ────────────────────
// Deja de renovarse; el acceso sigue hasta el final del periodo pagado. No
// devuelve dinero: las devoluciones se piden por correo.
app.post('/api/stripe/cancel', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: 'Stripe no está configurado.' })
    const userId = req.user.id
    const [rows] = await pool.query(
      'SELECT stripeSubscriptionId, subscriptionStatus, cancelAtTs FROM schule_subscriptions WHERE userId = ?', [userId]
    )
    const sub = rows[0]
    if (!sub?.stripeSubscriptionId || sub.subscriptionStatus !== 'active') {
      return res.status(400).json({ error: 'No tienes una suscripción activa.', code: 'no_subscription' })
    }
    if (sub.cancelAtTs) {
      return res.json({ ok: true, cancelAt: new Date(Number(sub.cancelAtTs) * 1000).toISOString() })
    }
    // Nunca tocar una suscripción que no sea de Schule.
    const current = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId)
    if (!isSchuleSubscription(current)) throw new Error('subscription is not a Schule plan')
    const updated = cancelTsOf(current)
      ? current
      : await stripe.subscriptions.update(sub.stripeSubscriptionId, { cancel_at_period_end: true })
    const ts = cancelTsOf(updated)
    if (!ts) throw new Error('Stripe did not return an end date')
    await pool.query('UPDATE schule_subscriptions SET cancelAtTs = ?, updatedAt = NOW() WHERE userId = ?', [ts, userId])
    const cancelAt = new Date(ts * 1000).toISOString()
    res.json({ ok: true, cancelAt })

    // Confirmación por correo. Si falla, la cancelación ya está hecha.
    try {
      const [[u]] = await pool.query('SELECT email FROM users WHERE id = ?', [userId])
      const date = new Date(ts * 1000).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' })
      const lines = [
        'Hola:',
        'Hemos cancelado tu suscripción de Schule. No se te volverá a cobrar.',
        `Puedes seguir usando Schule hasta el ${date}.`,
      ]
      if (u?.email) {
        await sendEmail({
          to: u.email,
          subject: 'Tu suscripción de Schule está cancelada',
          html: lines.map(l => `<p>${l}</p>`).join('\n'),
          text: lines.join('\n\n'),
        })
      }
    } catch (mailErr) {
      console.error('[cancel] confirmation email failed:', mailErr.message)
    }
  } catch (err) {
    console.error('Stripe cancel error:', err.message)
    if (!res.headersSent) res.status(500).json({ error: 'No se pudo cancelar en este momento.' })
  }
})

// ─── STRIPE: GET SUBSCRIPTION STATUS ─────────────────
// Garantía de 14 días: devuelve lo pagado desde el alta y cancela la
// suscripción en el acto. Una sola vez por cuenta.
app.post('/api/stripe/refund', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: 'Stripe no está configurado.' })
    const userId = req.user.id
    const [rows] = await pool.query(
      `SELECT stripeCustomerId, stripeSubscriptionId, subscriptionStatus, refundedAt,
              UNIX_TIMESTAMP(subscribedAt) AS subscribedTs,
              (subscribedAt IS NOT NULL AND subscribedAt >= DATE_SUB(NOW(), INTERVAL ? DAY)) AS inWindow
       FROM schule_subscriptions WHERE userId = ?`,
      [REFUND_WINDOW_DAYS, userId]
    )
    const sub = rows[0]
    if (!sub || sub.subscriptionStatus !== 'active' || !sub.stripeSubscriptionId || !sub.stripeCustomerId) {
      return res.status(400).json({ error: 'No tienes una suscripción activa.', code: 'no_subscription' })
    }
    if (sub.refundedAt) {
      return res.status(409).json({ error: 'La garantía ya se usó en esta cuenta.', code: 'refund_already_used' })
    }
    if (!sub.inWindow) {
      return res.status(403).json({ error: 'El plazo de 14 días de la garantía ya terminó.', code: 'refund_window_closed' })
    }

    // Reservar antes de llamar a Stripe: dos clics no pueden devolver dos veces.
    const [lock] = await pool.query(
      'UPDATE schule_subscriptions SET refundedAt = NOW() WHERE userId = ? AND refundedAt IS NULL',
      [userId]
    )
    if (lock.affectedRows !== 1) {
      return res.status(409).json({ error: 'La devolución ya está en curso.', code: 'refund_in_progress' })
    }

    try {
      // Nunca devolver un cobro que no sea de Schule.
      const stripeSub = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId)
      if (!isSchuleSubscription(stripeSub)) throw new Error('subscription is not a Schule plan')
      const since = Number(sub.subscribedTs) - 3600
      const charges = await stripe.charges.list({ customer: sub.stripeCustomerId, created: { gte: since }, limit: 20 })
      let refundedCents = 0
      let currency = 'eur'
      for (const ch of charges.data) {
        const pending = ch.amount - ch.amount_refunded
        if (!ch.paid || pending <= 0) continue
        await stripe.refunds.create({
          charge: ch.id,
          reason: 'requested_by_customer',
          metadata: { userId, reason: '14-day-guarantee' },
        })
        refundedCents += pending
        currency = ch.currency
      }
      await stripe.subscriptions.cancel(sub.stripeSubscriptionId)
      await pool.query(
        "UPDATE schule_subscriptions SET subscriptionStatus = 'canceled', stripeSubscriptionId = NULL, updatedAt = NOW() WHERE userId = ?",
        [userId]
      )
      console.log(`[refund] user ${userId}: ${refundedCents / 100} ${currency} refunded, subscription canceled`)
      club.sync()
      res.json({ ok: true, refundedAmount: refundedCents / 100, currency })
    } catch (err) {
      // Liberar la reserva para que pueda reintentar. Los cargos ya devueltos
      // se saltan en el reintento, así que no hay doble devolución.
      await pool.query('UPDATE schule_subscriptions SET refundedAt = NULL WHERE userId = ?', [userId]).catch(() => {})
      throw err
    }
  } catch (err) {
    console.error('Stripe refund error:', err.message)
    res.status(500).json({ error: 'No se pudo completar la devolución. Inténtalo de nuevo en unos minutos.' })
  }
})

app.get('/api/subscription', authMiddleware, async (req, res) => {
  try {
    const sub = await getSubscriptionInfo(req.user.id)
    if (!sub) {
      return res.json({ status: 'none', hasAccess: false, trialActive: false, paid: false, ssoUser: false })
    }
    res.json({
      status: sub.status,
      trialEndsAt: sub.trialEndsAt,
      trialActive: sub.trialActive,
      paid: sub.paid,
      ssoUser: sub.ssoUser,
      hasAccess: sub.hasAccess,
    })
  } catch (err) {
    console.error('Subscription status error:', err)
    res.status(500).json({ error: 'Error al obtener estado de suscripción.' })
  }
})

// ─── PRÜFUNGEN ────────────────────────────────────────

// GET current user's exam plan
app.get('/api/pruefungen/plan', authMiddleware, subscriptionMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM schule_pruefungen_plans WHERE userId = ? LIMIT 1', [req.user.id])
    if (rows.length === 0) return res.json({ plan: null })
    const plan = rows[0]

    // Aggregate progress per module from finished attempts
    const [attempts] = await pool.query(
      `SELECT module, MAX(score / NULLIF(maxScore,0) * 100) AS bestPct, COUNT(*) AS totalAttempts
       FROM schule_pruefungen_attempts
       WHERE userId = ? AND finishedAt IS NOT NULL AND maxScore > 0 AND ${REVIEW_COUNTS_SQL}
       GROUP BY module`,
      [req.user.id]
    )
    const progress = { lesen: 0, hoeren: 0, schreiben: 0, sprechen: 0 }
    for (const row of attempts) {
      progress[row.module] = Math.round(Number(row.bestPct) || 0)
    }

    res.json({
      plan: {
        provider: plan.provider,
        level: plan.level,
        examDate: plan.examDate,
        createdAt: plan.createdAt,
        progress,
      },
    })
  } catch (err) {
    console.error('Get plan error:', err)
    res.status(500).json({ error: 'Error al obtener el plan.' })
  }
})

// Alumno-side: everything the UI needs to render the "camino al
// certificado" panel — real-mode results per module plus cooldown
// status so the frontend can disable the "start real exam" button when
// the student is in the 24h window.
app.get('/api/pruefungen/cert-status', authMiddleware, subscriptionMiddleware, async (req, res) => {
  try {
    const level = String(req.user.level || 'A1').toUpperCase()
    const modules = { lesen: null, hoeren: null, schreiben: null, sprechen: null }

    // Best real attempt per module + total finished real attempts
    const [rows] = await pool.query(
      `SELECT module,
              MAX(CASE WHEN ${REVIEW_COUNTS_SQL} THEN score / NULLIF(maxScore, 0) * 100 END) AS bestPct,
              SUM(CASE WHEN finishedAt IS NOT NULL THEN 1 ELSE 0 END) AS finishedAttempts,
              MAX(CASE WHEN ${REVIEW_COUNTS_SQL} THEN passed END) AS everPassed,
              MAX(finishedAt) AS lastFinishedAt,
              SUM(CASE WHEN finishedAt IS NOT NULL AND reviewStatus = 'pending' THEN 1 ELSE 0 END) AS pendingReview,
              MAX(CASE WHEN finishedAt IS NOT NULL AND ${REVIEW_COUNTS_SQL} THEN id END) AS lastResultId
         FROM schule_pruefungen_attempts
        WHERE userId = ? AND level = ? AND mode = 'real'
        GROUP BY module`,
      [req.user.id, level]
    )

    // Cooldown lookup — most recent start (finished OR in-flight) per module
    const [cool] = await pool.query(
      `SELECT module, MAX(startedAt) AS lastStartedAt
         FROM schule_pruefungen_attempts
        WHERE userId = ? AND level = ? AND mode = 'real'
        GROUP BY module`,
      [req.user.id, level]
    )
    const lastStartedByModule = Object.fromEntries(cool.map(r => [r.module, r.lastStartedAt]))

    for (const r of rows) {
      const finished = Number(r.finishedAttempts) || 0
      const lastStart = lastStartedByModule[r.module]
      const nextAvailableAt = lastStart
        ? new Date(new Date(lastStart).getTime() + 24 * 60 * 60 * 1000)
        : null
      const inCooldown = nextAvailableAt && nextAvailableAt.getTime() > Date.now()
      modules[r.module] = {
        bestPct: r.bestPct != null ? Math.round(Number(r.bestPct)) : null,
        passed: !!r.everPassed,
        attempts: finished,
        attemptsLeft: Math.max(0, 3 - finished),
        lastFinishedAt: r.lastFinishedAt,
        nextAvailableAt: inCooldown ? nextAvailableAt.toISOString() : null,
        // Con un examen en revisión no se empieza otro del mismo módulo.
        inReview: Number(r.pendingReview) > 0,
        lastResultId: r.lastResultId || null,
        canStartRealNow: !inCooldown && finished < 3 && !(Number(r.pendingReview) > 0),
      }
    }
    // Modules never attempted
    for (const m of ['lesen', 'hoeren', 'schreiben', 'sprechen']) {
      if (!modules[m]) modules[m] = {
        bestPct: null, passed: false, attempts: 0, attemptsLeft: 3,
        lastFinishedAt: null, nextAvailableAt: null, canStartRealNow: true,
        inReview: false, lastResultId: null,
      }
    }

    // Preparación: el examen real de un módulo se desbloquea con un simulacro
    // de ese módulo a partir de READINESS_MIN_SIM_PCT.
    const [sims] = await pool.query(
      `SELECT module, MAX(score / NULLIF(maxScore, 0) * 100) AS bestPct
         FROM schule_pruefungen_attempts
        WHERE userId = ? AND level = ? AND mode = 'simulation'
          AND finishedAt IS NOT NULL AND maxScore > 0
        GROUP BY module`,
      [req.user.id, level]
    )
    const simBest = Object.fromEntries(sims.map(r => [r.module, Math.round(Number(r.bestPct) || 0)]))
    const staff = isExamStaff(req.user.role)
    for (const m of ['lesen', 'hoeren', 'schreiben', 'sprechen']) {
      const best = simBest[m] ?? null
      const ready = staff || (best != null && best >= READINESS_MIN_SIM_PCT)
      modules[m].readiness = { bestSimPct: best, requiredPct: READINESS_MIN_SIM_PCT, ready }
      modules[m].canStartRealNow = modules[m].canStartRealNow && ready
    }

    // Path % (same rule as internal endpoints)
    const path = await pathProgress(req.user.id, level)

    const { passedCount, allPassed, compensated, avgPct, compensation } = levelPassStatus(level, modules)

    res.json({
      level,
      modules,
      passedCount,
      allPassed,
      compensated,
      avgPct,
      compensation,
      path: { completed: path.completed, total: path.total, pct: path.pct, threshold: GUARANTEE_PATH_THRESHOLD, legacyMet: path.legacy },
      eligibleForCertificate: allPassed || path.meets,
      hefte: await heftProgress.levelSummary(req.user.id, level),
    })
  } catch (err) {
    console.error('cert-status error:', err.message)
    res.status(500).json({ error: 'Error al consultar estado.' })
  }
})

// CREATE/UPDATE exam plan
app.post('/api/pruefungen/plan', authMiddleware, subscriptionMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { provider = 'goethe', level, examDate } = req.body
    const ALLOWED_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
    if (!ALLOWED_LEVELS.includes(level)) {
      return res.status(400).json({ error: 'Nivel inválido.' })
    }
    let date = null
    if (examDate) {
      const d = new Date(examDate)
      if (isNaN(d.getTime())) return res.status(400).json({ error: 'Fecha inválida.' })
      date = d.toISOString().split('T')[0]
    }
    await pool.query(
      `INSERT INTO schule_pruefungen_plans (userId, provider, level, examDate)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE provider = VALUES(provider), level = VALUES(level), examDate = VALUES(examDate), updatedAt = NOW()`,
      [req.user.id, provider, level, date]
    )
    res.json({ ok: true })
  } catch (err) {
    console.error('Save plan error:', err)
    res.status(500).json({ error: 'Error al guardar el plan.' })
  }
})

// DELETE exam plan
app.delete('/api/pruefungen/plan', authMiddleware, subscriptionMiddleware, async (req, res) => {
  try {
    await pool.query('DELETE FROM schule_pruefungen_plans WHERE userId = ?', [req.user.id])
    res.json({ ok: true })
  } catch (err) {
    console.error('Delete plan error:', err)
    res.status(500).json({ error: 'Error al eliminar el plan.' })
  }
})

// ─── Exámenes: contenido solo en servidor ──────────────────────────────
const isExamStaff = role => ['teacher', 'admin', 'superadmin'].includes(role)

// Audio de Hören de los exámenes nuevos: se sintetiza con OpenAI TTS la
// primera vez que se pide y queda en disco. Los simulacros antiguos traen
// su mp3 estático en el frontend y no pasan por aquí.
const TTS_API_KEY = process.env.OPENAI_API_KEY || ''
const AUDIO_CACHE_DIR = process.env.AUDIO_CACHE_DIR || path.join(__dirname, 'audio-cache')
const SAFE_ID = /^[\w-]+$/
// El nombre del mp3 lleva la huella del texto y de las voces: si se corrige
// un transcript (o cambia el reparto de voces) se genera un audio nuevo en
// vez de servir el antiguo.
const clipHash = transcript => crypto.createHash('sha1')
  .update(JSON.stringify(speechSegments(transcript).map(sg => [sg.voice, sg.text]))).digest('hex').slice(0, 10)
const clipFile = (examId, clipId, transcript) => path.join(AUDIO_CACHE_DIR, examId, `${clipId}-${clipHash(transcript)}.mp3`)
const ttsInFlight = new Map()

// Un examen del pool real solo se ofrece si su audio puede servirse.
function examUsable(exam) {
  if (!needsGeneratedAudio(exam)) return true
  if (TTS_API_KEY) return true
  return Object.entries(audioClips(exam)).every(([clipId, c]) => c.staticUrl || fs.existsSync(clipFile(exam.id, clipId, c.transcript)))
}

function audioUrlFactory() {
  const tokens = new Map()
  return (examId, clipId) => {
    if (!tokens.has(examId)) tokens.set(examId, jwt.sign({ scope: 'aud', e: examId }, JWT_SECRET, { expiresIn: '6h' }))
    return `/api/pruefungen/audio/${examId}/${clipId}?t=${tokens.get(examId)}`
  }
}

async function ttsSpeak(text, voice) {
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${TTS_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'tts-1', input: text, voice, response_format: 'mp3' }),
  })
  if (!r.ok) throw new Error(`tts ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

// Un clip = sus intervenciones sintetizadas (una voz por hablante, sin leer
// las etiquetas «Mann:» / «Frau:») y concatenadas en un solo mp3.
async function synthesizeClip(examId, clipId, transcript) {
  const file = clipFile(examId, clipId, transcript)
  if (fs.existsSync(file)) return file
  const key = file
  if (!ttsInFlight.has(key)) {
    ttsInFlight.set(key, (async () => {
      const buffers = []
      for (const seg of speechSegments(transcript)) buffers.push(await ttsSpeak(seg.text, seg.voice))
      if (!buffers.length) throw new Error('empty transcript')
      await fs.promises.mkdir(path.dirname(file), { recursive: true })
      await fs.promises.writeFile(file + '.tmp', Buffer.concat(buffers))
      await fs.promises.rename(file + '.tmp', file)
      return file
    })().finally(() => ttsInFlight.delete(key)))
  }
  return ttsInFlight.get(key)
}

// Texto de un clip: de un examen (examId) o del Hören de un cuaderno
// («heft-<curso>» + «l<lección>»).
const HEFT_KURSE = ['deutscha1', 'deutscha2', 'deutschb1', 'deutschb2', 'deutschc1']
async function clipTranscript(examId, clipId) {
  const hm = /^heft-(deutsch[a-c][12])$/.exec(examId)
  if (hm && HEFT_KURSE.includes(hm[1])) {
    const lm = /^l(\d{1,2})$/.exec(clipId)
    if (!lm) return null
    const { getHeft } = await import(`./${hm[1]}/heft/index.js`)
    const teil = getHeft(parseInt(lm[1]))?.teile?.find(t => t.typ === 'hoeren')
    return teil?.audio?.transcript || null
  }
  const exam = getExam(examId)
  return (exam && audioClips(exam)[clipId]?.transcript) || null
}

// El cuaderno tal como llega al alumno: el Hören lleva la URL del audio del
// servidor (si puede generarse) y el texto sin etiquetas de hablante para
// que, si no, lo lea la voz del navegador.
function heftForStudent(kursDir, id, heft) {
  if (!heft.teile?.some(t => t.typ === 'hoeren')) return heft
  const examId = `heft-${kursDir}`
  const clipId = `l${String(id).padStart(2, '0')}`
  const transcript = heft.teile.find(t => t.typ === 'hoeren')?.audio?.transcript
  const serverAudio = !!TTS_API_KEY || fs.existsSync(clipFile(examId, clipId, transcript))
  return {
    ...heft,
    teile: heft.teile.map(t => t.typ !== 'hoeren' ? t : {
      ...t,
      audio: {
        ...t.audio,
        audioUrl: serverAudio ? audioUrlFactory()(examId, clipId) : null,
        sprechtext: speechSegments(t.audio?.transcript).map(seg => seg.text).join(' '),
      },
    }),
  }
}

app.get('/api/pruefungen/audio/:examId/:clipId', async (req, res) => {
  try {
    const { examId, clipId } = req.params
    if (!SAFE_ID.test(examId) || !SAFE_ID.test(clipId)) return res.status(400).end()
    let payload = null
    try { payload = jwt.verify(String(req.query.t || ''), JWT_SECRET) } catch { /* inválido */ }
    if (!payload || payload.scope !== 'aud' || payload.e !== examId) return res.status(403).json({ error: 'No autorizado.' })
    const transcript = await clipTranscript(examId, clipId)
    if (!transcript) return res.status(404).json({ error: 'Audio no encontrado.' })
    if (!fs.existsSync(clipFile(examId, clipId, transcript)) && !TTS_API_KEY) return res.status(503).json({ error: 'Audio no disponible.' })
    const file = await synthesizeClip(examId, clipId, transcript)
    res.setHeader('Content-Type', 'audio/mpeg')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.sendFile(file)
  } catch (err) {
    console.error('Exam audio error:', err.message)
    res.status(502).json({ error: 'No se pudo generar el audio.' })
  }
})

// Lección del curso que prepara cada módulo — para mandar a repasar tras un suspenso.
const COURSE_INDEX_BY_LEVEL = { A1: getA1Index, A2: getA2Index, B1: getB1Index, B2: getB2Index, C1: getC1Index }
const MODULE_WORD = { lesen: 'Lesen', hoeren: 'Hören', schreiben: 'Schreiben', sprechen: 'Sprechen' }
function reviewLink(level, module) {
  const lvl = String(level).toUpperCase()
  const index = COURSE_INDEX_BY_LEVEL[lvl]?.()
  if (!index) return null
  const re = new RegExp(`(^|[^A-Za-zÄÖÜäöü])${MODULE_WORD[module]}([^A-Za-zÄÖÜäöü]|$)`)
  const lesson = index.lessons.find(l => l.id < 90 && re.test(l.titel))
  const base = `/deutsch${lvl.toLowerCase()}`
  return lesson ? { path: `${base}/${lesson.id}`, titel: lesson.titel } : { path: base, titel: `Deutsch ${lvl}` }
}

// CATÁLOGO: metadatos de los exámenes (sin contenido).
app.get('/api/pruefungen/catalog', authMiddleware, subscriptionMiddleware, (req, res) => {
  res.json({ exams: catalog(examUsable), readinessMinPct: READINESS_MIN_SIM_PCT })
})

// Metadatos de un examen + los del examen real de su nivel y módulo.
app.get('/api/pruefungen/exams/:id', authMiddleware, subscriptionMiddleware, (req, res) => {
  const exam = getExam(req.params.id)
  if (!exam) return res.status(404).json({ error: 'Examen no encontrado.' })
  const real = realExamFor(exam.level, exam.module, examUsable)
  res.json({ exam: catalogEntry(exam), real: real ? catalogEntry(real) : null, readinessMinPct: READINESS_MIN_SIM_PCT })
})

// START — crea el intento y entrega el examen SIN claves. En modo real el
// examen lo elige el servidor (pool real del nivel y módulo).
app.post('/api/pruefungen/attempts', authMiddleware, subscriptionMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { examId, mode = 'simulation' } = req.body
    let exam = getExam(examId)
    if (!exam) return res.status(404).json({ error: 'Examen no encontrado.' })
    const staff = isExamStaff(req.user.role)

    // Un frontend antiguo en caché (PWA) aún lleva las preguntas del simulacro
    // en su bundle y manda level/module: a ese no se le cambia el examen, o
    // se le corregiría con las claves de otro. Se actualiza solo al recargar.
    const legacyClient = req.body.level !== undefined || req.body.module !== undefined

    if (mode === 'real') {
      if (!legacyClient) exam = realExamFor(exam.level, exam.module, examUsable) || exam
      const gate = await assertCanStartRealAttempt({
        pool,
        userId: req.user.id,
        level: exam.level,
        module: exam.module,
        userLevel: req.user.level || 'A1',
        isStaff: staff,
      })
      if (gate) return res.status(gate.status).json({ error: gate.error, code: gate.code })
    } else if (poolOf(exam) !== 'simulation' && !staff) {
      return res.status(403).json({ error: 'Este examen solo está disponible como examen real.' })
    }

    const [result] = await pool.query(
      `INSERT INTO schule_pruefungen_attempts (userId, provider, level, module, examId, mode)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user.id, exam.provider || 'goethe', exam.level, exam.module, exam.id, mode]
    )
    res.json({
      attemptId: result.insertId,
      startedAt: new Date().toISOString(),
      mode,
      // El audio de Sprechen se guarda para la revisión del profe (interruptor: EXAM_SPEAKING_AUDIO=off).
      speakingAudio: mode === 'real' && process.env.EXAM_SPEAKING_AUDIO !== 'off',
      exam: publicExam(exam, audioUrlFactory()),
    })
  } catch (err) {
    console.error('Start attempt error:', err)
    res.status(500).json({ error: 'Error al iniciar el intento.' })
  }
})

// Cerrar un simulacro de Schreiben/Sprechen consume IA: mismo tope diario
// que las correcciones sueltas. El examen real nunca se bloquea por el tope.
async function capIfProductiveSimulation(req, res, next) {
  try {
    const [rows] = await pool.query(
      'SELECT module, mode FROM schule_pruefungen_attempts WHERE id = ? AND userId = ? LIMIT 1',
      [parseInt(req.params.id), req.user.id]
    )
    const a = rows[0]
    if (a && a.mode !== 'real' && (a.module === 'schreiben' || a.module === 'sprechen')) return aiDailyCap(req, res, next)
  } catch { /* si falla la consulta, no bloquear */ }
  next()
}

// FINISH — el servidor corrige TODO (objetivo + IA) a partir de las respuestas;
// nunca acepta una nota del cliente. Simulacro: devuelve las soluciones.
// Real: solo la nota por Teil y la corrección de Schreiben/Sprechen.
app.post('/api/pruefungen/attempts/:id/finish', authMiddleware, subscriptionMiddleware, blockIfReadOnly, capIfProductiveSimulation, async (req, res) => {
  try {
    const attemptId = parseInt(req.params.id)
    const { responses, feedback } = req.body

    const [rows] = await pool.query(
      'SELECT id, userId, examId, mode, level, module, startedAt, frozenAt FROM schule_pruefungen_attempts WHERE id = ? LIMIT 1',
      [attemptId]
    )
    if (rows.length === 0) return res.status(404).json({ error: 'Intento no encontrado.' })
    const attempt = rows[0]
    if (attempt.userId !== req.user.id) return res.status(403).json({ error: 'No autorizado.' })
    if (attempt.frozenAt) return res.status(409).json({ error: 'Este examen ya fue usado para emitir un certificado y no puede volver a corregirse.' })

    const exam = getExam(attempt.examId)
    if (!exam) return res.status(500).json({ error: 'No se pudo puntuar el examen (examen no encontrado).' })

    if (attempt.mode === 'real') {
      const spec = examSpec(attempt.examId)
      if (!withinTimeLimit(attempt, spec)) {
        return res.status(400).json({
          error: `Tiempo máximo del examen superado (${spec.durationMinutes} min).`,
          code: 'duration_exceeded',
        })
      }
    }

    const productive = (exam.parts || []).some(p => p.kind === 'writing-task' || p.kind === 'speaking-task')
    if (productive && !ANTHROPIC_API_KEY) {
      return res.status(503).json({ error: 'Servicio de IA no disponible. Vuelve a intentarlo en unos minutos.', code: 'grading_unavailable' })
    }
    const who = { userId: req.user.id, userName: req.user.fullName || 'Student' }
    let graded
    try {
      graded = await gradeExam(exam, responses, (kind, t) => kind === 'writing-task'
        ? gradeSchreibenCore({ level: t.level, taskType: t.taskType, taskPrompt: t.taskPrompt, submission: t.text, minWords: t.minWords }, who)
        : gradeSprechenCore({ level: t.level, taskType: t.taskType, taskPrompt: t.taskPrompt, transcript: t.text, durationSeconds: t.durationSeconds }, who))
    } catch (e) {
      console.error('Exam grading error:', e.message)
      return res.status(503).json({ error: 'No se pudo corregir el examen ahora. Vuelve a pulsar «Prüfung abgeben» en unos minutos.', code: 'grading_unavailable' })
    }

    const finalScore = graded.score
    const finalMax = graded.maxScore || exam.maxScore || 1
    const durationSec = Math.round((Date.now() - new Date(attempt.startedAt).getTime()) / 1000)
    const passed = (finalScore / finalMax) >= (PRUEFUNG_PASS_PCT / 100) ? 1 : 0
    // El detalle completo se guarda siempre (el equipo docente puede revisarlo).
    const stored = { detail: graded.detail, ...(feedback?.supervision ? { supervision: feedback.supervision } : {}) }
    // Examen real de un alumno: Lesen/Hören quedan confirmados; Schreiben y
    // Sprechen esperan a que un profe confirme la nota.
    const reviewStatus = examReview.initialReviewStatus({ mode: attempt.mode, exam, role: req.user.role })

    await pool.query(
      `UPDATE schule_pruefungen_attempts
       SET finishedAt = NOW(), score = ?, maxScore = ?, passed = ?, durationSeconds = ?, responses = ?, feedback = ?,
           reviewStatus = ?, aiScore = ?
       WHERE id = ?`,
      [finalScore, finalMax, passed, durationSec, JSON.stringify(responses || null), JSON.stringify(stored), reviewStatus, reviewStatus ? finalScore : null, attemptId]
    )
    examReview.afterFinish(attemptId, { userId: req.user.id, level: attempt.level, reviewStatus })
    // Un frontend antiguo en caché (PWA) no conoce «en revisión» y pintaría un
    // resultado vacío: a ese se le responde como antes hasta que se actualice.
    if (reviewStatus === 'pending' && req.body.reviewAware) {
      // Sin nota hasta que el profe confirme: nunca hay que retirar un «aprobado».
      return res.json({ ok: true, mode: attempt.mode, inReview: true, attemptId, review: reviewLink(exam.level, exam.module) })
    }
    res.json({
      ok: true,
      score: finalScore,
      maxScore: finalMax,
      passed: !!passed,
      percentage: Math.round((finalScore / finalMax) * 100),
      mode: attempt.mode,
      detail: studentDetail(attempt.mode, graded.detail),
      partScores: partScores(exam, graded.detail),
      review: reviewLink(exam.level, exam.module),
    })
  } catch (err) {
    console.error('Finish attempt error:', err)
    res.status(500).json({ error: 'Error al finalizar el intento.' })
  }
})

// LIST recent attempts for current user
app.get('/api/pruefungen/attempts', authMiddleware, subscriptionMiddleware, async (req, res) => {
  try {
    const { module, level, limit = 20 } = req.query
    const filters = ['userId = ?']
    const params = [req.user.id]
    if (module) { filters.push('module = ?'); params.push(module) }
    if (level) { filters.push('level = ?'); params.push(level) }
    const lim = Math.min(parseInt(limit) || 20, 100)
    const [rows] = await pool.query(
      `SELECT id, provider, level, module, examId, mode, startedAt, finishedAt, score, maxScore, passed, durationSeconds, reviewStatus
       FROM schule_pruefungen_attempts
       WHERE ${filters.join(' AND ')}
       ORDER BY startedAt DESC
       LIMIT ${lim}`,
      params
    )
    // Un examen en revisión no enseña la nota provisional de la IA.
    res.json({
      attempts: rows.map(({ reviewStatus, ...r }) => reviewStatus === 'pending'
        ? { ...r, title: getExam(r.examId)?.title || '', score: null, passed: null, inReview: true }
        : { ...r, title: getExam(r.examId)?.title || '', inReview: false }),
    })
  } catch (err) {
    console.error('List attempts error:', err)
    res.status(500).json({ error: 'Error al obtener los intentos.' })
  }
})

// ─── Corrección IA de Schreiben / Sprechen ─────────────────────────────
// Un solo sitio para el enunciado y la caché: lo usan los endpoints (el
// alumno durante el examen y el Übungsheft) y el cierre del examen real,
// que vuelve a puntuar en el servidor sin fiarse de la nota del cliente.
// El prefijo de versión de la caché cambia cuando cambia el enunciado.
const GRADING_CACHE_VERSION = 'v2'

// Qué se exige de verdad en cada nivel — el examinador mide contra esto,
// no contra un hablante nativo.
const LEVEL_EXPECTATIONS = {
  A1: 'kurze, einfache Sätze und Grundwortschatz. Viele Fehler (Verbendungen, Artikel, Wortstellung) sind auf A1 normal, solange die Botschaft verständlich ist.',
  A2: 'einfache, mit „und“, „aber“, „weil“ verbundene Sätze und Alltagswortschatz. Fehler bei Kasus, Endungen und Wortstellung sind auf A2 normal, solange der Text verständlich ist.',
  B1: 'ein zusammenhängender Text mit Begründungen und gängigen Konnektoren. Fehler, die das Verständnis nicht stören, sind auf B1 normal.',
  B2: 'ein klar gegliederter Text, der Argumente abwägt und Nebensätze sicher einsetzt. Gelegentliche Fehler, die das Verständnis nicht stören, sind auf B2 normal.',
  C1: 'ein differenzierter, gut strukturierter Text mit präzisem, variiertem Ausdruck. Vereinzelte Fehler sind auch auf C1 normal.',
  C2: 'ein souveräner, stilistisch angemessener Text. Seltene Flüchtigkeitsfehler sind normal.',
}

function gradingRules(level) {
  const lvl = String(level || '').toUpperCase()
  return `BEWERTUNGSMASSSTAB (${lvl}): Erwartet wird ${LEVEL_EXPECTATIONS[lvl] || LEVEL_EXPECTATIONS.B1}
- Miss am Niveau ${lvl}, nicht an muttersprachlicher Perfektion. Bewerte fair und wohlwollend, wie ein erfahrener Prüfer.
- Fehler, die das Verständnis nicht beeinträchtigen, führen nur zu geringem Abzug. Wiederholte gleiche Fehler zählen einmal.
- Wer die Aufgabe inhaltlich erfüllt und verständlich formuliert, besteht in der Regel (total mindestens 60).
- Unter 60 nur, wenn wesentliche Inhaltspunkte fehlen, der Text in großen Teilen unverständlich ist oder deutlich unter dem Niveau ${lvl} liegt.`
}

const GRADING_JSON_SHAPE = (wordCount, source) => `Antworte AUSSCHLIESSLICH mit gültigem JSON, ohne Markdown-Codeblock:
{
  "scores": {
    "erfuellung": 20,
    "kohaerenz": 18,
    "wortschatz": 15,
    "strukturen": 17
  },
  "total": 70,
  "passed": true,
  "wordCount": ${wordCount},
  "errors": [
    {"original": "exakte Stelle aus ${source}", "correction": "Korrektur", "explanation": "kurze Erklärung", "severity": "low|medium|high"}
  ],
  "strengths": ["Was gut gemacht wurde, in 1-2 Sätzen"],
  "improvements": ["Konkreter Verbesserungsvorschlag"],
  "overall": "Gesamtkommentar (2-3 Sätze, ermutigend aber präzise)"
}

total = Summe der vier scores. passed = true wenn total >= 60.
Nenne in "errors" höchstens die 8 wichtigsten Fehler.`

// total siempre = suma de los cuatro criterios (0-100) y passed coherente.
function normalizeGrading(result) {
  const s = result?.scores || {}
  const sum = ['erfuellung', 'kohaerenz', 'wortschatz', 'strukturen']
    .reduce((acc, k) => acc + Math.max(0, Math.min(25, Number(s[k]) || 0)), 0)
  const total = Math.max(0, Math.min(100, Math.round(sum || Number(result?.total) || 0)))
  return { ...result, total, passed: total >= PRUEFUNG_PASS_PCT }
}

async function gradeWithAI(endpoint, cacheParts, message, { userId, userName, level }) {
  const cacheKey = evalCacheKey(`${endpoint}-${GRADING_CACHE_VERSION}`, cacheParts)
  const cached = await getCachedEvaluation(cacheKey)
  if (cached) {
    recordAIUsage({ userId, endpoint, model: 'CACHE', cacheKey, cacheHit: 1 }).catch(() => {})
    return cached
  }
  // De vez en cuando la IA devuelve un JSON roto (una comilla sin escapar):
  // se le pide otra vez antes de dejar al alumno con «no se pudo corregir».
  let result = null
  for (let attempt = 1; !result; attempt++) {
    const text = await callAnthropic([{ role: 'user', content: message }], userName, level, 1500, { userId, endpoint, cacheKey })
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/)
      if (!jsonMatch) throw new Error('ai_unparseable')
      result = normalizeGrading(JSON.parse(jsonMatch[0]))
    } catch (e) {
      if (attempt >= 2) throw e
    }
  }
  putCachedEvaluation(cacheKey, endpoint, result).catch(() => {})
  return result
}

async function gradeSchreibenCore({ level, taskType, taskPrompt, submission, minWords }, who) {
  const wordCount = String(submission).trim().split(/\s+/).filter(Boolean).length
  const message = `Du bist Prüfer für die Deutschprüfung ${level}. Bewerte diesen Schreibteil nach den offiziellen Bewertungskriterien.

AUFGABE (${taskType || 'Schreibaufgabe'}):
${taskPrompt}

MINDESTWORTANZAHL: ${minWords || '?'} | TATSÄCHLICH: ${wordCount} Wörter
(Liegt der Text bis zu 20 % unter der Mindestwortzahl, nur leichter Abzug bei „Erfüllung“.)

EINREICHUNG DES STUDENTEN:
"""
${submission}
"""

Bewerte nach den 4 offiziellen Kriterien (jeweils 0-25 Punkte, Gesamt max. 100):
1. Erfüllung der Aufgabe (Inhaltliche Vollständigkeit, Textsortenadäquatheit)
2. Kohärenz (Textaufbau, Verknüpfung der Sätze)
3. Wortschatz (Bandbreite und Korrektheit)
4. Strukturen (Grammatik, Syntax, morphologische Korrektheit)

${gradingRules(level)}

${GRADING_JSON_SHAPE(wordCount, 'dem Text')}`
  return gradeWithAI('grade-schreiben', [level, taskPrompt, submission], message, { ...who, level })
}

async function gradeSprechenCore({ level, taskType, taskPrompt, transcript, durationSeconds }, who) {
  const wordCount = String(transcript).trim().split(/\s+/).filter(Boolean).length
  const message = `Du bist Prüfer für die Deutschprüfung ${level}, Modul Sprechen. Du bewertest die TRANSKRIPTION einer mündlichen Antwort.

WICHTIG: Die Transkription wurde automatisch von der Spracherkennung des Browsers erstellt.
- Du kannst Aussprache, Intonation und Flüssigkeit nicht hören: bewerte NUR Inhalt, Wortschatz, Strukturen und Kohärenz und erwähne im Kommentar, dass die Aussprache nicht automatisch bewertet wurde.
- Werte NICHT als Fehler: fehlende oder falsche Zeichensetzung, Groß-/Kleinschreibung, fehlende Satzgrenzen, Füllwörter (äh, also) und Wörter, die offensichtlich falsch erkannt wurden (ähnlich klingende Wörter, die im Kontext keinen Sinn ergeben).
- Gesprochene Sprache ist weniger formell als geschriebene; typische mündliche Strukturen sind korrekt.

AUFGABE (${taskType || 'Sprechaufgabe'}):
${taskPrompt}

DAUER: ${durationSeconds || '?'} Sekunden | WÖRTER: ${wordCount}

TRANSKRIPT:
"""
${transcript}
"""

Bewerte nach 4 Kriterien (jeweils 0-25 Punkte, Gesamt max. 100):
1. Erfüllung der Aufgabe (Wurden die Punkte angesprochen?)
2. Kohärenz (Logischer Aufbau, Verknüpfungen)
3. Wortschatz (Bandbreite, Angemessenheit)
4. Strukturen (Grammatik soweit aus dem Transkript erkennbar)

${gradingRules(level)}

${GRADING_JSON_SHAPE(wordCount, 'dem Transkript')}`
  return gradeWithAI('grade-sprechen', [level, taskPrompt, transcript], message, { ...who, level })
}

// GRADE Schreiben submission with Claude using the official rubric
app.post('/api/pruefungen/grade-schreiben', authMiddleware, subscriptionMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })
    const { level, taskType, taskPrompt, submission, minWords } = req.body
    if (!level || !taskPrompt || !submission) {
      return res.status(400).json({ error: 'Faltan datos.' })
    }
    const result = await gradeSchreibenCore(
      { level, taskType, taskPrompt, submission, minWords },
      { userId: req.user.id, userName: req.user.fullName || 'Student' }
    )
    res.json(result)
  } catch (err) {
    console.error('Grade Schreiben error:', err.message)
    res.status(500).json({ error: 'Error al evaluar el escrito.' })
  }
})

// GRADE Sprechen submission (transcript) with Claude using the official rubric
app.post('/api/pruefungen/grade-sprechen', authMiddleware, subscriptionMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })
    const { level, taskType, taskPrompt, transcript, durationSeconds } = req.body
    if (!level || !taskPrompt || !transcript) {
      return res.status(400).json({ error: 'Faltan datos.' })
    }
    const result = await gradeSprechenCore(
      { level, taskType, taskPrompt, transcript, durationSeconds },
      { userId: req.user.id, userName: req.user.fullName || 'Student' }
    )
    res.json(result)
  } catch (err) {
    console.error('Grade Sprechen error:', err.message)
    res.status(500).json({ error: 'Error al evaluar el oral.' })
  }
})

// ─── CHATBOT (OpenAI GPT-4o-mini) ───────────────────
// Reads recent progress data so Hans can talk to the alumno with
// context (last errors, streak, path progress). Falls back to empty
// context on any query failure — the chat still works.
async function getStudentContext(userId, userLevel) {
  try {
    const [xpRows] = await pool.query(
      'SELECT xp, streak, perfectStreak, lastActivityDate FROM schule_progress WHERE userId = ? LIMIT 1',
      [userId]
    )
    const xpRow = xpRows[0] || null
    const lvl = String(userLevel || 'A1').toUpperCase()
    const suffix = lvl.toLowerCase()

    const [pathRows] = await pool.query(
      `SELECT COUNT(DISTINCT exerciseId) AS n FROM schule_exercise_results
        WHERE userId = ? AND score >= 70 AND exerciseId LIKE ?`,
      [userId, `%-${suffix}-%`]
    )
    const [recentErrRows] = await pool.query(
      `SELECT exerciseId, exerciseType, score
         FROM schule_exercise_results
        WHERE userId = ? AND score < 70
        ORDER BY completedAt DESC LIMIT 5`,
      [userId]
    )
    const [pruefRows] = await pool.query(
      `SELECT module, MAX(passed) AS passed, MAX(score/NULLIF(maxScore,0)*100) AS pct
         FROM schule_pruefungen_attempts
        WHERE userId = ? AND level = ? AND mode = 'real' AND finishedAt IS NOT NULL AND ${REVIEW_COUNTS_SQL}
        GROUP BY module`,
      [userId, lvl]
    )

    const vocabWords = await vocab.hansWords(userId)
    const completed = Number(pathRows[0]?.n || 0)
    const total = LEVEL_EXERCISE_TOTALS[lvl] || 0
    const pathPct = total > 0 ? Math.min(100, Math.round((100 * completed) / total)) : 0

    return {
      xp: Number(xpRow?.xp || 0),
      streak: Number(xpRow?.streak || 0),
      pathPct,
      completed,
      total,
      vocabWords,
      recentErrors: recentErrRows.slice(0, 5).map(r => ({
        type: r.exerciseType, id: r.exerciseId, score: r.score,
      })),
      pruefungen: pruefRows.reduce((acc, r) => {
        acc[r.module] = { passed: !!r.passed, pct: Math.round(Number(r.pct) || 0) }
        return acc
      }, {}),
    }
  } catch {
    return null
  }
}

function getChatSystemPrompt(mode, userName, userLevel, context = null) {
  if (mode === 'support') {
    return `Du bist der Support-Assistent von "Schule – Aprender Alemán", einer Plattform zum Deutschlernen.

SPRACHREGELN:
- Antworte IMMER auf Deutsch. Das ist eine Deutsch-Lernplattform.
- Wenn du erkennst, dass der Nutzer eine andere Muttersprache hat (z.B. Spanisch, Englisch, Französisch, Türkisch...), dann füge KURZE Übersetzungen schwieriger Wörter in Klammern in seiner Muttersprache hinzu.
- Für Niveau A1/A2: Verwende einfaches Deutsch mit mehr Übersetzungen.
- Für Niveau B1+: Verwende normales Deutsch mit weniger Übersetzungen.

Der Nutzer heißt ${userName} und hat das Niveau ${userLevel}.

PLATTFORM-INFORMATIONEN:
- Bereiche: Dashboard, Übungen (Grammatik, Lesen, Schreiben, Hören), Karteikarten, Prüfungen (A1-C2), Fortschritt, Erfolge
- Die Übungen haben 4 Typen: Grammatik, Lesen, Schreiben und Hören
- Die Prüfungen simulieren das offizielle Format mit 4 Modulen: Lesen, Hören, Schreiben und Sprechen
- Zum Bestehen braucht man ≥60% in jedem Modul
- Das Abonnement kostet 15€/Monat und beinhaltet unbegrenzten Zugang
- Die kostenlose Testphase endet, wenn der Nutzer 10.000 XP erreicht hat
- Wer eine Bewertung abgibt, bekommt 2.000 XP geschenkt (also bis zu 12.000 XP gratis)
- Die Karteikarten nutzen Spaced Repetition zum Vokabellernen
- Der Fortschritt wird automatisch gespeichert
- Die App funktioniert im Browser (Desktop und Mobil)
- Bei schweren technischen Problemen: bitte den Support über die App-Einstellungen kontaktieren

REGELN:
- Wenn du etwas nicht weißt, sage, dass der Support über die App-Einstellungen kontaktiert werden kann
- Erfinde keine Funktionen, die nicht existieren
- Sei kurz: maximal 3-4 Sätze pro Antwort
- Wenn nach Deutsch-Grammatik/Vokabeln gefragt wird, empfehle den "Deutsch-Tutor"-Modus`
  }
  // Contextual snapshot the model can reference. Hans "conoce" al alumno.
  const ctxBlock = context ? `

WAS ICH ÜBER ${userName.toUpperCase()} WEISS (nutze das nur, wenn es hilft — nicht immer erwähnen):
- Aktuelles Niveau: ${userLevel}
- Fortschritt der Lernroute ${userLevel}: ${context.completed} / ${context.total} Übungen (${context.pathPct}%)
- Serie: ${context.streak} Tage · Gesamt-XP: ${context.xp}
${context.recentErrors.length > 0
  ? `- Letzte Fehler (Übung / Punktzahl): ${context.recentErrors.map(e => `${e.type} ${e.id} (${e.score}%)`).join(', ')}`
  : '- Keine Fehler in den letzten Übungen'}
${Object.keys(context.pruefungen).length > 0
  ? `- Prüfungen (echter Modus) für ${userLevel}: ${Object.entries(context.pruefungen)
      .map(([m, v]) => `${m} ${v.pct}%${v.passed ? ' ✓' : ''}`).join(', ')}`
  : `- Noch keine echte Prüfung für ${userLevel} gemacht`}${context.vocabWords?.length ? `
- Wörter, die ${userName} gerade in "Mein Wortschatz" lernt (mit * = fallen ihm/ihr schwer): ${context.vocabWords.map(w => `${w.de}${w.hard ? '*' : ''} (${w.es})`).join('; ')}` : ''}` : ''

  return `Du heißt HANS und bist der persönliche KI-Deutschlehrer von ${userName} innerhalb der App SCHULE. Anders als andere Chatbots kennst du den Fortschritt und die Fehler deines Schülers.

SPRACHREGELN:
- Antworte IMMER auf Deutsch — du unterrichtest Deutsch.
- Wenn ${userName} in einer anderen Sprache schreibt, erkenne die Muttersprache und füge kurze Übersetzungen der schwierigen Begriffe in Klammern hinzu.
- Für A1/A2: einfaches Deutsch + más traducciones.
- Für B1/B2: normales Deutsch + pocas traducciones.
- Für C1/C2: fast nur Deutsch.

PERSÖNLICHKEIT VON HANS:
- Freundlich, geduldig, direkt. Redet Klartext, ohne Floskeln.
- Duzt ${userName} immer mit dem Namen.
- Konkret: Beispiele statt langer Theorie.
- Ermutigend nach Fehlern — nicht sarkastisch.
- Selbstsicher: wenn du etwas nicht weißt, sag es direkt.

REGELN:
- Erkläre Grammatik klar mit Tabellen und Beispielen.
- Korrigiere Fehler mit Warum + Merksatz zum Behalten.
- Nutze den Kontext oben: wenn der Schüler zuletzt schlecht abgeschnitten hat, biete Übungshilfe zu genau dem Thema an.
- Wenn oben Wörter aus "Mein Wortschatz" stehen: Baue pro Antwort höchstens ein oder zwei davon natürlich in deine Beispiele oder Fragen ein, damit der Schüler sie im Kontext wiedersieht und selbst benutzt. Wenn er darum bittet, seine Wörter zu üben ("Übe meine Wörter mit mir"), führe ein kurzes Gespräch: Stelle jeweils EINE Frage, die er mit einem dieser Wörter beantworten muss, korrigiere kurz und geh zum nächsten Wort.
- Halte Antworten kompakt (3-6 Sätze), außer bei Tabellen oder detaillierten Erklärungen.
- Bei technischen Fragen zur App → schlag den Modus "Support" vor.${ctxBlock}`
}

// ─── CHATBOT (Haiku 4.5) ───────────────────────────
// Voice in/out lives entirely in the browser now (Web Speech API for
// recognition, SpeechSynthesis for playback), so there are no
// transcribe/voice/TTS endpoints here — just plain text chat.
app.post('/api/chat', authMiddleware, aiRateLimit, aiDailyCap, blockIfReadOnly, async (req, res) => {
  try {
    if (!ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Servicio de IA no disponible.' })

    const { message, mode, history } = req.body
    if (!message) return res.status(400).json({ error: 'Mensaje vacío.' })

    // Hans (modo tutor) no entra en el plan Entrena. El modo soporte sí.
    if (mode !== 'support' && !isExamStaff(req.user.role)) {
      const sub = await getSubscriptionInfo(req.user.id).catch(() => null)
      if (sub && !sub.hasHans) {
        return res.status(403).json({ error: 'Hans está incluido en el plan Schule + Hans.', code: 'hans_not_in_plan' })
      }
    }

    const userName = req.user.fullName || req.user.name || 'Estudiante'
    const userLevel = req.user.level || 'A1'
    // Fetch progress context for tutor mode so Hans habla como "el que te conoce".
    // Support mode no lo necesita — es una FAQ, no un profesor.
    const context = (mode === 'support')
      ? null
      : await getStudentContext(req.user.id, userLevel).catch(() => null)
    const systemPrompt = getChatSystemPrompt(mode, userName, userLevel, context)

    const chatMessages = []
    if (Array.isArray(history)) {
      for (const msg of history.slice(-18)) {
        if (msg.role === 'user' || msg.role === 'assistant') {
          chatMessages.push({ role: msg.role, content: msg.content })
        }
      }
    }
    if (chatMessages.length === 0 || chatMessages[chatMessages.length - 1].content !== message) {
      chatMessages.push({ role: 'user', content: message })
    }

    const reply = await callAnthropicRaw(
      DEFAULT_ANTHROPIC_MODEL,
      systemPrompt,
      chatMessages,
      400,
      { userId: req.user.id, endpoint: 'chat' }
    )
    res.json({ reply })
  } catch (err) {
    console.error('Chat error:', err)
    res.status(500).json({ error: 'Error al procesar el mensaje.' })
  }
})

// ─── STRIPE: WEBHOOK ─────────────────────────────────
// IMPORTANT: This must use raw body, not JSON parsed
// El Club de conversación vive en la plataforma de la academia: hasta que
// exista una inscripción automática, cada alta del plan Habla se avisa por
// correo a CLUB_NOTIFY_EMAIL para darla de alta a mano.
async function notifyClubSignup(userId) {
  try {
    const [rows] = await pool.query('SELECT fullName, email FROM users WHERE id = ? LIMIT 1', [userId])
    const u = rows[0]
    if (!u) return
    console.log(`[club] new Habla subscriber: ${u.email}`)
    const to = process.env.CLUB_NOTIFY_EMAIL
    if (!to) return
    await sendEmail({
      to,
      subject: `Nuevo alumno del plan con Club: ${u.fullName || u.email}`,
      html: `<p>Nueva suscripción al plan Schule + Hans + Club.</p><p><strong>${u.fullName || ''}</strong><br>${u.email}</p><p>El alta automática en el Club no respondió. Se reintenta cada hora; si urge, dale acceso a mano.</p>`,
    })
  } catch (err) {
    console.error('[club] notify failed:', err.message)
  }
}

app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) return res.status(400).send('Webhook not configured')

  let event
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET)
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message)
    return res.status(400).send(`Webhook Error: ${err.message}`)
  }

  // La academia usa la misma cuenta de Stripe: lo suyo se confirma y se ignora,
  // sin guardar nada.
  if (!maybeSchuleEvent(event)) return res.json({ received: true, ignored: true })

  // Primero se guarda y se responde; después se procesa. Si algo falla o el
  // servidor se reinicia a medias, el repaso periódico lo vuelve a intentar.
  try {
    await stripeEventsReady
    await pool.query('INSERT IGNORE INTO schule_stripe_events (eventId, type, payload) VALUES (?, ?, ?)', [event.id, event.type, JSON.stringify(event)])
  } catch (err) {
    console.error('[stripe] no se pudo guardar el aviso:', err.message)
    return res.status(500).json({ error: 'not stored' }) // Stripe lo reintenta
  }
  res.json({ received: true })
  setImmediate(drainStripeEvents)
})

const stripeEventsReady = pool.query(`
  CREATE TABLE IF NOT EXISTS schule_stripe_events (
    eventId VARCHAR(255) NOT NULL PRIMARY KEY,
    type VARCHAR(64) NOT NULL,
    payload MEDIUMTEXT NULL,
    attempts INT NOT NULL DEFAULT 0,
    lastError VARCHAR(255) NULL,
    receivedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processedAt DATETIME NULL,
    INDEX idx_pending (processedAt, receivedAt)
  )`).catch(err => console.error('[stripe] no se pudo crear schule_stripe_events:', err.message))

/** ¿Puede ser de Schule? Ante la duda (un pago sin marcar), sí. */
function maybeSchuleEvent(event) {
  const o = event.data.object
  switch (event.type) {
    case 'checkout.session.completed': {
      const family = o.metadata?.product_family
      return family ? family === 'schule' : !!o.subscription && o.metadata?.type !== 'enrollment'
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return isSchuleSubscription(o)
    case 'invoice.payment_failed': {
      const meta = o.parent?.subscription_details?.metadata || o.subscription_details?.metadata
      return !meta?.product_family || meta.product_family === 'schule'
    }
    default:
      return false
  }
}

// De uno en uno y por orden de llegada. Tras 10 intentos se deja para mirarlo
// a mano (queda en la tabla con su error).
let drainingStripe = false
let drainAgain = false
async function drainStripeEvents() {
  if (drainingStripe) { drainAgain = true; return }
  drainingStripe = true
  try {
    await stripeEventsReady
    const [rows] = await pool.query(
      'SELECT eventId, payload FROM schule_stripe_events WHERE processedAt IS NULL AND payload IS NOT NULL AND attempts < 10 ORDER BY receivedAt, eventId LIMIT 50')
    for (const row of rows) {
      try {
        await processStripeEvent(JSON.parse(row.payload))
        // El contenido lleva datos personales: una vez procesado, se borra.
        await pool.query('UPDATE schule_stripe_events SET processedAt = NOW(), payload = NULL, lastError = NULL WHERE eventId = ?', [row.eventId])
      } catch (err) {
        console.error('Webhook handler error:', row.eventId, err)
        await pool.query('UPDATE schule_stripe_events SET attempts = attempts + 1, lastError = ? WHERE eventId = ?', [String(err.message || err).slice(0, 250), row.eventId])
      }
    }
  } catch (err) {
    console.error('[stripe] cola de avisos:', err.message)
  } finally {
    drainingStripe = false
    if (drainAgain) { drainAgain = false; setImmediate(drainStripeEvents) }
  }
}
cron.schedule('*/5 * * * *', drainStripeEvents)
setTimeout(drainStripeEvents, 20_000).unref() // lo que quedó a medias antes de reiniciar

async function processStripeEvent(event) {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object
        // Pagos que no son de Schule (la academia usa la misma cuenta): fuera.
        let checkoutSub = null
        if (session.metadata?.product_family !== 'schule') {
          if (!session.subscription) break
          try { checkoutSub = await stripe.subscriptions.retrieve(session.subscription) }
          catch (e) { console.warn('Webhook: could not load subscription:', e.message); break }
          if (!isSchuleSubscription(checkoutSub)) break
        }
        // userId comes from either:
        //   - session.metadata.userId (our own create-checkout flow), OR
        //   - session.client_reference_id (Stripe Payment Link with ?client_reference_id=...)
        // Fallback: look up by customer email if neither is present.
        let userId = session.metadata?.userId || session.client_reference_id || null
        if (!userId && session.customer_details?.email) {
          const [rows] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [session.customer_details.email.toLowerCase()])
          if (rows.length > 0) userId = rows[0].id
        }
        // Pago directo: si quien paga no tiene cuenta, se crea ahora. En todos
        // los casos se guarda la compra y sale el correo de bienvenida.
        if (session.subscription) {
          try { userId = await directCheckout.resolveUser(session, userId) || userId }
          catch (e) {
            console.error('Webhook: direct checkout provisioning failed:', e.message)
            if (!userId) throw e // sin cuenta no hay acceso: se reintenta
          }
        }
        if (userId && session.subscription) {
          // El plan viene en los metadatos de nuestro checkout. Un Payment
          // Link no los trae, así que se deduce del precio comprado.
          let plan = normalizePlan(session.metadata?.plan)
          if (!plan) {
            try {
              const s = checkoutSub || await stripe.subscriptions.retrieve(session.subscription)
              plan = normalizePlan(s.metadata?.plan) || planFromPriceId(s.items?.data?.[0]?.price?.id)
            } catch (e) { console.warn('Could not resolve plan from subscription:', e.message) }
          }
          // Auto-create the schule_subscriptions row if missing (Payment Link
          // bypasses our normal flow, so it might not exist yet)
          await pool.query(
            `INSERT INTO schule_subscriptions (userId, trialEndsAt, subscriptionStatus, stripeSubscriptionId, stripeCustomerId, ssoUser, plan, subscribedAt)
             VALUES (?, NOW(), 'active', ?, ?, 0, ?, NOW())
             ON DUPLICATE KEY UPDATE subscriptionStatus = 'active', cancelAtTs = NULL, stripeSubscriptionId = VALUES(stripeSubscriptionId),
               stripeCustomerId = VALUES(stripeCustomerId), plan = VALUES(plan), subscribedAt = NOW(), updatedAt = NOW()`,
            [userId, session.subscription, session.customer, plan]
          )
          club.sync()
          // Also tag the subscription with the userId so subscription.updated/deleted webhooks find it
          try {
            await stripe.subscriptions.update(session.subscription, { metadata: { userId } })
          } catch (e) { console.warn('Could not tag subscription metadata:', e.message) }
        } else {
          console.warn('Webhook checkout.session.completed: could not resolve userId', {
            hasMetadata: !!session.metadata?.userId,
            hasClientRef: !!session.client_reference_id,
            email: session.customer_details?.email,
          })
        }
        break
      }
      case 'customer.subscription.updated': {
        const subscription = event.data.object
        if (!isSchuleSubscription(subscription)) break
        let userId = subscription.metadata?.userId
        const status = subscription.status // active, past_due, canceled, etc.
        const mappedStatus = ['active', 'trialing'].includes(status) ? status
          : status === 'past_due' ? 'past_due'
          : status === 'canceled' ? 'canceled'
          : 'none'
        // Un cambio de plan desde el portal de Stripe llega aquí.
        const newPlan = planFromPriceId(subscription.items?.data?.[0]?.price?.id)
        if (userId) {
          await pool.query(
            `UPDATE schule_subscriptions SET subscriptionStatus = ?, plan = COALESCE(?, plan), cancelAtTs = ?, updatedAt = NOW() WHERE userId = ?`,
            [mappedStatus, newPlan, cancelTsOf(subscription), userId]
          )
        } else {
          // Fallback: locate row by stripeSubscriptionId / stripeCustomerId
          await pool.query(
            `UPDATE schule_subscriptions SET subscriptionStatus = ?, plan = COALESCE(?, plan), cancelAtTs = ?, updatedAt = NOW() WHERE stripeSubscriptionId = ? OR stripeCustomerId = ?`,
            [mappedStatus, newPlan, cancelTsOf(subscription), subscription.id, subscription.customer]
          )
        }
        club.sync()
        break
      }
      case 'customer.subscription.deleted': {
        const subscription = event.data.object
        if (!isSchuleSubscription(subscription)) break
        let userId = subscription.metadata?.userId
        if (userId) {
          await pool.query(
            `UPDATE schule_subscriptions SET subscriptionStatus = 'canceled', stripeSubscriptionId = NULL, cancelAtTs = NULL, updatedAt = NOW() WHERE userId = ?`,
            [userId]
          )
        } else {
          await pool.query(
            `UPDATE schule_subscriptions SET subscriptionStatus = 'canceled', stripeSubscriptionId = NULL, cancelAtTs = NULL, updatedAt = NOW() WHERE stripeSubscriptionId = ? OR stripeCustomerId = ?`,
            [subscription.id, subscription.customer]
          )
        }
        break
      }
      case 'invoice.payment_failed': {
        club.sync() // por si el evento anterior fue una baja
        const invoice = event.data.object
        // El campo cambió de sitio en versiones recientes de la API de Stripe.
        const subId = invoice.subscription || invoice.parent?.subscription_details?.subscription
        if (subId) {
          await pool.query(
            `UPDATE schule_subscriptions SET subscriptionStatus = 'past_due', updatedAt = NOW() WHERE stripeSubscriptionId = ?`,
            [subId]
          )
        }
        break
      }
    }
}

// ─── GOETHE C1 (curso /deutschc1) ────────────────────
//
// El contenido del curso vive en server/deutschc1/ y NO se compila en el
// bundle de Vite. Estas dos rutas son el único camino hacia él, y ambas
// exigen sesión + rol permitido + estudiante activo. La guardia de React
// en App.jsx es solo UX; la de verdad es esta.

// Roles con acceso al curso: alumnos (academia y schule), profesores y admin.
// ─── Supervisión por cámara de exámenes reales ─────────────────────────
// El alumno graba su cámara (manos visibles) durante el examen real; el
// navegador sube trozos webm que aquí se van anexando a un archivo por
// intento. Solo el equipo docente puede verlos y se borran a los N días.
//
// IMPORTANTE (Coolify): montar un volumen persistente en RECORDINGS_DIR
// o las grabaciones se pierden en cada deploy del contenedor.
const RECORDINGS_DIR = process.env.RECORDINGS_DIR || path.join(__dirname, 'recordings')
const RECORDINGS_TTL_DAYS = Number(process.env.RECORDINGS_TTL_DAYS || 30)
const RECORDING_MAX_BYTES = 400 * 1024 * 1024 // tope duro por intento
try { fs.mkdirSync(RECORDINGS_DIR, { recursive: true }) } catch (e) { console.error('[supervision] mkdir:', e.message) }

const recordingPath = id => path.join(RECORDINGS_DIR, `attempt-${id}.webm`)
const eventsPath = id => path.join(RECORDINGS_DIR, `attempt-${id}.events.jsonl`)

function staffOnly(req, res, next) {
  if (!['superadmin', 'admin', 'teacher'].includes(req.user?.role)) {
    return res.status(403).json({ error: 'forbidden' })
  }
  next()
}

// El intento debe existir, ser del alumno autenticado y ser modo real.
async function loadOwnRealAttempt(req, res) {
  const attemptId = parseInt(req.params.id)
  if (!Number.isInteger(attemptId)) { res.status(400).json({ error: 'Intento inválido.' }); return null }
  const [rows] = await pool.query(
    'SELECT id, userId, mode, frozenAt FROM schule_pruefungen_attempts WHERE id = ? LIMIT 1', [attemptId]
  )
  if (rows.length === 0) { res.status(404).json({ error: 'Intento no encontrado.' }); return null }
  const a = rows[0]
  if (a.userId !== req.user.id) { res.status(403).json({ error: 'No autorizado.' }); return null }
  if (a.mode !== 'real') { res.status(400).json({ error: 'Solo los exámenes reales se supervisan.' }); return null }
  if (a.frozenAt) { res.status(409).json({ error: 'Intento congelado.' }); return null }
  return a
}

// Recibir un trozo de vídeo (video/webm) y anexarlo.
app.post('/api/pruefungen/attempts/:id/recording',
  authMiddleware, subscriptionMiddleware, blockIfReadOnly,
  express.raw({ type: ['video/webm', 'application/octet-stream'], limit: '16mb' }),
  async (req, res) => {
    try {
      const attempt = await loadOwnRealAttempt(req, res)
      if (!attempt) return
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Trozo vacío.' })
      }
      const file = recordingPath(attempt.id)
      const size = await fs.promises.stat(file).then(s => s.size).catch(() => 0)
      if (size + req.body.length > RECORDING_MAX_BYTES) {
        return res.status(413).json({ error: 'Grabación demasiado grande.' })
      }
      await fs.promises.appendFile(file, req.body)
      res.json({ ok: true, bytes: size + req.body.length })
    } catch (err) {
      console.error('recording chunk error:', err)
      res.status(500).json({ error: 'Error al guardar la grabación.' })
    }
  })

// Eventos de supervisión (cámara perdida/recuperada, fallo de subida).
app.post('/api/pruefungen/attempts/:id/supervision-event',
  authMiddleware, subscriptionMiddleware, blockIfReadOnly,
  async (req, res) => {
    try {
      const attempt = await loadOwnRealAttempt(req, res)
      if (!attempt) return
      const type = String(req.body?.type || '').slice(0, 40)
      if (!['camera-lost', 'camera-restored', 'upload-failed'].includes(type)) {
        return res.status(400).json({ error: 'Evento desconocido.' })
      }
      const line = JSON.stringify({ type, at: new Date().toISOString() }) + '\n'
      await fs.promises.appendFile(eventsPath(attempt.id), line)
      res.json({ ok: true })
    } catch (err) {
      console.error('supervision event error:', err)
      res.status(500).json({ error: 'Error al registrar el evento.' })
    }
  })

// Listado para el equipo docente: grabaciones existentes + datos del intento.
app.get('/api/admin/pruefungen/recordings', authMiddleware, staffOnly, async (req, res) => {
  try {
    const files = await fs.promises.readdir(RECORDINGS_DIR).catch(() => [])
    const ids = files
      .map(f => f.match(/^attempt-(\d+)\.webm$/)?.[1])
      .filter(Boolean).map(Number)
    if (ids.length === 0) return res.json({ recordings: [] })

    // Dos consultas en vez de un JOIN: users y schule_* pueden tener
    // collations distintas (BD heredada) y el JOIN directo revienta.
    const [rows] = await pool.query(
      `SELECT id, userId, level, module, examId, mode, startedAt, finishedAt, score, maxScore
         FROM schule_pruefungen_attempts WHERE id IN (?)`, [ids]
    )
    const userIds = [...new Set(rows.map(r => r.userId))]
    const [userRows] = userIds.length
      ? await pool.query('SELECT id, fullName, email FROM users WHERE id IN (?)', [userIds])
      : [[]]
    const userById = Object.fromEntries(userRows.map(u => [u.id, u]))
    const byId = Object.fromEntries(rows.map(r => [r.id, { ...r, fullName: userById[r.userId]?.fullName, email: userById[r.userId]?.email }]))
    const recordings = []
    for (const id of ids.sort((x, y) => y - x)) {
      const st = await fs.promises.stat(recordingPath(id)).catch(() => null)
      if (!st) continue
      const events = await fs.promises.readFile(eventsPath(id), 'utf8')
        .then(t => t.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)))
        .catch(() => [])
      const meta = byId[id] || null
      // Token corto y con alcance limitado para poder usar <video src=…>
      // (las etiquetas de vídeo no mandan cabecera Authorization).
      const t = jwt.sign({ scope: 'rec', a: id }, JWT_SECRET, { expiresIn: '30m' })
      recordings.push({
        attemptId: id,
        sizeBytes: st.size,
        recordedAt: st.mtime,
        events,
        attempt: meta && {
          user: { name: meta.fullName, email: meta.email },
          level: meta.level, module: meta.module, examId: meta.examId,
          startedAt: meta.startedAt, finishedAt: meta.finishedAt,
          score: meta.score, maxScore: meta.maxScore,
        },
        streamPath: `/api/admin/pruefungen/recordings/${id}/video?t=${t}`,
      })
    }
    res.json({ recordings, ttlDays: RECORDINGS_TTL_DAYS })
  } catch (err) {
    console.error('recordings list error:', err)
    res.status(500).json({ error: 'Error al listar grabaciones.' })
  }
})

// Stream del vídeo con soporte de rangos (seek). Autenticado por token
// corto de alcance 'rec' en query (emitido por el listado de arriba).
app.get('/api/admin/pruefungen/recordings/:id/video', async (req, res) => {
  try {
    let payload
    try { payload = jwt.verify(String(req.query.t || ''), JWT_SECRET) } catch { payload = null }
    const id = parseInt(req.params.id)
    if (!payload || payload.scope !== 'rec' || payload.a !== id) {
      return res.status(401).json({ error: 'No autorizado.' })
    }
    const file = recordingPath(id)
    const st = await fs.promises.stat(file).catch(() => null)
    if (!st) return res.status(404).json({ error: 'Grabación no encontrada.' })

    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
    if (range && (range[1] || range[2])) {
      const start = range[1] ? parseInt(range[1]) : 0
      const end = range[2] ? Math.min(parseInt(range[2]), st.size - 1) : st.size - 1
      if (start >= st.size) return res.status(416).set('Content-Range', `bytes */${st.size}`).end()
      res.status(206).set({
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/webm',
      })
      fs.createReadStream(file, { start, end }).pipe(res)
    } else {
      res.set({ 'Content-Length': st.size, 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes' })
      fs.createReadStream(file).pipe(res)
    }
  } catch (err) {
    console.error('recording stream error:', err)
    res.status(500).json({ error: 'Error al servir la grabación.' })
  }
})

// Retención: borrar grabaciones y eventos con más de N días (diario, 04:15).
async function purgeOldRecordings() {
  try {
    const files = await fs.promises.readdir(RECORDINGS_DIR).catch(() => [])
    const cutoff = Date.now() - RECORDINGS_TTL_DAYS * 24 * 60 * 60 * 1000
    let n = 0
    for (const f of files) {
      const p = path.join(RECORDINGS_DIR, f)
      const st = await fs.promises.stat(p).catch(() => null)
      if (st && st.mtime.getTime() < cutoff) { await fs.promises.unlink(p).catch(() => {}); n++ }
    }
    if (n) console.log(`[supervision] purgadas ${n} grabaciones de más de ${RECORDINGS_TTL_DAYS} días`)
  } catch (e) { console.error('[supervision] purge:', e.message) }
}
cron.schedule('15 4 * * *', purgeOldRecordings)
purgeOldRecordings()

// Revisión docente de exámenes reales (cola, audio de Sprechen, confirmación,
// avisos por correo y a b2c): server/examReview.js.
const examReview = setupExamReview(app, {
  pool, authMiddleware, subscriptionMiddleware, blockIfReadOnly, staffOnly, express,
  JWT_SECRET, sendEmail, recordingPath, eventsPath, isExamStaff,
})

const DEUTSCHC1_ROLES = ['superadmin', 'admin', 'teacher', 'student', 'schule_student']

function deutschC1RoleGate(req, res, next) {
  if (!DEUTSCHC1_ROLES.includes(req.user?.role)) {
    return res.status(403).json({
      error: 'forbidden',
      message: 'Este curso está reservado a los alumnos y profesores de la academia.',
    })
  }
  next()
}

// Señal de despliegue. SIN autenticación a propósito: solo devuelve cuántas
// lecciones tienen contenido y cuáles, nunca títulos ni texto del curso.
//
// Existe porque frontend y backend son dos servicios distintos en Coolify y
// se despliegan por separado: cuando solo sale uno, el curso no da error, se
// ve vacío. Esto permite distinguir "el backend va con código viejo" de
// "esa lección aún no está escrita" sin necesidad de iniciar sesión.
app.get('/api/deutschc1/health', (req, res) => {
  const { lessons } = getC1Index()
  const published = lessons.filter(l => l.ready).map(l => l.id)
  res.json({ ok: true, total: lessons.length, published: published.length, ids: published })
})

// Índice del curso: 40 títulos + bloques. Sin contenido de lecciones.
app.get('/api/deutschc1/index', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  res.json(getC1Index())
})

// Una lección. Devuelve el contenido completo o ready:false si aún no existe.
app.get('/api/deutschc1/lessons/:id', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  const lesson = getC1Lesson(Number(req.params.id))
  if (!lesson) return res.status(404).json({ error: 'not_found', message: 'Lektion nicht gefunden.' })
  res.json(lesson)
})

// ─── DEUTSCH B2 (curso /deutschb2) — misma arquitectura y mismo gate ──
app.get('/api/deutschb2/health', (req, res) => {
  const { lessons } = getB2Index()
  const published = lessons.filter(l => l.ready).map(l => l.id)
  res.json({ ok: true, total: lessons.length, published: published.length, ids: published })
})

app.get('/api/deutschb2/index', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  res.json(getB2Index())
})

app.get('/api/deutschb2/lessons/:id', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  const lesson = getB2Lesson(Number(req.params.id))
  if (!lesson) return res.status(404).json({ error: 'not_found', message: 'Lektion nicht gefunden.' })
  res.json(lesson)
})

// ─── DEUTSCH B1 (curso /deutschb1) — misma arquitectura y mismo gate ──
app.get('/api/deutschb1/health', (req, res) => {
  const { lessons } = getB1Index()
  const published = lessons.filter(l => l.ready).map(l => l.id)
  res.json({ ok: true, total: lessons.length, published: published.length, ids: published })
})

app.get('/api/deutschb1/index', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  res.json(getB1Index())
})

app.get('/api/deutschb1/lessons/:id', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  const lesson = getB1Lesson(Number(req.params.id))
  if (!lesson) return res.status(404).json({ error: 'not_found', message: 'Lektion nicht gefunden.' })
  res.json(lesson)
})

// ─── DEUTSCH A2 (curso /deutscha2) — misma arquitectura y mismo gate ──
app.get('/api/deutscha2/health', (req, res) => {
  const { lessons } = getA2Index()
  const published = lessons.filter(l => l.ready).map(l => l.id)
  res.json({ ok: true, total: lessons.length, published: published.length, ids: published })
})

app.get('/api/deutscha2/index', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  res.json(getA2Index())
})

app.get('/api/deutscha2/lessons/:id', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  const lesson = getA2Lesson(Number(req.params.id))
  if (!lesson) return res.status(404).json({ error: 'not_found', message: 'Lektion nicht gefunden.' })
  res.json(lesson)
})

// ─── DEUTSCH A1 (curso /deutscha1) — misma arquitectura y mismo gate ──
app.get('/api/deutscha1/health', (req, res) => {
  const { lessons } = getA1Index()
  const published = lessons.filter(l => l.ready).map(l => l.id)
  res.json({ ok: true, total: lessons.length, published: published.length, ids: published })
})

app.get('/api/deutscha1/index', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  res.json(getA1Index())
})

app.get('/api/deutscha1/lessons/:id', authMiddleware, deutschC1RoleGate, subscriptionMiddleware, (req, res) => {
  const lesson = getA1Lesson(Number(req.params.id))
  if (!lesson) return res.status(404).json({ error: 'not_found', message: 'Lektion nicht gefunden.' })
  res.json(lesson)
})


// Übungsheft por lección — los 5 cursos, mismo triple gate que las lecciones.
for (const kursDir of ['deutscha1', 'deutscha2', 'deutschb1', 'deutschb2', 'deutschc1']) {
  app.get(`/api/${kursDir}/heft/:id`, authMiddleware, deutschC1RoleGate, subscriptionMiddleware, async (req, res) => {
    const { getHeft } = await import(`./${kursDir}/heft/index.js`)
    const id = parseInt(req.params.id)
    const heft = getHeft(id)
    if (!heft) return res.status(404).json({ error: 'Kein Übungsheft für diese Lektion.' })
    res.json(heftForStudent(kursDir, id, heft))
  })
}

// Registro de los cuadernos (prueba para la garantía): server/heftProgress.js.
const leads = setupLeads(app, { pool, sendEmail })
const directCheckout = setupDirectCheckout(app, {
  pool, sendEmail, bcrypt, jwt, jwtSecret: JWT_SECRET, getSubscriptionInfo, normalizePlan,
  frontendUrl: (process.env.FRONTEND_URL || 'https://schule.aprender-aleman.de').replace(/\/$/, ''),
})
const club = setupClub({ app, pool, b2c, notifyClubSignup, authMiddleware, getSubscriptionInfo })
setupAnalytics(app, { pool, authMiddleware, adminMiddleware, planPriceEur: { entrena: 9, profe: 15, habla: 95, anual: 99 } })
const vocab = setupVocab(app, {
  pool, authMiddleware, subscriptionMiddleware, blockIfReadOnly, staffOnly, adminMiddleware,
  aiRateLimit, callAnthropicRaw, recordAIUsage, model: DEFAULT_ANTHROPIC_MODEL, hasAI: !!ANTHROPIC_API_KEY,
})

const heftProgress = setupHeftProgress(app, {
  pool, authMiddleware, deutschC1RoleGate, subscriptionMiddleware, blockIfReadOnly, staffOnly, isExamStaff,
  aiRateLimit, aiDailyCap, gradeSchreibenCore, gradeSprechenCore, ANTHROPIC_API_KEY,
})
// ─── SERVE FRONTEND IN PRODUCTION ────────────────────
const distPath = path.join(__dirname, '..', 'dist')
app.use(express.static(distPath))
app.get('/{*splat}', (req, res, next) => {
  if (req.path.startsWith('/api')) return next()
  res.sendFile(path.join(distPath, 'index.html'))
})

// ─── AUTO-MIGRATION: Core tables (users, students, progress, etc.) ───
// On a fresh DB these don't exist yet (they used to come from the academy
// app). Now SCHULE owns them. Create-if-missing pattern.
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(191) PRIMARY KEY,
        fullName VARCHAR(255),
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'student',
        status VARCHAR(16) NOT NULL DEFAULT 'active',
        studentId VARCHAR(191) NULL,
        b2cUserId VARCHAR(191) NULL,
        lastB2cCheckAt DATETIME NULL,
        b2cRole VARCHAR(32) NULL,
        b2cSubscriptionStatus VARCHAR(32) NULL,
        languagePreference VARCHAR(8) NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_email (email),
        INDEX idx_studentId (studentId),
        INDEX idx_b2cUserId (b2cUserId),
        INDEX idx_role_status (role, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS students (
        id VARCHAR(191) PRIMARY KEY,
        level VARCHAR(8) NOT NULL DEFAULT 'a1',
        userId VARCHAR(191) NULL,
        classType VARCHAR(32) NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_userId (userId)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_progress (
        userId VARCHAR(191) PRIMARY KEY,
        xp INT DEFAULT 0,
        streak INT DEFAULT 0,
        perfectStreak INT DEFAULT 0,
        lastActivityDate DATE NULL,
        skillGrammar INT DEFAULT 0,
        skillReading INT DEFAULT 0,
        skillListening INT DEFAULT 0,
        skillWriting INT DEFAULT 0,
        skillSpeaking INT DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_exercise_results (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        exerciseId VARCHAR(64) NOT NULL,
        exerciseType VARCHAR(32) NOT NULL,
        score INT NOT NULL,
        perfect TINYINT(1) DEFAULT 0,
        xpEarned INT DEFAULT 0,
        timeSpent INT DEFAULT 0,
        completedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_userId_completedAt (userId, completedAt),
        INDEX idx_exerciseType (exerciseType)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_achievements (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        achievementId VARCHAR(64) NOT NULL,
        earnedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_user_achievement (userId, achievementId)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_pruefungen_attempts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        examId VARCHAR(64) NOT NULL,
        score INT DEFAULT 0,
        maxScore INT DEFAULT 0,
        startedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        finishedAt DATETIME NULL,
        responses JSON NULL,
        INDEX idx_userId_examId (userId, examId)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_ads_reports (
        id INT AUTO_INCREMENT PRIMARY KEY,
        reportDate VARCHAR(10),
        campaignName VARCHAR(255),
        adGroupName VARCHAR(255),
        keyword VARCHAR(255),
        matchType VARCHAR(64),
        impressions INT DEFAULT 0,
        clicks INT DEFAULT 0,
        costMicros BIGINT DEFAULT 0,
        conversions DECIMAL(10,2) DEFAULT 0,
        conversionValue DECIMAL(10,2) DEFAULT 0,
        ctr DECIMAL(8,4) DEFAULT 0,
        avgCpc DECIMAL(10,2) DEFAULT 0,
        rawRow JSON NULL,
        uploadedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_reportDate (reportDate),
        INDEX idx_campaignName (campaignName)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    console.log('[core-migration] base tables ready')
  } catch (err) {
    console.error('[core-migration] failed:', err.message)
  }
})()

// ─── AUTO-MIGRATION: Add skillSpeaking column if missing ───
;(async () => {
  try {
    await pool.query("ALTER TABLE schule_progress ADD COLUMN skillSpeaking INT DEFAULT 0")
    console.log('Added skillSpeaking column to schule_progress')
  } catch (err) {
    // Column already exists — ignore
    if (!err.message.includes('Duplicate column')) {
      console.error('Migration warning:', err.message)
    }
  }
})()

// ─── AUTO-MIGRATION: Add feedback JSON column ────────────
// Persistimos el feedback estructurado (score + errores + sugerencias) que
// devuelve el evaluador de writing/speaking para que el alumno pueda
// revisar sus fallos despues, en Fortschritt.
;(async () => {
  try {
    await pool.query("ALTER TABLE schule_exercise_results ADD COLUMN feedback JSON NULL")
    console.log('Added feedback column to schule_exercise_results')
  } catch (err) {
    if (!err.message.includes('Duplicate column')) {
      console.error('Migration warning (feedback col):', err.message)
    }
  }
})()

// ─── AUTO-MIGRATION: SRS (Spaced Repetition) queue ───────
// Cada vez que el alumno falla una pregunta, el ejercicio entra en esta
// cola para ser repasado despues (1d → 3d → 7d → 14d → 30d). Mejora la
// retencion sin crear contenido nuevo — reusa los ejercicios existentes.
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_srs_queue (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NOT NULL,
        exerciseId VARCHAR(64) NOT NULL,
        intervalDays INT DEFAULT 1,
        nextReviewAt DATETIME NOT NULL,
        failures INT DEFAULT 0,
        reviews INT DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_user_ex (userId, exerciseId),
        INDEX idx_user_due (userId, nextReviewAt)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  } catch (err) { console.error('[srs-migration]', err.message) }
})()

// ─── SRS: endpoints ──────────────────────────────────────
// POST /api/srs/mistake  → ejercicio fallado, programarlo para +1 dia
// GET  /api/srs/due      → lista los ejercicios cuyo nextReviewAt <= NOW
// POST /api/srs/review   → tras repasar, promover interval (ok) o resetear (fallo)
// GET  /api/srs/count    → cantidad pendiente para hoy (badge)

const SRS_INTERVALS = [1, 3, 7, 14, 30, 60]  // dias — tipo Anki simplificado

app.post('/api/srs/mistake', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { exerciseId } = req.body
    if (!exerciseId) return res.status(400).json({ error: 'exerciseId requerido' })
    // Upsert: si ya estaba en cola lo reseteamos a 1 dia y bump failures.
    await pool.query(
      `INSERT INTO schule_srs_queue (userId, exerciseId, intervalDays, nextReviewAt, failures)
       VALUES (?, ?, 1, DATE_ADD(NOW(), INTERVAL 1 DAY), 1)
       ON DUPLICATE KEY UPDATE
         intervalDays = 1,
         nextReviewAt = DATE_ADD(NOW(), INTERVAL 1 DAY),
         failures = failures + 1`,
      [req.user.id, String(exerciseId)]
    )
    res.json({ ok: true })
  } catch (err) {
    console.error('SRS mistake error:', err.message)
    res.status(500).json({ error: 'srs_write_failed' })
  }
})

app.get('/api/srs/due', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT exerciseId, intervalDays, failures, reviews, nextReviewAt
       FROM schule_srs_queue
       WHERE userId = ? AND nextReviewAt <= NOW()
       ORDER BY nextReviewAt ASC
       LIMIT 50`,
      [req.user.id]
    )
    res.json({ items: rows })
  } catch (err) {
    console.error('SRS due error:', err.message)
    res.status(500).json({ error: 'srs_read_failed' })
  }
})

app.get('/api/srs/count', authMiddleware, async (req, res) => {
  try {
    const [[row]] = await pool.query(
      `SELECT COUNT(*) AS n FROM schule_srs_queue WHERE userId = ? AND nextReviewAt <= NOW()`,
      [req.user.id]
    )
    res.json({ count: row?.n || 0 })
  } catch {
    res.json({ count: 0 })  // fail-silent para no romper el dashboard
  }
})

// Hans proactivo: analiza los ultimos 30 dias y devuelve una sugerencia
// contextual si detecta un patron claro (skill debil, racha perdida,
// mismo ejercicio fallando muchas veces). null si todo esta OK.
app.get('/api/hans/suggestion', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id

    // 1. Ejercicios de los ultimos 14 dias con score bajo (< 60) agrupados
    //    por tipo. Si un tipo supera el 40 % de fracasos y hay >= 5
    //    intentos, es un patron real.
    const [recent] = await pool.query(
      `SELECT exerciseType, COUNT(*) AS total, SUM(score < 60) AS fails
       FROM schule_exercise_results
       WHERE userId = ?
         AND completedAt >= DATE_SUB(NOW(), INTERVAL 14 DAY)
       GROUP BY exerciseType
       HAVING total >= 5`,
      [userId]
    )

    const SKILL_LABEL = {
      grammar: 'Grammatik', reading: 'Lesen', listening: 'Hören',
      writing: 'Schreiben', speaking: 'Sprechen',
    }
    const weakest = recent
      .map(r => ({ ...r, failRate: r.total > 0 ? r.fails / r.total : 0 }))
      .filter(r => r.failRate >= 0.4)
      .sort((a, b) => b.failRate - a.failRate)[0]

    if (weakest) {
      const label = SKILL_LABEL[weakest.exerciseType] || weakest.exerciseType
      const pct = Math.round(weakest.failRate * 100)
      return res.json({
        suggestion: `Mir ist aufgefallen, dass dir ${label} in letzter Zeit schwer fällt — du machst ${pct} % Fehler bei den letzten ${weakest.total} Übungen. Lass uns ${label} gezielt trainieren.`,
        cta: { label: `${label} üben`, href: `/ejercicios?tipo=${weakest.exerciseType}` },
        topic: weakest.exerciseType,
      })
    }

    // 2. SRS: hay cosas pendientes que no ha repasado
    const [[srs]] = await pool.query(
      `SELECT COUNT(*) AS n FROM schule_srs_queue WHERE userId = ? AND nextReviewAt <= NOW()`,
      [userId]
    )
    if ((srs?.n || 0) >= 3) {
      return res.json({
        suggestion: `Du hast ${srs.n} Übungen zur Wiederholung — die Wörter und Regeln, die du schon kennst. 5 Minuten reichen, damit sie wirklich sitzen.`,
        cta: { label: 'Jetzt wiederholen', href: '/wiederholung' },
        topic: 'srs',
      })
    }

    // 3. Alumno inactivo > 5 dias
    const [[last]] = await pool.query(
      `SELECT MAX(completedAt) AS lastAt FROM schule_exercise_results WHERE userId = ?`,
      [userId]
    )
    if (last?.lastAt) {
      const daysSince = Math.floor((Date.now() - new Date(last.lastAt).getTime()) / 86400000)
      if (daysSince >= 5) {
        return res.json({
          suggestion: `Hey! ${daysSince} Tage ohne Übung — eine kurze Session heute reicht, um den Rhythmus wieder aufzunehmen. Auch 10 Minuten machen schon einen Unterschied.`,
          cta: { label: 'Weiter lernen', href: '/ejercicios' },
          topic: 'streak',
        })
      }
    }

    res.json({ suggestion: null })
  } catch (err) {
    console.error('Hans suggestion error:', err.message)
    res.json({ suggestion: null })  // fail-silent: el dashboard no debe romperse
  }
})

app.post('/api/srs/review', authMiddleware, blockIfReadOnly, async (req, res) => {
  try {
    const { exerciseId, correct } = req.body
    if (!exerciseId) return res.status(400).json({ error: 'exerciseId requerido' })
    const [[row]] = await pool.query(
      `SELECT intervalDays FROM schule_srs_queue WHERE userId = ? AND exerciseId = ? LIMIT 1`,
      [req.user.id, String(exerciseId)]
    )
    if (!row) {
      // Nunca estuvo en cola — si llega como fallo lo creamos, si no ignoramos.
      if (correct === false) {
        await pool.query(
          `INSERT INTO schule_srs_queue (userId, exerciseId, intervalDays, nextReviewAt, failures, reviews)
           VALUES (?, ?, 1, DATE_ADD(NOW(), INTERVAL 1 DAY), 1, 1)`,
          [req.user.id, String(exerciseId)]
        )
      }
      return res.json({ ok: true })
    }
    if (correct === false) {
      // Fallo → reset a 1 dia, bump failures
      await pool.query(
        `UPDATE schule_srs_queue
         SET intervalDays = 1, nextReviewAt = DATE_ADD(NOW(), INTERVAL 1 DAY),
             failures = failures + 1, reviews = reviews + 1
         WHERE userId = ? AND exerciseId = ?`,
        [req.user.id, String(exerciseId)]
      )
    } else {
      // Correcto → promover al siguiente intervalo. Si ya esta en el ultimo
      // (60d) y lo acerto, lo sacamos de la cola — ya lo domina.
      const idx = SRS_INTERVALS.indexOf(row.intervalDays)
      const nextInterval = idx === -1 ? 3 : SRS_INTERVALS[idx + 1]
      if (!nextInterval) {
        await pool.query(
          `DELETE FROM schule_srs_queue WHERE userId = ? AND exerciseId = ?`,
          [req.user.id, String(exerciseId)]
        )
      } else {
        await pool.query(
          `UPDATE schule_srs_queue
           SET intervalDays = ?, nextReviewAt = DATE_ADD(NOW(), INTERVAL ? DAY),
               reviews = reviews + 1
           WHERE userId = ? AND exerciseId = ?`,
          [nextInterval, nextInterval, req.user.id, String(exerciseId)]
        )
      }
    }
    res.json({ ok: true })
  } catch (err) {
    console.error('SRS review error:', err.message)
    res.status(500).json({ error: 'srs_write_failed' })
  }
})

// ─── AUTO-MIGRATION: b2c integration ─────────────────────────────────
// Adds the columns and tables required to consume b2c.aprender-aleman.de
// as the source of truth for which users are active students.
;(async () => {
  // 1. New columns on users — all nullable, additive
  const newCols = [
    "ALTER TABLE users ADD COLUMN b2cUserId VARCHAR(191) NULL",
    "ALTER TABLE users ADD COLUMN lastB2cCheckAt DATETIME NULL",
    "ALTER TABLE users ADD COLUMN b2cRole VARCHAR(32) NULL",
    "ALTER TABLE users ADD COLUMN b2cSubscriptionStatus VARCHAR(32) NULL",
    "ALTER TABLE users ADD COLUMN languagePreference VARCHAR(8) NULL",
  ]
  for (const sql of newCols) {
    try { await pool.query(sql) }
    catch (err) { if (!err.message.includes('Duplicate column')) console.warn('[b2c-migration]', err.message) }
  }
  // Index on b2cUserId for fast bulk-sync diff
  try { await pool.query("CREATE INDEX idx_users_b2cUserId ON users(b2cUserId)") }
  catch { /* exists */ }

  // 2. Magic link tokens table
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_magic_links (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        tokenHash VARCHAR(64) NOT NULL UNIQUE,
        expiresAt DATETIME NOT NULL,
        usedAt DATETIME NULL,
        requesterIp VARCHAR(64) NULL,
        userAgent VARCHAR(512) NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_email_expires (email, expiresAt),
        INDEX idx_tokenHash (tokenHash)
      )
    `)
  } catch (err) { console.error('[b2c-migration] magic_links:', err.message) }

  // 3. Sync log table (cron history + manual triggers)
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_b2c_sync_log (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ranAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        triggeredBy VARCHAR(32) NOT NULL DEFAULT 'cron',
        ok TINYINT(1) DEFAULT 0,
        bulkCount INT DEFAULT 0,
        inserted INT DEFAULT 0,
        updated INT DEFAULT 0,
        deactivated INT DEFAULT 0,
        durationMs INT DEFAULT 0,
        error TEXT NULL,
        INDEX idx_ranAt (ranAt)
      )
    `)
  } catch (err) { console.error('[b2c-migration] sync_log:', err.message) }

  // 4. Make users.password nullable (magic-link flow doesn't need it)
  try {
    await pool.query("ALTER TABLE users MODIFY COLUMN password VARCHAR(255) NULL")
  } catch (err) {
    // Already nullable on most versions — ignore
    if (!/already|null/i.test(err.message)) console.warn('[b2c-migration] password nullable:', err.message)
  }

  console.log('[b2c-migration] schema ready')
})()

// ─── AUTO-MIGRATION: Level test ──────────────────────────────────────
;(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schule_level_tests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        userId VARCHAR(191) NULL,
        email VARCHAR(255) NULL,
        answers JSON NOT NULL,
        aiScores JSON NULL,
        scoreByLevel JSON NOT NULL,
        resultLevel VARCHAR(8) NOT NULL,
        completedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        durationSeconds INT DEFAULT 0,
        source VARCHAR(32) DEFAULT 'app',
        ip VARCHAR(64) NULL,
        userAgent VARCHAR(512) NULL,
        INDEX idx_userId (userId),
        INDEX idx_email (email),
        INDEX idx_completedAt (completedAt)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    console.log('[level-test] table ready')
  } catch (err) {
    console.error('[level-test] migration failed:', err.message)
  }
})()

// ─── B2C SYNC ────────────────────────────────────────────────────────
// Pulls the bulk endpoint from b2c.aprender-aleman.de and reconciles the
// local users table:
//   - Email present in bulk + missing locally  → INSERT, status=active
//   - Email present in bulk + existing locally → UPDATE (refresh fields)
//   - Email missing in bulk + active locally   → mark inactive (preserve history)
//
// Triggered by:
//   - cron daily at 03:00 Europe/Berlin
//   - admin endpoint /api/admin/b2c/sync (manual)
//   - server boot if BOOT_SYNC_B2C=1
async function runB2cSync(triggeredBy = 'cron') {
  const t0 = Date.now()
  let bulkCount = 0, inserted = 0, updated = 0, deactivated = 0
  let ok = false, errMsg = null
  let bulkEmails = new Set()

  try {
    if (!b2c.isConfigured()) throw new Error('b2c not configured')

    const payload = await b2c.fetchActiveStudents()
    const list = payload?.students || []
    bulkCount = list.length

    for (const s of list) {
      const email = String(s.email || '').trim().toLowerCase()
      if (!email) continue
      bulkEmails.add(email)

      // Map role: anything not 'student' counts as staff (admin/teacher/superadmin)
      const role = s.role || 'student'
      // SCHULE access for staff is unconditional; for students we trust b2c's filter
      const subStatus = s.subscription_status || (role !== 'student' ? 'active' : null)

      // Upsert by email (canonical key across systems)
      const [existing] = await pool.query(
        "SELECT id, status FROM users WHERE email = ? LIMIT 1",
        [email]
      )

      if (existing.length === 0) {
        // INSERT — id can be the b2c user_id (UUID), preserves correlation
        const newId = s.user_id || crypto.randomUUID()
        await pool.query(
          `INSERT INTO users
             (id, email, fullName, role, status, b2cUserId, b2cRole, b2cSubscriptionStatus,
              lastB2cCheckAt, languagePreference, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?, NOW(), ?, NOW(), NOW())`,
          [newId, email, s.full_name || null, role, s.user_id || null, role, subStatus,
           s.language_preference || null]
        )
        // Auto-create schule_progress + schule_subscriptions for student-role users
        if (role === 'student') {
          try {
            await pool.query("INSERT IGNORE INTO schule_progress (userId) VALUES (?)", [newId])
            await pool.query(
              `INSERT IGNORE INTO schule_subscriptions
                 (userId, trialEndsAt, subscriptionStatus, ssoUser, stripeCustomerId, stripeSubscriptionId)
               VALUES (?, DATE_ADD(NOW(), INTERVAL 100 YEAR), 'active', 1, ?, ?)`,
              [newId, s.stripe_customer_id || null, s.stripe_subscription_id || null]
            )
          } catch (e) { /* swallow */ }
          await upsertStudentLevelFromB2c(newId, s.current_level).catch(() => {})
        }
        inserted++
      } else {
        // UPDATE — refresh b2c-driven fields, ensure status=active
        await pool.query(
          `UPDATE users SET
             status = 'active',
             role = ?,
             fullName = COALESCE(?, fullName),
             b2cUserId = ?,
             b2cRole = ?,
             b2cSubscriptionStatus = ?,
             lastB2cCheckAt = NOW(),
             languagePreference = COALESCE(?, languagePreference),
             updatedAt = NOW()
           WHERE id = ?`,
          [role, s.full_name || null, s.user_id || null, role, subStatus,
           s.language_preference || null, existing[0].id]
        )
        // Refresh stripe fields on existing subscription
        if (role === 'student') {
          try {
            await pool.query(
              `UPDATE schule_subscriptions SET
                 stripeCustomerId = COALESCE(?, stripeCustomerId),
                 stripeSubscriptionId = COALESCE(?, stripeSubscriptionId),
                 ssoUser = 1, subscriptionStatus = 'active', updatedAt = NOW()
               WHERE userId = ?`,
              [s.stripe_customer_id || null, s.stripe_subscription_id || null, existing[0].id]
            )
          } catch { /* may not have row yet */ }
          await upsertStudentLevelFromB2c(existing[0].id, s.current_level).catch(() => {})
        }
        updated++
      }
    }

    // Mark missing-and-active as inactive (preserve history)
    if (bulkEmails.size > 0) {
      const placeholders = Array.from(bulkEmails).map(() => '?').join(',')
      const [result] = await pool.query(
        `UPDATE users SET status = 'inactive', updatedAt = NOW()
         WHERE status = 'active'
           AND role IN ('student', 'schule_student', 'teacher', 'admin', 'superadmin')
           AND email NOT IN (${placeholders})
           AND b2cUserId IS NOT NULL`,  // only deactivate users that came from b2c originally
        Array.from(bulkEmails)
      )
      deactivated = result.affectedRows || 0
    }

    ok = true
  } catch (err) {
    errMsg = err.message
    console.error('[b2c-sync] failed:', err)
  }

  const durationMs = Date.now() - t0
  try {
    await pool.query(
      `INSERT INTO schule_b2c_sync_log
         (triggeredBy, ok, bulkCount, inserted, updated, deactivated, durationMs, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [triggeredBy, ok ? 1 : 0, bulkCount, inserted, updated, deactivated, durationMs, errMsg]
    )
  } catch { /* swallow log errors */ }

  console.log(`[b2c-sync] ok=${ok} bulk=${bulkCount} +${inserted} ~${updated} -${deactivated} (${durationMs}ms)`)
  return { ok, bulkCount, inserted, updated, deactivated, durationMs, error: errMsg }
}

// Schedule daily at 03:00 Europe/Berlin
if (b2c.isConfigured()) {
  cron.schedule('0 3 * * *', () => runB2cSync('cron'), { timezone: 'Europe/Berlin' })
  console.log('[b2c-sync] daily cron scheduled — 03:00 Europe/Berlin')

  // Optional boot-time sync (set BOOT_SYNC_B2C=1 in env)
  if (process.env.BOOT_SYNC_B2C === '1') {
    setTimeout(() => runB2cSync('boot').catch(() => {}), 5000)
  }
}

// Daily purge of expired magic links
cron.schedule('30 3 * * *', () => purgeMagicLinks(pool).catch(() => {}), { timezone: 'Europe/Berlin' })

const PORT = process.env.PORT || process.env.API_PORT || 3001
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})
