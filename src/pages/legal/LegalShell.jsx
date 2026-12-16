import React, { useEffect } from 'react'
import { Link } from 'react-router-dom'
import Logo from '../../components/UI/Logo'
import Footer from '../../components/Layout/Footer'

// Marco común de las páginas legales.
export default function LegalShell({ title, source, children }) {
  useEffect(() => {
    document.title = `${title} · Schule`
    window.scrollTo(0, 0)
  }, [title])
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <nav className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <Logo size={32} />
            <span className="font-extrabold text-orange-500 text-lg">Schule</span>
          </Link>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Un producto de{' '}
            <a href="https://aprender-aleman.de" target="_blank" rel="noopener noreferrer" className="font-semibold text-orange-500 hover:underline">Aprender-Aleman.de</a>
          </span>
        </div>
      </nav>
      {children}
      <div className="max-w-3xl mx-auto px-4 pb-12 text-xs text-gray-500 dark:text-gray-400">
        Schule es un producto de Aprender-Aleman.de. Este es el mismo texto legal que rige en{' '}
        <a href={source} target="_blank" rel="noopener noreferrer" className="underline">aprender-aleman.de</a>.
      </div>
      <Footer />
    </div>
  )
}

export function Section({ tone, children }) {
  return (
    <div className={tone === 'navy' ? 'bg-gray-900 py-14' : 'py-12'}>{children}</div>
  )
}

export function Container({ children }) {
  return <div className="max-w-5xl mx-auto px-4 sm:px-6">{children}</div>
}

// Resumen de la oferta de Schule, tal como se anuncia en la portada. No
// sustituye a las condiciones que siguen.
export function SchuleTermsNote() {
  return (
    <div className="mb-10 rounded-2xl border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20 p-5 text-sm leading-relaxed">
      <p className="font-bold text-gray-900 dark:text-white">Suscripciones de Schule</p>
      <ul className="mt-2 ml-5 list-disc space-y-1">
        <li>Los planes de Schule son suscripciones que se renuevan cada mes, o cada año en el plan anual, hasta que las canceles.</li>
        <li>Puedes cancelar en cualquier momento desde tu perfil. Conservas el acceso hasta el final del periodo ya pagado.</li>
        <li>Garantía de 14 días: durante los 14 días siguientes a tu alta puedes pedir la devolución íntegra de lo pagado escribiéndonos desde <a href="https://aprender-aleman.de/contacto" target="_blank" rel="noopener noreferrer" className="underline">nuestra página de contacto</a>. La suscripción se cancela al hacer la devolución. La garantía se aplica una vez por cuenta.</li>
      </ul>
    </div>
  )
}
