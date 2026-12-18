import React, { useEffect, useState } from 'react'
import { BookMarked } from 'lucide-react'

const API_URL = import.meta.env.VITE_API_URL || ''
const SOURCE = { kurs: 'Cursos', pruefung: 'Exámenes', text: 'Textos', liste: 'Listas de profes', manual: 'A mano' }

function Stat({ value, label, hint }) {
  return (
    <div className="bg-gray-50 dark:bg-gray-700/50 rounded-xl p-4">
      <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100">{value}</p>
      <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">{label}</p>
      {hint && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{hint}</p>}
    </div>
  )
}

/** Administración: ¿los alumnos guardan, repasan y recuerdan palabras? */
export default function VocabMetrics() {
  const [d, setD] = useState(null)
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    fetch(`${API_URL}/api/admin/vocab/metrics`, { headers: { Authorization: `Bearer ${localStorage.getItem('auth_token')}` } })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setD)
      .catch(() => setHidden(true))
  }, [])

  if (hidden || !d) return null
  const pct = (n, of) => (of > 0 ? `${Math.round((n / of) * 100)} %` : '—')
  const ret = r => (r.pct == null ? '—' : `${r.pct} %`)

  return (
    <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 mt-8" data-testid="vocab-metrics">
      <h2 className="text-lg font-extrabold text-gray-800 dark:text-gray-100 flex items-center gap-2 mb-1">
        <BookMarked size={20} className="text-orange-500" /> Vocabulario de los alumnos
      </h2>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Si guardan palabras, si las repasan y si las recuerdan.</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat value={d.savers} label="Alumnos con palabras guardadas" hint={`${pct(d.savers, d.activeStudents)} de los ${d.activeStudents} activos en 30 días`} />
        <Stat value={d.steadyReviewers} label="Repasan 3 o más días por semana" hint={`${d.reviewersThisWeek} repasaron algún día esta semana`} />
        <Stat value={ret(d.retentionMonth)} label="Recuerdan al mes" hint={`${d.retentionMonth.reviews} repasos de palabras con 30 días o más`} />
        <Stat value={ret(d.retentionWeek)} label="Recuerdan a la semana" hint={`${d.retentionWeek.reviews} repasos de palabras con 7 días o más`} />
        <Stat value={d.words} label="Palabras guardadas" hint={`${d.learned} ya aprendidas`} />
        <Stat
          value={d.sims.students ? `${d.sims.before} % → ${d.sims.after} %` : '—'}
          label="Simulacros antes y después"
          hint={d.sims.students ? `Media de ${d.sims.students} ${d.sims.students === 1 ? 'alumno' : 'alumnos'}. Es un indicio, no una prueba.` : 'Aún no hay alumnos con simulacros antes y después'}
        />
      </div>
      {d.bySource.length > 0 && (
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-4">
          De dónde vienen las palabras: {d.bySource.map(s => `${SOURCE[s.source] || s.source} ${s.n}`).join(' · ')}
        </p>
      )}
    </section>
  )
}
