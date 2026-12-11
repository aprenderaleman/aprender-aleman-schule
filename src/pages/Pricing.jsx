import React, { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Shield, ShieldCheck, AlertCircle, Moon, Sun, CheckCircle } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import Navbar from '../components/Layout/Navbar'
import Toast from '../components/UI/Toast'
import Logo from '../components/UI/Logo'
import PlanCard from '../components/UI/PlanCard'
import { PLANS, getPlan, usePlansStatus, startCheckout, track } from '../data/plans'
import { isIOS } from '../utils/platform'

// Enlaces de pago de Stripe: se usan solo si el servidor aún no tiene
// configurado el precio de ese plan.
const PAYMENT_LINKS = {
  entrena: 'https://buy.stripe.com/eVqeV67Df2vigovfhB0co1t?locale=es',
  profe: 'https://buy.stripe.com/14AdR24r3ee0fkr7P90co1u?locale=es',
  habla: 'https://buy.stripe.com/6oU8wI0aN4Dqegn9Xh0co1v?locale=es',
  anual: 'https://buy.stripe.com/5kQ6oA9Ln7PC1tBb1l0co1w?locale=es',
}

export default function Pricing() {
  const { user, toast, getToken, showToast } = useAuth()
  const { darkMode, toggleDarkMode } = useTheme()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [loading, setLoading] = useState(null)
  const status = usePlansStatus()
  const paymentCanceled = searchParams.get('payment') === 'canceled'
  const preselected = searchParams.get('plan')

  const handleChoose = async (plan) => {
    if (!user) {
      navigate(`/registro?plan=${plan.id}`)
      return
    }
    if (user.subscription?.paid) {
      showToast('Ya tienes una suscripción activa. Puedes gestionarla desde tu perfil.', 'info')
      return
    }
    setLoading(plan.id)
    if (status.available?.[plan.id]) {
      const result = await startCheckout(plan.id, getToken())
      if (result.error) {
        showToast(result.error, 'error')
        setLoading(null)
      }
      return
    }
    const link = PAYMENT_LINKS[plan.id]
    if (!link) {
      showToast('Este plan todavía no está disponible.', 'error')
      setLoading(null)
      return
    }
    // El enlace de pago lleva el email y el id para que el servidor pueda
    // asociar la suscripción a la cuenta.
    const url = new URL(link)
    if (user.email) url.searchParams.set('prefilled_email', user.email)
    if (user.id) url.searchParams.set('client_reference_id', user.id)
    track('begin_checkout', { plan: plan.id, value: plan.value, currency: 'EUR' })
    window.location.href = url.toString()
  }

  const content = (
    <PricingContent
      user={user}
      status={status}
      loading={loading}
      onChoose={handleChoose}
      paymentCanceled={paymentCanceled}
      preselected={getPlan(preselected)}
    />
  )

  if (user) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <Toast toast={toast} />
        <main className="max-w-6xl mx-auto px-4 py-12">{content}</main>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100">
      <nav className="sticky top-0 z-40 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <Logo size={32} />
            <span className="font-extrabold text-orange-500 text-lg">Schule</span>
          </Link>
          <div className="flex items-center gap-3">
            <button onClick={toggleDarkMode} aria-label="Cambiar tema" className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500">
              {darkMode ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <Link to="/login" className="text-sm font-semibold text-gray-600 dark:text-gray-300 hover:text-orange-500">
              Entrar
            </Link>
          </div>
        </div>
      </nav>
      <main className="max-w-6xl mx-auto px-4 py-16">{content}</main>
    </div>
  )
}

