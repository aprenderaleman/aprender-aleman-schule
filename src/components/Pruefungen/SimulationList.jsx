import React, { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ChevronRight, Clock, RefreshCw, Search } from 'lucide-react'
import { MODUL, fmtDate, reviewFetch } from '../../utils/examReviews'

/** Simulacros entregados por los alumnos (equipo docente). Solo consulta. */
export default function SimulationList() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') || ''
  const [text, setText] = useState(query)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  // La búsqueda va en la URL: al volver de un simulacro sigue puesta.
  useEffect(() => {
    if (text.trim() === query) return undefined
    const t = setTimeout(() => {
      const q = text.trim()
      setParams({ tab: 'simulacros', ...(q ? { q } : {}) }, { replace: true })
    }, 350)
    return () => clearTimeout(t)
  }, [text, query, setParams])

  useEffect(() => {
    let alive = true
    setError(''); setData(null)
    reviewFetch(`/api/admin/pruefungen/simulations?q=${encodeURIComponent(query)}`)
      .then(d => { if (alive) setData(d) })
      .catch(e => { if (alive) setError(e.message || 'No se pudieron cargar los simulacros.') })
    return () => { alive = false }
  }, [query])

  const rows = data?.simulations || []
  return (
    <div>
      <label className="relative block mb-4">
        <span className="sr-only">Buscar alumno</span>
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Buscar alumno por nombre o correo"
          className="w-full pl-10 pr-4 py-2.5 rounded-xl border-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 text-sm focus:outline-none focus:border-purple-500"
        />
      </label>

      {error && (
        <div role="alert" className="flex items-start gap-2 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-2xl p-4 text-sm">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" /> {error}
        </div>
      )}
      {!data && !error && (
        <div className="flex justify-center py-24"><RefreshCw className="animate-spin text-orange-500" size={32} /></div>
      )}
      {data && rows.length === 0 && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-10 text-center text-gray-500 dark:text-gray-400">
          {query ? `No hay simulacros terminados de «${query}».` : 'Todavía no se ha terminado ningún simulacro.'}
        </div>
      )}

      <ul className="space-y-3">
        {rows.map(r => (
          <li key={r.attemptId}>
            <Link
              to={`/revision-examenes/${r.attemptId}`}
              className="flex items-center gap-3 bg-white dark:bg-gray-800 rounded-2xl border-2 border-gray-200 dark:border-gray-700 p-4 transition-colors hover:border-purple-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              <div className="flex-1 min-w-0 grid gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="font-bold text-gray-800 dark:text-gray-100 truncate">{r.student.name}</p>
                  <p className="text-xs text-gray-400 truncate">{r.student.email}</p>
                </div>
                <div className="min-w-0 text-xs text-gray-500 dark:text-gray-400">
                  <p className="font-bold text-sm text-purple-600 dark:text-purple-300">{r.level} · {MODUL[r.module] || r.module}</p>
                  <p className="truncate">{r.examTitle}</p>
                  <p className="inline-flex items-center gap-1 mt-0.5"><Clock size={11} /> {fmtDate(r.finishedAt)}</p>
                </div>
                <ResultPill pct={r.pct} score={r.score} maxScore={r.maxScore} passed={r.passed} />
              </div>
              <ChevronRight size={18} className="shrink-0 text-gray-400" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      {data?.limited && (
        <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">Se muestran los 200 más recientes. Busca al alumno para ver los anteriores.</p>
      )}
    </div>
  )
}

export function ResultPill({ pct, score, maxScore, passed }) {
  return (
    <span className={
      'justify-self-start inline-flex items-center text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ' +
      (passed
        ? 'text-green-700 dark:text-green-300 bg-green-50 dark:bg-green-900/30'
        : 'text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-900/30')
    }>
      {pct} % · {score}/{maxScore}
    </span>
  )
}
