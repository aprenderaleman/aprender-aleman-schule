import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Bot, ExternalLink } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

const API_URL = import.meta.env.VITE_API_URL || ''
const SEEN_KEY = 'schule_hans_intro_seen'

// Se abre en una pestaña nueva y lleva a Hans a pantalla completa. Hans es
// una app aparte: la primera vez se explica que hay que entrar allí con el
// mismo email de Schule, que es como Hans reconoce el plan. Después salta
// directo.
export default function OpenHans() {
  const { getToken } = useAuth()
  const [state, setState] = useState({ step: 'loading' })

  useEffect(() => {
    let alive = true
    fetch(`${API_URL}/api/hans/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    })
      .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!alive) return
        if (!ok || !data.url) return setState({ step: data.code === 'hans_not_in_plan' ? 'plan' : 'error' })
        if (localStorage.getItem(SEEN_KEY)) return window.location.replace(data.url)
        setState({ step: 'intro', url: data.url, email: data.email })
      })
      .catch(() => { if (alive) setState({ step: 'error' }) })
    return () => { alive = false }
  }, [getToken])

  const go = () => {
    try { localStorage.setItem(SEEN_KEY, '1') } catch { /* modo privado */ }
    window.location.replace(state.url)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-700 via-purple-700 to-pink-600 px-4 text-white text-center">
      <div className="max-w-md">
        <Bot size={48} className="mx-auto mb-5" />
        {state.step === 'loading' && (
          <>
            <h1 className="text-2xl font-extrabold mb-2">Abriendo Hans…</h1>
            <Loader2 size={24} className="animate-spin mx-auto mt-4" />
          </>
        )}
        {state.step === 'intro' && (
          <>
            <h1 className="text-2xl font-extrabold mb-3">Hans está incluido en tu plan</h1>
            <p className="text-white/85 mb-2">
              Hans tiene su propia página. La primera vez, crea allí tu cuenta <strong>con el mismo email que usas en Schule</strong>:
            </p>
            {state.email && <p className="font-mono bg-white/15 rounded-lg px-3 py-2 mb-4 break-all">{state.email}</p>}
            <p className="text-white/85 mb-6">Así Hans te reconoce y tienes acceso completo, sin pagar nada más.</p>
            <button onClick={go} className="inline-flex items-center gap-2 bg-white text-purple-700 font-bold px-6 py-3 rounded-xl">
              Ir a Hans <ExternalLink size={16} />
            </button>
          </>
        )}
        {state.step === 'plan' && (
          <>
            <h1 className="text-2xl font-extrabold mb-2">Hans no está en tu plan</h1>
            <p className="text-white/80 mb-6">Hans, tu profe de IA, está incluido a partir del plan Con Profe.</p>
            <Link to="/perfil" className="inline-block bg-white text-purple-700 font-bold px-6 py-3 rounded-xl">Ver mi suscripción</Link>
          </>
        )}
        {state.step === 'error' && (
          <>
            <h1 className="text-2xl font-extrabold mb-2">No se pudo abrir Hans</h1>
            <p className="text-white/80 mb-6">Inténtalo de nuevo en un momento.</p>
            <button onClick={() => window.location.reload()} className="bg-white text-purple-700 font-bold px-6 py-3 rounded-xl">Reintentar</button>
          </>
        )}
      </div>
    </div>
  )
}
