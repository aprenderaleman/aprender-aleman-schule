import React from 'react'
import { Link } from 'react-router-dom'
import { BookMarked, Play, CheckCircle } from 'lucide-react'
import { useVocab } from '../../utils/vocab'

/**
 * Repaso diario de vocabulario en el panel: cuántas palabras tocan hoy y un
 * botón para repasarlas (unos 5 minutos). Sin palabras guardadas, explica
 * cómo empezar.
 */
export default function VocabToday() {
  const v = useVocab()
  if (!v.loaded || !v.available) return null
  const batch = Math.min(v.due, 15)
  const minutes = Math.max(1, Math.round(batch / 3))

  return (
    <section className="card mb-8 flex items-center gap-4 flex-wrap" aria-labelledby="vocab-today" data-testid="vocab-today">
      <div className="w-12 h-12 shrink-0 grid place-items-center rounded-2xl bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-300">
        <BookMarked size={24} />
      </div>
      <div className="flex-1 min-w-[200px]">
        <h2 id="vocab-today" className="font-bold text-gray-800 dark:text-gray-100">
          {v.total === 0 ? 'Empieza tu vocabulario' : v.due > 0 ? `Tu repaso de hoy: ${v.due} ${v.due === 1 ? 'palabra' : 'palabras'}` : 'Vocabulario al día'}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {v.total === 0
            ? 'Guarda las palabras de tus Cursos y repásalas 5 minutos al día.'
            : v.due > 0
              ? `${minutes === 1 ? 'Un minuto' : `Unos ${minutes} minutos`}. Has repasado ${v.daysThisWeek} de los últimos 7 días.`
              : `Hoy no te toca ninguna. ${v.learned} de ${v.total} aprendidas · ${v.daysThisWeek} de los últimos 7 días con repaso.`}
        </p>
      </div>
      {v.total === 0 ? (
        <Link to="/cursos" className="inline-flex items-center gap-2 bg-orange-500 text-white font-bold px-5 py-3 rounded-xl hover:bg-orange-600">Ir a mis Cursos</Link>
      ) : v.due > 0 ? (
        <Link to="/wortschatz?repasar=1" className="inline-flex items-center gap-2 bg-orange-500 text-white font-bold px-5 py-3 rounded-xl hover:bg-orange-600">
          <Play size={16} /> Repasar ahora
        </Link>
      ) : (
        <Link to="/wortschatz" className="inline-flex items-center gap-2 text-green-600 dark:text-green-400 font-bold"><CheckCircle size={18} /> Ver mis palabras</Link>
      )}
    </section>
  )
}
