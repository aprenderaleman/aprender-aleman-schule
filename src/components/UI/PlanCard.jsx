import React, { useState } from 'react'
import { CheckCircle, Loader2, Info } from 'lucide-react'
import Button from './Button'

// Ventaja con explicación: el cuadro se abre al pasar el ratón, al enfocar con
// el teclado y al tocar (en móvil no hay hover).
function FeatureWithInfo({ label, info, featured }) {
  const [open, setOpen] = useState(false)
  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className={`inline-flex items-center gap-1 text-left font-semibold underline decoration-dotted underline-offset-4 cursor-help ${featured ? 'decoration-orange-300' : 'decoration-orange-500'}`}
      >
        {label}
        <Info size={14} className="shrink-0 text-orange-500" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute z-30 left-0 bottom-full mb-2 w-64 max-w-[75vw] rounded-xl bg-gray-900 text-white text-xs font-normal leading-relaxed p-3 shadow-xl border border-white/10"
        >
          <span className="block font-bold text-orange-300 mb-1">¿Qué es el Club de conversación?</span>
          {info}
        </span>
      )}
    </span>
  )
}

// Tarjeta de un plan. `onChoose` recibe el plan; `disabled` y `loading`
// controlan el botón mientras se abre el pago.
export default function PlanCard({ plan, onChoose, loading = false, disabled = false, cta }) {
  const featured = !!plan.featured
  return (
    <div className={`relative flex flex-col rounded-3xl p-6 border ${featured
      ? 'bg-gray-900 text-white border-orange-500 shadow-2xl order-first sm:order-none lg:-my-4 lg:py-10'
      : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100'}`}
    >
      {featured && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-orange-500 text-white text-xs font-bold px-3 py-1 rounded-full whitespace-nowrap">
          Recomendado
        </span>
      )}
      <h3 className="text-xl font-extrabold">{plan.name}</h3>
      <p className={`text-sm mt-1 lg:min-h-[2.5rem] ${featured ? 'text-orange-200' : 'text-gray-500 dark:text-gray-400'}`}>{plan.tagline}</p>
      <p className="mt-5">
        <span className="text-4xl font-extrabold">{plan.price} €</span>
        <span className={`text-sm ${featured ? 'text-gray-300' : 'text-gray-500 dark:text-gray-400'}`}>{plan.period}</span>
      </p>
      <p className={`text-xs mt-1 min-h-[1rem] ${featured ? 'text-orange-200' : 'text-green-600 dark:text-green-400'} font-semibold`}>{plan.note || ''}</p>
      <ul className="mt-5 space-y-2.5 text-sm flex-1">
        {plan.features.map(f => (
          <li key={f.label || f} className="flex items-start gap-2">
            <CheckCircle size={16} className={`mt-0.5 shrink-0 ${featured ? 'text-orange-400' : 'text-green-500'}`} />
            {f.info ? <FeatureWithInfo label={f.label} info={f.info} featured={featured} /> : <span>{f}</span>}
          </li>
        ))}
      </ul>
      <Button
        variant={featured ? 'primary' : 'secondary'}
        className="w-full mt-6"
        disabled={disabled || loading}
        onClick={() => onChoose?.(plan)}
      >
        {loading ? <Loader2 size={16} className="animate-spin mx-auto" /> : (cta || `Elegir ${plan.name}`)}
      </Button>
      <p className="text-[11px] text-center mt-3 text-gray-400">14 días de garantía</p>
    </div>
  )
}
