import React, { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Lock, Zap, ArrowRight, Loader2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'

export default function Paywall() {
  const { user, refreshUser } = useAuth()
  const [searchParams] = useSearchParams()
  const justPaid = searchParams.get('payment') === 'success'
  const [waiting, setWaiting] = useState(justPaid)

  // Al volver de Stripe, la confirmación del pago puede tardar unos
  // segundos en llegar al servidor: se consulta hasta que aparezca.
  useEffect(() => {
    if (!justPaid) return
    let tries = 0
    const id = setInterval(async () => {
      tries++
      await refreshUser?.()
      if (tries >= 15) { clearInterval(id); setWaiting(false) }
    }, 2000)
    return () => clearInterval(id)
  }, [justPaid, refreshUser])

  if (waiting) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <Loader2 size={36} className="animate-spin text-orange-500 mx-auto mb-5" />
          <h2 className="text-xl font-extrabold text-gray-800 dark:text-gray-100 mb-2">Confirmando tu pago…</h2>
          <p className="text-gray-500 dark:text-gray-400 text-sm">Tarda solo unos segundos. No cierres esta página.</p>
        </div>
      </div>
    )
  }

  const hadTrial = user?.subscription && !user.subscription.noTrial

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="text-center max-w-md"
      >
        <div className="bg-orange-100 dark:bg-orange-900/30 w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6">
          <Lock size={36} className="text-orange-500" />
        </div>
        <h2 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-3">
          {justPaid
            ? 'Tu pago aún no aparece'
            : hadTrial ? 'Has terminado tu prueba gratis' : 'Elige tu plan para empezar'}
        </h2>
        <p className="text-gray-500 dark:text-gray-400 mb-6">
          {justPaid
            ? 'A veces la confirmación tarda un par de minutos. Recarga la página en un momento.'
            : 'Cursos de A1 a C1, ejercicios con corrección, simulacros de examen y Hans, tu profe de IA.'}
        </p>
        {justPaid ? (
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-lg px-8 py-4 rounded-xl hover:shadow-lg transition-all"
          >
            Recargar
          </button>
        ) : (
          <Link
            to="/pricing"
            className="inline-flex items-center gap-2 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold text-lg px-8 py-4 rounded-xl hover:shadow-lg hover:scale-[1.02] transition-all"
          >
            <Zap size={20} />
            Ver planes
            <ArrowRight size={18} />
          </Link>
        )}
        {!justPaid && <p className="text-xs text-gray-400 mt-4">14 días de garantía. Cancela cuando quieras.</p>}
      </motion.div>
    </div>
  )
}
