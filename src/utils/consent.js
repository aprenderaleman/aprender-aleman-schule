// Consentimiento de cookies de marketing (Meta Pixel y Google Tag Manager).
// Nada de marketing se carga hasta que el visitante acepta en el banner.
// En la app nativa no hay marketing: ni banner ni etiquetas.
import { isNative } from './platform'

const KEY = 'schule_cookie_consent'
const CHANGE = 'schule:consent'
const OPEN = 'schule:consent-open'

export function getConsent() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null')
    return c && typeof c.marketing === 'boolean' ? c : null
  } catch { return null }
}

export function consentApplies() { return !isNative() }

export function hasMarketingConsent() {
  return consentApplies() && getConsent()?.marketing === true
}

export function setConsent(marketing) {
  try { localStorage.setItem(KEY, JSON.stringify({ marketing: !!marketing, at: new Date().toISOString() })) } catch { /* sin almacenamiento: se volverá a preguntar */ }
  window.dispatchEvent(new CustomEvent(CHANGE, { detail: { marketing: !!marketing } }))
}

export function onConsentChange(fn) {
  const h = e => fn(e.detail?.marketing === true)
  window.addEventListener(CHANGE, h)
  return () => window.removeEventListener(CHANGE, h)
}

// Reabre el banner desde «Configuración de cookies» del pie de página.
export function openConsentSettings() { window.dispatchEvent(new Event(OPEN)) }
export function onConsentOpen(fn) {
  window.addEventListener(OPEN, fn)
  return () => window.removeEventListener(OPEN, fn)
}
