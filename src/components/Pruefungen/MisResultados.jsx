import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { MODUL, fmtDay, reviewFetch } from '../../utils/examReviews'
import { ResultPill } from './SimulationList'

const FIRST = 5

/** Simulacros y exámenes ya entregados por el alumno, para volver a abrirlos. */
export default function MisResultados() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(false)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let alive = true
    reviewFetch('/api/pruefungen/attempts?limit=100')
      .then(d => { if (alive) setRows((d.attempts || []).filter(a => a.finishedAt)) })
      .catch(() => { if (alive) setError(true) })
    return () => { alive = false }
  }, [])

  if (!rows && !error) return null
  return (
    <section className="mb-8" aria-labelledby="mis-resultados">
      <h2 id="mis-resultados" className="text-xl font-bold text-gray-800 dark:text-gray-100 mb-1">Mis resultados</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
        {error ? 'No se pudieron cargar tus resultados. Recarga la página.'
          : rows.length ? 'Abre un examen para ver tus respuestas, las soluciones y la corrección.'
            : 'Cuando termines un simulacro, podrás volver a abrir aquí su corrección.'}
      </p>
      {rows?.length > 0 && (
        <ul className="space-y-2">
          {(all ? rows : rows.slice(0, FIRST)).map(r => (
            <li key={r.id}>
              <Link
                to={`/pruefungen/ergebnis/${r.id}`}
                className="flex items-center gap-3 bg-white dark:bg-gray-800 rounded-xl border-2 border-gray-100 dark:border-gray-700 px-4 py-3 hover:border-indigo-300 dark:hover:border-indigo-700 transition"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-gray-800 dark:text-gray-100">{r.level} · {MODUL[r.module] || r.module}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{r.mode === 'real' ? 'Examen real' : 'Simulacro'} · {fmtDay(r.finishedAt)}</p>
                </div>
                {r.inReview
                  ? <span className="text-xs font-bold px-2.5 py-1 rounded-full text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30">En revisión</span>
                  : <ResultPill pct={Number(r.maxScore) > 0 ? Math.round((Number(r.score) / Number(r.maxScore)) * 100) : 0} score={Number(r.score)} maxScore={Number(r.maxScore)} passed={!!r.passed} />}
                <ChevronRight size={16} className="shrink-0 text-gray-400" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rows?.length > FIRST && (
        <button type="button" onClick={() => setAll(v => !v)} className="mt-3 text-sm font-bold text-indigo-600 dark:text-indigo-300 hover:underline">
          {all ? 'Ver menos' : `Ver todos (${rows.length})`}
        </button>
      )}
    </section>
  )
}
