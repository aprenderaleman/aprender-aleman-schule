import React, { useState } from 'react'
import { CheckCircle, XCircle, Loader2, Info } from 'lucide-react'
import Button from './Button'
import { PLAN_PARTS } from '../../data/plans'

// Nombre de una pieza con explicación: el cuadro se abre al pasar el ratón, al
// enfocar con el teclado y al tocar (en móvil no hay hover).
function LabelWithInfo({ part, className }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="relative inline-block" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className={`inline-flex items-center gap-1 text-left underline decoration-dotted decoration-orange-500 underline-offset-4 cursor-help ${className}`}
      >
        {part.label}
        <Info size={14} className="shrink-0 text-orange-500" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute z-30 left-0 bottom-full mb-2 w-64 max-w-[75vw] rounded-xl bg-gray-900 text-white text-xs font-normal no-underline leading-relaxed p-3 shadow-xl border border-white/10"
        >
          <span className="block font-bold text-orange-300 mb-1">{part.infoTitle}</span>
          {part.info}
        </span>
      )}
    </span>
  )
}

// Tarjeta de un plan. Muestra siempre las mismas tres piezas, marcadas o
// tachadas. `onChoose` recibe el plan; `disabled` y `loading` controlan el
// botón mientras se abre el pago.
export default function PlanCard({ plan, onChoose, loading = false, disabled = false, cta }) {
  const featured = !!plan.featured
  const muted = featured ? 'text-gray-400' : 'text-gray-500 dark:text-gray-400'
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
      <h3 className="text-xl font-extrabold lg:min-h-[3.5rem]">{plan.name}</h3>
      <p className={`text-sm mt-1 lg:min-h-[3.75rem] ${featured ? 'text-orange-200' : 'text-gray-500 dark:text-gray-400'}`}>{plan.tagline}</p>
      <p className="mt-4">
        <span className="text-4xl font-extrabold">{plan.price} €</span>
        <span className={`text-sm ${featured ? 'text-gray-300' : 'text-gray-500 dark:text-gray-400'}`}>{plan.period}</span>
      </p>
      <p className={`text-xs mt-1 min-h-[1rem] ${featured ? 'text-orange-200' : 'text-green-600 dark:text-green-400'} font-semibold`}>{plan.note || ''}</p>
      <ul className="mt-5 space-y-3.5 text-sm flex-1">
        {PLAN_PARTS.map(part => {
          const on = plan.includes.includes(part.id)
          const labelCls = on ? 'font-bold' : `font-semibold line-through ${muted}`
          return (
            <li key={part.id} className="flex items-start gap-2">
              {on
                ? <CheckCircle size={17} className={`mt-0.5 shrink-0 ${featured ? 'text-orange-400' : 'text-green-500'}`} />
                : <XCircle size={17} className={`mt-0.5 shrink-0 ${featured ? 'text-gray-500' : 'text-gray-300 dark:text-gray-600'}`} />}
              <span>
                {part.info ? <LabelWithInfo part={part} className={labelCls} /> : <span className={labelCls}>{part.label}</span>}
                <span className="sr-only">{on ? ' (incluido)' : ' (no incluido)'}</span>
                {on && <span className={`block text-xs mt-0.5 leading-snug ${muted}`}>{part.desc}</span>}
              </span>
            </li>
          )
        })}
      </ul>
      <Button
        variant={featured ? 'primary' : 'secondary'}
        className="w-full mt-6"
        disabled={disabled || loading}
        onClick={() => onChoose?.(plan)}
      >
        {loading ? <Loader2 size={16} className="animate-spin mx-auto" /> : (cta || 'Elegir este plan')}
      </Button>
      <p className="text-[11px] text-center mt-3 text-gray-400">14 días de garantía</p>
    </div>
  )
}