function PricingContent({ user, status, loading, onChoose, paymentCanceled, preselected }) {
  const sub = user?.subscription

  // App Store: en iOS no se muestran botones de pago externo.
  if (isIOS()) {
    return (
      <div className="text-center py-10 max-w-md mx-auto">
        <div className="inline-flex w-14 h-14 rounded-full bg-warm/15 items-center justify-center mb-4">
          <Shield size={24} className="text-warm" />
        </div>
        <h1 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-2">Tu suscripción</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          Tu acceso a Schule se gestiona desde la web. Abre <strong>schule.aprender-aleman.de</strong> en el navegador para ver o cambiar tu suscripción.
        </p>
      </div>
    )
  }

  if (sub?.ssoUser) {
    return (
      <Notice icon={ShieldCheck} title="Schule ya está incluido en tu curso">
        Como alumno de Aprender-Aleman.de tienes acceso completo. No necesitas ningún plan.
      </Notice>
    )
  }

  if (sub?.paid) {
    const plan = getPlan(sub.plan)
    return (
      <Notice icon={CheckCircle} title={`Tu plan: ${plan?.name || 'Schule'}`}>
        Tu suscripción está activa. Puedes gestionarla o cancelarla desde{' '}
        <Link to="/perfil" className="font-semibold text-orange-500 hover:underline">tu perfil</Link>.
      </Notice>
    )
  }

  // Mientras el servidor no tenga los cuatro planes, solo se ofrecen los dos
  // que ya se pueden comprar.
  const plans = status.live ? PLANS : PLANS.filter(p => p.id === 'profe' || p.id === 'anual')
  const trialLeft = sub?.trialActive && !sub?.noTrial ? (sub.xpRemaining ?? 0) : 0

  return (
    <div>
      {paymentCanceled && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}
          className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 mb-8 flex items-center gap-3 max-w-2xl mx-auto"
        >
          <AlertCircle size={20} className="text-amber-500 shrink-0" />
          <p className="text-sm text-amber-700 dark:text-amber-300">No se completó el pago y no se te ha cobrado nada. Puedes intentarlo de nuevo cuando quieras.</p>
        </motion.div>
      )}

      <div className="text-center mb-12">
        <h1 className="text-3xl md:text-4xl font-extrabold text-gray-800 dark:text-gray-100">
          {preselected ? `Has elegido ${preselected.name}` : 'Elige tu plan'}
        </h1>
        <p className="text-gray-500 dark:text-gray-400 mt-3">
          14 días de garantía de devolución. Cancela cuando quieras.
        </p>
        {trialLeft > 0 && (
          <p className="text-sm text-indigo-600 dark:text-indigo-300 mt-3">
            Te quedan {trialLeft.toLocaleString('es-ES')} XP de prueba gratis.
          </p>
        )}
      </div>

      <div className={`grid gap-6 items-stretch ${plans.length > 2 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 max-w-2xl mx-auto'}`}>
        {plans.map(p => (
          <PlanCard
            key={p.id}
            plan={p}
            onChoose={onChoose}
            loading={loading === p.id}
            disabled={!!loading}
          />
        ))}
      </div>

      <div className="mt-12 max-w-2xl mx-auto rounded-2xl border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20 p-5 flex items-start gap-3">
        <ShieldCheck size={22} className="text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
        <div className="text-sm text-green-900 dark:text-green-200">
          <p className="font-bold">Garantía de 14 días</p>
          <p className="mt-1">Si Schule no es para ti, pides la devolución desde tu perfil con un clic y recuperas el 100 % de lo que pagaste.</p>
        </div>
      </div>

      <p className="text-center text-xs text-gray-400 mt-6">
        Pago seguro con Stripe. Precios en euros.
        {' '}¿Ya eres alumno de Aprender-Aleman.de? Schule está incluido en tu curso.
      </p>
    </div>
  )
}

function Notice({ icon: Icon, title, children }) {
  return (
    <div className="text-center py-10 max-w-md mx-auto">
      <div className="inline-flex w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 items-center justify-center mb-4">
        <Icon size={24} className="text-green-600 dark:text-green-400" />
      </div>
      <h1 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-2">{title}</h1>
      <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{children}</p>
    </div>
  )
}
