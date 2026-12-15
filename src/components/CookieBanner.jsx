import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { consentApplies, getConsent, hasMarketingConsent, onConsentOpen, setConsent } from '../utils/consent'
import { clearMarketingCookies, startMarketing } from '../utils/marketing'

// Banner de consentimiento. «Rechazar» y «Aceptar» pesan lo mismo; hasta que
// el visitante elige no se carga nada de marketing.
export default function CookieBanner() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(() => consentApplies() && getConsent() === null)

  useEffect(() => {
    if (!consentApplies()) return
    startMarketing() // visitante que ya aceptó en una visita anterior
    return onConsentOpen(() => setOpen(true))
  }, [])

  // En la página de vuelta del pago no se tapa el formulario de contraseña:
  // sin decisión no se mide nada, y el aviso vuelve a salir en el panel.
  if (!open || pathname === '/bienvenida') return null

  const choose = accept => {
    const had = hasMarketingConsent()
    setConsent(accept)
    setOpen(false)
    if (accept) startMarketing()
    else if (had) { clearMarketingCookies(); window.location.reload() }
  }

  const btn = 'flex-1 rounded-xl px-4 py-3 text-sm font-bold transition-colors border-2 border-orange-500'
  return (
    <div role="dialog" aria-modal="false" aria-label="Cookies" className="fixed inset-x-0 bottom-0 z-[200] p-3 sm:p-4 pointer-events-none">
      <div className="pointer-events-auto mx-auto max-w-xl rounded-2xl bg-white text-gray-800 shadow-2xl ring-1 ring-black/10 p-4 sm:p-5">
        <p className="text-sm font-bold text-gray-900 mb-1">¿Nos dejas medir nuestros anuncios?</p>
        <p className="text-xs leading-relaxed text-gray-600">
          Schule funciona con cookies necesarias, que están siempre activas. Con tu permiso usamos además
          cookies de marketing de Meta y Google para saber qué anuncios funcionan. Si las rechazas, todo
          sigue funcionando igual. Puedes cambiar de opinión en «Configuración de cookies», al pie de la página.{' '}
          <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline text-gray-700">Política de privacidad</a>
        </p>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => choose(false)} className={`${btn} bg-white text-orange-600 hover:bg-orange-50`}>Rechazar</button>
          <button type="button" onClick={() => choose(true)} className={`${btn} bg-orange-500 text-white hover:bg-orange-600`}>Aceptar</button>
        </div>
      </div>
    </div>
  )
}
