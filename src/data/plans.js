// Planes de venta de Schule: una sola fuente para la portada, la página de
// precios, el registro y el perfil.
import { marketingEvent } from '../utils/marketing'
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
    price: '95', value: 95, period: '/mes', note: 'Unas 4 clases en vivo al mes',
    includes: ['schule', 'hans', 'club'],
  },
  {
    id: 'anual', name: 'Schule + Hans · Anual', tagline: 'Lo mismo que Schule + Hans, con un solo pago al año',
    price: '99', value: 99, period: '/año', note: 'Pagas 99 € en vez de 180 €',
    includes: ['schule', 'hans'],
  },
]

export const getPlan = id => PLANS.find(p => p.id === id) || null

// Origen de la visita (campaña o web de procedencia). Se guarda el primero
// que se ve en este navegador, sin identificar a la persona, para saber de
// qué anuncio viene una compra aunque ocurra días después.
const ATTR_KEY = 'schule_origen'
function attribution() {
  try {
    const saved = JSON.parse(localStorage.getItem(ATTR_KEY) || 'null')
    if (saved && Date.now() - saved.t < 30 * 86_400_000) return saved
    const q = new URLSearchParams(window.location.search)
    let source = q.get('utm_source'), medium = q.get('utm_medium')
    // Con el anuncio concreto (utm_content), el panel separa los resultados
    // por anuncio: «campaña · anuncio».
    const campaign = [q.get('utm_campaign'), q.get('utm_content')].filter(Boolean).join(' · ')
    if (!source && q.get('gclid')) { source = 'google'; medium = medium || 'cpc' }
    if (!source && q.get('fbclid')) { source = 'meta'; medium = medium || 'paid' }
    if (!source && document.referrer) {
      const host = new URL(document.referrer).hostname.replace(/^www\./, '')
      if (host && host !== window.location.hostname) { source = host; medium = 'referral' }
    }
    const a = { source: source || null, medium: medium || null, campaign: campaign || null, t: Date.now() }
    localStorage.setItem(ATTR_KEY, JSON.stringify(a))
    return a
  } catch { return {} }
}

// Eventos que también se guardan en el servidor para el panel de marketing.
const SERVER_EVENTS = { page_view: 'page_view', landing_cta_click: 'cta_click', generate_lead: 'lead', sign_up: 'signup', begin_checkout: 'begin_checkout', purchase: 'purchase' }

export function track(event, data = {}) {
  // Meta y Google: solo con consentimiento de marketing (ver utils/consent.js).
  if (event !== 'page_view') marketingEvent(event, data)
  const serverEvent = SERVER_EVENTS[event]
  if (!serverEvent) return
  try {
    const a = attribution()
    fetch(`${API_URL}/api/t`, {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: serverEvent, path: window.location.pathname, plan: data.plan || null, source: a.source, medium: a.medium, campaign: a.campaign }),
    }).catch(() => {})
  } catch { /* la medición nunca debe romper la página */ }
}

// Páginas públicas del embudo cuyas visitas se cuentan.
const FUNNEL_PATHS = ['/', '/nueva', '/test-de-nivel', '/pricing', '/registro', '/bienvenida']
export function trackPageView(pathname) {
  if (FUNNEL_PATHS.includes(pathname)) track('page_view')
}

// Estado de la oferta en el servidor: `live` es true cuando los cuatro planes
// se pueden comprar. Se guarda la última respuesta para pintar la portada
// correcta sin esperar a la red.
const CACHE_KEY = 'schule_plans_status'
const FALLBACK = { live: false, available: {}, direct: false, loaded: false }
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
        const status = { live: !!d.live, available: d.available || {}, direct: !!d.direct }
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

// Enlaces de pago de Stripe, uno por plan. El pago no necesita cuenta previa:
// cuando Stripe lo confirma, el servidor crea la cuenta y envía la bienvenida.
const PAYMENT_LINKS = {
  entrena: 'https://buy.stripe.com/eVqeV67Df2vigovfhB0co1t',
  profe: 'https://buy.stripe.com/14AdR24r3ee0fkr7P90co1u',
  habla: 'https://buy.stripe.com/6oUdR2cXz0na1tB2uP0co1y',
  anual: 'https://buy.stripe.com/5kQ6oA9Ln7PC1tBb1l0co1w',
}

// Lleva directo al pago de Stripe. Con sesión iniciada, el pago se asocia a
// esa cuenta; sin sesión, Stripe pide el email y la cuenta se crea al pagar.
export function goToCheckout(planId, user = null) {
  const plan = getPlan(planId)
  const link = PAYMENT_LINKS[planId]
  if (!plan || !link) return false
  const url = new URL(link)
  url.searchParams.set('locale', 'es')
  if (user?.email) url.searchParams.set('prefilled_email', user.email)
  if (user?.id) url.searchParams.set('client_reference_id', user.id)
  track('begin_checkout', { plan: planId, value: plan.value, currency: 'EUR' })
  window.location.href = url.toString()
  return true
}

// Pago iniciado por el servidor (ya no se usa en la compra normal).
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
