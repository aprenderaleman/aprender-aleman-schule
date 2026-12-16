// Tras publicar una versión nueva, una pestaña con la anterior pide archivos
// que ya no existen y la pantalla falla. Se recarga una vez para coger la
// versión nueva.
const KEY = 'stale_reload_at'
const WAIT_MS = 30_000

export const isStaleVersionError = err =>
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(err?.message || '')

// Devuelve true si va a recargar; false si ya se intentó hace un momento.
export function reloadForNewVersion() {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < WAIT_MS) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return false // sin sessionStorage no se puede evitar un bucle de recargas
  }
  // El service worker puede seguir sirviendo la versión anterior: fuera antes
  // de recargar. main.jsx lo vuelve a registrar.
  const cleanup = navigator.onLine && 'serviceWorker' in navigator
    ? navigator.serviceWorker.getRegistrations().then(regs => Promise.all(regs.map(r => r.unregister())))
    : Promise.resolve()
  Promise.race([cleanup.catch(() => {}), new Promise(r => setTimeout(r, 2000))])
    .then(() => window.location.reload())
  return true
}
