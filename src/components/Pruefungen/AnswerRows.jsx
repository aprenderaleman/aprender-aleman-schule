import React from 'react'
import { Check, X } from 'lucide-react'

/** Preguntas cerradas: respuesta dada, solución y si acertó. own = lo ve el propio alumno. */
export default function AnswerRows({ rows, firstLabel, own = false }) {
  const grid = 'sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_2rem] sm:gap-3 sm:items-start'
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden text-sm">
      <div className={`hidden ${grid} px-3 py-2 bg-gray-50 dark:bg-gray-900/40 text-xs font-bold text-gray-500 dark:text-gray-400`} aria-hidden="true">
        <span>{firstLabel}</span><span>{own ? 'Tu respuesta' : 'Respuesta del alumno'}</span><span>Correcta</span><span />
      </div>
      <ul>
        {rows.map((r, i) => (
          <li
            key={i}
            className={
              `${grid} px-3 py-2.5 border-t border-gray-100 dark:border-gray-700 first:border-t-0 sm:first:border-t break-words ` +
              (r.ok ? '' : 'bg-red-50 dark:bg-red-900/20')
            }
          >
            <div className="min-w-0 text-gray-800 dark:text-gray-100">
              {r.frage}
              {r.audioTranscript && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs font-bold text-purple-600 dark:text-purple-300">Transcripción del audio</summary>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap">{r.audioTranscript}</p>
                </details>
              )}
            </div>
            <div className="min-w-0 mt-1 sm:mt-0 text-gray-700 dark:text-gray-200">
              <span className="sm:hidden text-xs font-bold text-gray-500 dark:text-gray-400">{own ? 'Tú' : 'Alumno'}: </span>{r.antwort}
            </div>
            <div className="min-w-0 text-gray-700 dark:text-gray-200">
              <span className="sm:hidden text-xs font-bold text-gray-500 dark:text-gray-400">Correcta: </span>{r.loesung}
            </div>
            <div className="mt-1 sm:mt-0">
              {r.ok
                ? <Check size={16} className="text-green-600" aria-label="Correcta" />
                : <X size={16} className="text-red-600" aria-label="Incorrecta" />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
