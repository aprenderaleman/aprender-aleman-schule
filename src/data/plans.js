// Planes de venta de Schule: una sola fuente para la portada, la página de
// precios, el registro y el perfil.
import { useEffect, useState } from 'react'

const API_URL = import.meta.env.VITE_API_URL || ''

export const CLUB_INFO = 'Una clase en vivo por videollamada, en grupo, con un profesor alemán nativo. Cada sábado a las 16:00 (hora de Berlín), 50 minutos solo para hablar. Te apuntas a los sábados que quieras desde tu cuenta.'

// Las tres piezas de la oferta. Cada tarjeta muestra las tres, marcadas o
// tachadas, para que se vea de un vistazo qué suma cada plan. `info` abre un
// cuadro explicativo al pasar el ratón (o al tocar, en móvil).
export const PLAN_PARTS = [
  { id: 'schule', label: 'Plataforma Schule', desc: 'Cursos de A1 a C1, ejercicios con corrección y simulacros de examen' },
  { id: 'hans', label: 'Hans, tu profe de IA', desc: 'Dudas y práctica por chat o voz, 24/7' },
  { id: 'club', label: 'Club de conversación', desc: 'Clase en vivo con profesor nativo cada sábado', info: CLUB_INFO, infoTitle: '¿Qué es el Club de conversación?' },
]

// Los id (entrena, profe, habla, anual) son internos: están en Stripe y en la
// base de datos, y no cambian aunque cambie el nombre comercial.
export const PLANS = [
  {
    id: 'entrena', name: 'Schule', tagline: 'Practica y prepara tu examen a tu ritmo',
    price: '9', value: 9, period: '/mes',
    includes: ['schule'],
  },
  {
    id: 'profe', name: 'Schule + Hans', tagline: 'Con un profe de IA que te responde a cualquier hora', featured: true,
    price: '15', value: 15, period: '/mes', note: 'Son 0,50 € al día',
    includes: ['schule', 'hans'],
  },
  {
    id: 'habla', name: 'Schule + Hans + Club', tagline: 'Con clases de conversación en vivo cada sábado',
    price: '145', value: 145, period: '/mes', note: 'Unas 4 clases en vivo al mes',
    includes: ['schule', 'hans', 'club'],
  },
  {
    id: 'anual', name: 'Schule + Hans · Anual', tagline: 'Lo mismo que Schule + Hans, con un solo pago al año',
    price: '99', value: 99, period: '/año', note: 'Pagas 99 € en vez de 180 €',
    includes: ['schule', 'hans'],
  },
]

export const getPlan = id => PLANS.find(p => p.id === id) || null

export function track(event, data = {}) {
  window.dataLayer = window.dataLayer || []
  window.dataLayer.push({ event, ...data })
}

// Estado de la oferta en el servidor: `live` es true cuando los cuatro planes
// se pueden comprar. Se guarda la última respuesta para pintar la portada
// correcta sin esperar a la red.
const CACHE_KEY = 'schule_plans_status'
const FALLBACK = { live: false, available: {}, loaded: false }
let inflight = null

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
    return c && typeof c.live === 'boolean' ? c : null
  } catch { return null }
}

export function fetchPlansStatus() {
  if (!inflight) {
    inflight = fetch(`${API_URL}/api/plans`)
      .then(r => { if (!r.ok) throw new Error('plans'); return r.json() })
      .then(d => {
        const status = { live: !!d.live, available: d.available || {} }
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(status)) } catch { /* modo privado */ }
        return { ...status, loaded: true }
      })
      .catch(() => { inflight = null; return { ...(readCache() || FALLBACK), loaded: true } })
  }
  return inflight
}

export function usePlansStatus() {
  const [status, setStatus] = useState(() => {
    const c = readCache()
    return c ? { ...c, loaded: false, cached: true } : FALLBACK
  })
  useEffect(() => {
    let alive = true
    fetchPlansStatus().then(s => { if (alive) setStatus(s) })
    return () => { alive = false }
  }, [])
  return status
}

// Abre el pago de Stripe para un plan. Devuelve { error } si no se pudo.
export async function startCheckout(planId, token) {
  const plan = getPlan(planId)
  try {
    const res = await fetch(`${API_URL}/api/stripe/create-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ plan: planId }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.url) return { error: data.error || 'No se pudo abrir el pago. Inténtalo de nuevo.', code: data.code }
    track('begin_checkout', { plan: planId, value: plan?.value, currency: 'EUR' })
    window.location.href = data.url
    return { ok: true }
  } catch {
    return { error: 'No hay conexión con el servidor. Inténtalo de nuevo.' }
  }
}
