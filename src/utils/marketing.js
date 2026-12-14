// Etiquetas de marketing: Meta Pixel y Google Tag Manager.
// Solo se cargan con consentimiento (ver consent.js). Sin él, estas funciones
// no hacen nada: no se descarga ningún script ni se envía ningún evento.
import { hasMarketingConsent } from './consent'

const PIXEL_ID = '2233507904101190'
const GTM_ID = 'GTM-P2C5FG3B'

// Eventos internos → eventos estándar de Meta.
const META_EVENTS = {
  generate_lead: 'Lead',
  sign_up: 'CompleteRegistration',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
}

let started = false

function loadGtm() {
  window.dataLayer = window.dataLayer || []
  window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' })
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`
  document.head.appendChild(s)
}

function loadPixel() {
  if (window.fbq) return
  const fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments) }
  window.fbq = fbq
  if (!window._fbq) window._fbq = fbq
  fbq.push = fbq
  fbq.loaded = true
  fbq.version = '2.0'
  fbq.queue = []
  // La app es una SPA: los PageView de cada ruta los enviamos nosotros, así que
  // se apaga el seguimiento automático del historial para no contarlos dos veces.
  // El Pixel descarta por defecto los PageView repetidos en una misma carga.
  fbq.disablePushState = true
  fbq.allowDuplicatePageViews = true
  const s = document.createElement('script')
  s.async = true
  s.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.appendChild(s)
  fbq('init', PIXEL_ID)
}

// Carga las etiquetas (una sola vez) y cuenta la página actual.
export function startMarketing() {
  if (started || !hasMarketingConsent()) return
  started = true
  try { loadGtm(); loadPixel(); window.fbq('track', 'PageView') } catch { /* la medición nunca rompe la página */ }
}

// Cambio de ruta en la SPA.
export function marketingPageView() {
  if (!hasMarketingConsent()) return
  if (!started) { startMarketing(); return }
  try { window.fbq('track', 'PageView') } catch { /* idem */ }
}

// Evento de conversión: a dataLayer (GTM) y, si tiene equivalente, a Meta.
export function marketingEvent(event, data = {}) {
  if (!hasMarketingConsent()) return
  startMarketing()
  try {
    window.dataLayer.push({ event, ...data })
    const meta = META_EVENTS[event]
    if (!meta) return
    const params = {}
    if (typeof data.value === 'number') { params.value = data.value; params.currency = data.currency || 'EUR' }
    if (data.plan) params.content_name = data.plan
    window.fbq('track', meta, params)
  } catch { /* idem */ }
}

// Al retirar el consentimiento: se borran las cookies de marketing propias del
// dominio. Los scripts ya cargados se descartan recargando la página.
export function clearMarketingCookies() {
  try {
    const host = window.location.hostname
    const domains = [host, '.' + host, '.' + host.split('.').slice(-2).join('.')]
    document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /^(_fbp|_fbc|_ga|_gid|_gcl|_gat)/.test(n)).forEach(n => {
      domains.forEach(d => { document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=${d}` })
      document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
    })
  } catch { /* idem */ }
}
