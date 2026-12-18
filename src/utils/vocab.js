// «Mein Wortschatz» en el navegador: qué palabras tiene guardadas el alumno,
// cuántas le tocan hoy y las llamadas a la API. Un único estado compartido
// para el menú, el panel, los botones de guardar y el traductor.
import { useEffect, useState } from 'react'

const API_URL = import.meta.env.VITE_API_URL || ''

let state = { loaded: false, available: true, total: 0, due: 0, learned: 0, daysThisWeek: 0, reviewedToday: 0, keys: new Set() }
let loading = null
let loadedFor = null
const listeners = new Set()
const emit = () => listeners.forEach(fn => fn(state))
const set = patch => { state = { ...state, ...patch }; emit() }

/** Misma normalización que el servidor: así coincide «ya guardada». */
export const cleanWord = v => String(v ?? '').replace(/[*_=~]{2}/g, '').replace(/\s+/g, ' ').trim()
export const wordKey = de => cleanWord(de).slice(0, 191).toLowerCase()

export async function vocabFetch(path, { method = 'GET', body } = {}) {
  const token = localStorage.getItem('auth_token')
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(json?.error && json.error !== 'subscription_expired'
      ? json.error
      : json?.message || (res.status === 404 ? 'Esta función estará disponible en unos minutos.' : 'No se pudo completar. Inténtalo de nuevo.'))
    err.status = res.status
    throw err
  }
  return json
}

export function loadVocab(force = false) {
  if (!localStorage.getItem('auth_token')) return Promise.resolve(state)
  if (loading && !force) return loading
  loadedFor = localStorage.getItem('auth_token')
  loading = vocabFetch('/api/vocab/summary')
    .then(d => set({ loaded: true, available: true, total: d.total, due: d.due, learned: d.learned, daysThisWeek: d.daysThisWeek, reviewedToday: d.reviewedToday, keys: new Set(d.keys || []) }))
    // 404 = la API desplegada aún no tiene el vocabulario: se oculta sin romper nada.
    .catch(() => set({ loaded: true, available: false }))
    .then(() => state)
  return loading
}

export const refreshVocab = () => loadVocab(true)

export function resetVocab() {
  loading = null
  set({ loaded: false, available: true, total: 0, due: 0, learned: 0, daysThisWeek: 0, reviewedToday: 0, keys: new Set() })
}

/** Estado del vocabulario del alumno. Carga una vez por sesión. */
export function useVocab(enabled = true) {
  const [s, setS] = useState(state)
  useEffect(() => {
    if (!enabled) return undefined
    listeners.add(setS)
    // Otra cuenta en el mismo navegador: se empieza de cero.
    if (state.loaded && loadedFor !== localStorage.getItem('auth_token')) resetVocab()
    setS(state)
    if (!state.loaded) loadVocab()
    return () => { listeners.delete(setS) }
  }, [enabled])
  return s
}

/**
 * Las tablas de los Cursos escriben el plural junto a la palabra
 * («das Zertifikat, -e», «das Kind (die Kinder)», «die Öffnungszeiten (Pl.)»).
 * Para la tarjeta se separa: la palabra por un lado y el plural como nota.
 */
export function splitWort(wort) {
  const w = cleanWord(wort)
  if (!/^(der|die|das)\s/i.test(w)) return { de: w, note: null }
  const paren = w.match(/^(.*?)\s*\(([^)]+)\)\s*$/)
  if (paren && !paren[1].includes('/')) {
    const inner = paren[2].trim()
    const note = /^pl\.?$/i.test(inner) ? 'solo en plural' : /^nur sg\.?$/i.test(inner) ? 'solo en singular' : /^(die|der|das)\s/i.test(inner) ? `Pl. ${inner}` : inner
    return { de: paren[1].trim(), note }
  }
  const comma = w.indexOf(', ')
  if (comma > 0 && !w.includes(' / ')) {
    const rest = w.slice(comma + 2).trim()
    return { de: w.slice(0, comma).trim(), note: rest === '-' ? 'Pl. igual que el singular' : `Pl. ${rest}` }
  }
  return { de: w, note: null }
}

/** Guarda una o varias palabras. Devuelve cuántas eran nuevas. */
export async function saveWords(items) {
  const d = await vocabFetch('/api/vocab', { method: 'POST', body: { items } })
  const keys = new Set(state.keys)
  ;(d.keys || []).forEach(k => keys.add(k))
  set({ keys, ...(d.counts || {}) })
  return d.added
}

export function applyCounts(counts, removedKey) {
  const keys = new Set(state.keys)
  if (removedKey) keys.delete(removedKey)
  set({ ...(counts || {}), keys })
}

// ─── Pronunciación (voz del navegador, sin coste) ──────────────────────
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

export function speak(text) {
  if (!canSpeak()) return
  try {
    const u = new SpeechSynthesisUtterance(cleanWord(text).replace(/\(.*?\)/g, ' '))
    u.lang = 'de-DE'
    u.rate = 0.9
    const voice = window.speechSynthesis.getVoices().find(v => /^de(-|_|$)/i.test(v.lang))
    if (voice) u.voice = voice
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
  } catch { /* sin voz alemana: no pasa nada */ }
}

// ─── Corregir lo que escribe el alumno ─────────────────────────────────
const fold = s => cleanWord(s).toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[.,;:!?¡¿"„“”']/g, '').replace(/\s+/g, ' ').trim()

/** Formas que se aceptan para una palabra: sin paréntesis y cada variante separada por « / » o coma. */
export function acceptedForms(de) {
  const base = cleanWord(de)
  const noParens = base.replace(/\s*\([^)]*\)/g, '').trim()
  const forms = new Set([base, noParens])
  noParens.split(/\s*(?:\/|,|;)\s*/).forEach(p => { if (/^\p{L}{2}/u.test(p.trim())) forms.add(p.trim()) })
  return [...forms].map(fold).filter(Boolean)
}

/** ok: correcta · case: correcta salvo mayúsculas · articulo: falta o falla el artículo. */
export function checkAnswer(answer, de) {
  const a = fold(answer)
  if (!a) return { ok: false }
  const forms = acceptedForms(de)
  if (forms.includes(a)) return { ok: true }
  const strip = s => s.replace(/^(der|die|das|ein|eine)\s+/, '')
  if (forms.some(f => strip(f) === strip(a) && f !== strip(f))) return { ok: false, articulo: true }
  return { ok: false }
}

/** Solo se pide escribir palabras o expresiones cortas. */
export const canWrite = de => cleanWord(de).replace(/\s*\([^)]*\)/g, '').split(' ').length <= 4

export const levelFromKurs = name => (String(name || '').match(/\b(A1|A2|B1|B2|C1|C2)\b/) || [])[1] || null
