// Planes de venta de Schule: una sola fuente para la portada, la página de
// precios, el registro y el perfil.
import { useEffect, useState } from 'react'

const API_URL = import.meta.env.VITE_API_URL || ''

// Una ventaja puede ser un texto o { label, info }: `info` se muestra en un
// cuadro al pasar el ratón (o al tocar, en móvil).
export const CLUB_INFO = 'Una clase en vivo por videollamada, en grupo, con un profesor alemán nativo. Cada sábado a las 16:00 (hora de Berlín), 50 minutos solo para hablar. Te apuntas a los sábados que quieras desde tu cuenta.'

export const PLANS = [
  {
    id: 'entrena', name: 'Entrena', tagline: 'Practica a tu ritmo',
    price: '9', value: 9, period: '/mes',
    features: ['Los 5 cursos, de A1 a C1', '770 ejercicios con corrección', 'Corrección de textos y de voz', 'Simulacros de examen', 'Repaso de tus errores'],
  },
  {
    id: 'profe', name: 'Con Profe', tagline: 'Tu profe de alemán 24/7', featured: true,
    price: '15', value: 15, period: '/mes', note: 'Son 0,50 € al día',
    features: ['Todo lo de Entrena', 'Hans, tu profe de IA, a cualquier hora', 'Hans a pantalla completa, por chat o por voz', 'Hans conoce tu progreso y tus errores'],
  },
  {
    id: 'habla', name: 'Habla', tagline: 'Habla alemán de verdad, cada sábado',
    price: '145', value: 145, period: '/mes',
    features: ['Todo lo de Con Profe', { label: 'Club de conversación en vivo', info: CLUB_INFO }, 'Profesor alemán nativo', 'Clase en grupo cada sábado a las 16:00'],
  },
  {
    id: 'anual', name: 'Pase Anual', tagline: 'Un año entero de Schule + Hans',
    price: '99', value: 99, period: '/año', note: 'Equivale a 8,25 €/mes. Ahorras 81 € al año',
    features: ['Todo lo de Con Profe', 'Un solo pago al año'],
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
