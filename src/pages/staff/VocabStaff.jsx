import React, { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BookMarked, Plus, Search, RefreshCw, Copy, Check, Pencil, Trash2, ArrowLeft } from 'lucide-react'
import { reviewFetch, fmtDate } from '../../utils/examReviews'

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
const input = 'w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2.5 text-sm text-gray-800 dark:text-gray-100'
const box = 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl p-4 text-sm'

/** «alemán = español | frase de ejemplo» por línea → items. */
export function parseLines(text) {
  return String(text || '').split('\n').map(line => {
    const [pair, example] = line.split('|')
    const m = pair.split(/\s*(?:=|\t|;)\s*/)
    if (m.length < 2) return null
    const de = m[0].trim()
    const es = m.slice(1).join(' ').trim()
    return de && es ? { de, es, example: (example || '').trim() || null } : null
  }).filter(Boolean)
}
const toLines = items => items.map(i => `${i.de} = ${i.es}${i.example ? ` | ${i.example}` : ''}`).join('\n')

function ListEditor({ list, onDone }) {
  const [f, setF] = useState({ title: list?.title || '', level: list?.level || '', description: list?.description || '', lines: list ? toLines(list.items) : '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const items = parseLines(f.lines)
  const bad = f.lines.split('\n').filter(l => l.trim()).length - items.length

  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const body = { title: f.title, level: f.level || null, description: f.description, items }
      if (list) await reviewFetch(`/api/admin/vocab/lists/${list.id}`, { method: 'PUT', body })
      else await reviewFetch('/api/admin/vocab/lists', { method: 'POST', body })
      onDone(true)
    } catch (err) { setError(err.message) }
    setBusy(false)
  }

  return (
    <form onSubmit={save} className="space-y-4 max-w-2xl">
      <button type="button" onClick={() => onDone(false)} className="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:underline"><ArrowLeft size={14} /> Volver a las listas</button>
      <h2 className="text-xl font-extrabold text-gray-800 dark:text-gray-100">{list ? 'Editar lista' : 'Nueva lista'}</h2>
      <div className="grid sm:grid-cols-[1fr_120px] gap-3">
        <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Título
          <input required value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="B1 · Arbeit und Beruf" className={`${input} mt-1`} />
        </label>
        <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Nivel
          <select value={f.level} onChange={e => setF({ ...f, level: e.target.value })} className={`${input} mt-1`}>
            <option value="">—</option>
            {LEVELS.map(l => <option key={l}>{l}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Para qué es (opcional)
        <input value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="Palabras de la clase del martes" className={`${input} mt-1`} />
      </label>
      <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Palabras: una por línea
        <textarea required rows={10} value={f.lines} onChange={e => setF({ ...f, lines: e.target.value })} lang="de"
          placeholder={'die Bewerbung = la solicitud de empleo\nsich bewerben um = solicitar | Ich bewerbe mich um die Stelle.'}
          className={`${input} mt-1 font-mono`} />
      </label>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Formato: <code>alemán = español</code>. Si quieres una frase de ejemplo, añádela tras una barra: <code>| frase</code>.
        {' '}<strong>{items.length}</strong> {items.length === 1 ? 'palabra reconocida' : 'palabras reconocidas'}
        {bad > 0 && <span className="text-red-600 dark:text-red-300"> · {bad} {bad === 1 ? 'línea sin' : 'líneas sin'} «=»</span>}.
      </p>
      {error && <div className={box}>{error}</div>}
      <button type="submit" disabled={busy || !items.length} className="bg-emerald-600 text-white font-bold px-5 py-3 rounded-xl hover:bg-emerald-700 disabled:opacity-60">
        {list ? 'Guardar cambios' : 'Crear lista'}
      </button>
    </form>
  )
}

function Lists() {
  const [lists, setLists] = useState(null)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null)   // null | 'new' | list
  const [copied, setCopied] = useState(null)
  const load = () => reviewFetch('/api/admin/vocab/lists').then(d => setLists(d.lists)).catch(err => setError(err.message))
  useEffect(() => { load() }, [])

  const link = l => `${window.location.origin}/wortschatz?liste=${l.code}`
  const copy = async (l) => {
    try { await navigator.clipboard.writeText(link(l)); setCopied(l.id); setTimeout(() => setCopied(null), 2000) } catch { window.prompt('Copia el enlace:', link(l)) }
  }
  const remove = async (l) => {
    if (!window.confirm(`¿Borrar la lista «${l.title}»? Los alumnos conservan las palabras que ya guardaron.`)) return
    try { await reviewFetch(`/api/admin/vocab/lists/${l.id}`, { method: 'DELETE' }); load() } catch (err) { setError(err.message) }
  }

  if (editing) return <ListEditor list={editing === 'new' ? null : editing} onDone={(changed) => { setEditing(null); if (changed) load() }} />
  return (
    <div>
      <button onClick={() => setEditing('new')} className="inline-flex items-center gap-2 bg-emerald-600 text-white font-bold px-5 py-3 rounded-xl hover:bg-emerald-700 mb-5">
        <Plus size={16} /> Nueva lista
      </button>
      {error && <div className={`${box} mb-4`}>{error}</div>}
      {!lists && !error && <RefreshCw className="animate-spin text-gray-400" />}
      {lists && lists.length === 0 && <p className="text-gray-500 dark:text-gray-400">Todavía no hay listas. Crea una y comparte el enlace con tu grupo.</p>}
      <div className="space-y-3" data-testid="staff-lists">
        {(lists || []).map(l => (
          <div key={l.id} className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="font-bold text-gray-800 dark:text-gray-100">{l.title}</p>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {l.count} palabras{l.level ? ` · ${l.level}` : ''}{l.teacher ? ` · ${l.teacher}` : ''} · {l.students} {l.students === 1 ? 'alumno la añadió' : 'alumnos la añadieron'}
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => copy(l)} className="inline-flex items-center gap-1.5 text-sm font-bold px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300">
                  {copied === l.id ? <><Check size={14} /> Copiado</> : <><Copy size={14} /> Copiar enlace</>}
                </button>
                <button onClick={() => setEditing(l)} aria-label={`Editar ${l.title}`} className="w-9 h-9 grid place-items-center rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"><Pencil size={15} /></button>
                <button onClick={() => remove(l)} aria-label={`Borrar ${l.title}`} className="w-9 h-9 grid place-items-center rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"><Trash2 size={15} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Students() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') || '')
  const [rows, setRows] = useState(null)
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  const search = (term) => {
    setLoading(true); setError(null)
    reviewFetch(`/api/admin/vocab/students${term ? `?q=${encodeURIComponent(term)}` : ''}`)
      .then(d => setRows(d.students)).catch(err => setError(err.message)).finally(() => setLoading(false))
  }
  useEffect(() => { search(params.get('q') || '') }, [])
  const submit = (e) => {
    e.preventDefault()
    const next = new URLSearchParams(params)
    if (q.trim()) next.set('q', q.trim()); else next.delete('q')
    setParams(next, { replace: true })
    search(q.trim())
  }
  const open = (s) => reviewFetch(`/api/admin/vocab/students/${encodeURIComponent(s.userId)}`).then(setDetail).catch(err => setError(err.message))

  if (detail) {
    return (
      <div data-testid="staff-student">
        <button onClick={() => setDetail(null)} className="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:underline mb-3"><ArrowLeft size={14} /> Volver a los alumnos</button>
        <p className="font-bold text-gray-800 dark:text-gray-100">{detail.student.name}</p>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{detail.student.email} · {detail.counts.total} guardadas · {detail.counts.learned} aprendidas · {detail.counts.due} pendientes hoy</p>
        <h2 className="font-extrabold text-gray-800 dark:text-gray-100 mb-2">Las que más le cuestan</h2>
        {detail.hardest.length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">Todavía no ha fallado ninguna palabra en sus repasos.</p> : (
          <ul className="mb-6 divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
            {detail.hardest.map(w => (
              <li key={w.id} className="px-4 py-2.5 flex justify-between gap-3">
                <span><strong className="text-gray-800 dark:text-gray-100">{w.de}</strong> <span className="text-gray-500 dark:text-gray-400">— {w.es}</span></span>
                <span className="shrink-0 text-sm font-bold text-red-600 dark:text-red-300">{w.lapses} {w.lapses === 1 ? 'fallo' : 'fallos'}</span>
              </li>
            ))}
          </ul>
        )}
        <h2 className="font-extrabold text-gray-800 dark:text-gray-100 mb-2">Todas sus palabras</h2>
        <ul className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
          {detail.words.map(w => (
            <li key={w.id} className="px-4 py-2.5 flex justify-between gap-3 text-sm">
              <span><strong className="text-gray-800 dark:text-gray-100">{w.de}</strong> <span className="text-gray-500 dark:text-gray-400">— {w.es}</span></span>
              <span className="shrink-0 text-gray-500 dark:text-gray-400">{w.learned ? 'Aprendida' : w.reviews === 0 ? 'Sin repasar' : `${w.reviews} repasos`}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <div>
      <form onSubmit={submit} className="flex gap-2 mb-5 max-w-xl">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Nombre o correo del alumno" aria-label="Nombre o correo del alumno" className={`${input} flex-1 min-w-0`} />
        <button type="submit" disabled={loading} className="inline-flex items-center gap-2 bg-emerald-600 text-white font-bold px-5 py-2.5 rounded-xl hover:bg-emerald-700 disabled:opacity-60">
          {loading ? <RefreshCw size={16} className="animate-spin" /> : <Search size={16} />} Buscar
        </button>
      </form>
      {error && <div className={`${box} mb-4`}>{error}</div>}
      {rows && rows.length === 0 && <p className="text-gray-500 dark:text-gray-400">Ningún alumno con vocabulario guardado{params.get('q') ? ' para esa búsqueda' : ''}.</p>}
      <div className="space-y-2" data-testid="staff-students">
        {(rows || []).map(s => (
          <button key={s.userId} onClick={() => open(s)} className="w-full text-left bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 hover:shadow-md transition-shadow">
            <p className="font-bold text-gray-800 dark:text-gray-100">{s.name}</p>
            <p className="text-sm text-gray-500 dark:text-gray-400 break-all">{s.email}</p>
            <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
              {s.total} guardadas · {s.learned} aprendidas · {s.due} pendientes · {s.lapses} fallos · repasó {s.daysThisWeek} de los últimos 7 días
              {s.lastReviewedAt ? ` · último repaso ${fmtDate(s.lastReviewedAt)}` : ''}
            </p>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Equipo docente: listas de vocabulario para los grupos y vocabulario de cada alumno. */
export default function VocabStaff() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'alumnos' ? 'alumnos' : 'listas'
  return (
    <div className="max-w-4xl mx-auto">
      <h1 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 flex items-center gap-2">
        <BookMarked size={22} className="text-emerald-600" /> Vocabulario de los alumnos
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-5">
        Prepara listas de palabras para tu grupo y mira qué palabras le cuestan a cada alumno.
      </p>
      <div className="flex gap-2 mb-5 border-b border-gray-200 dark:border-gray-700">
        {[['listas', 'Listas para mis grupos'], ['alumnos', 'Alumnos']].map(([id, label]) => (
          <button key={id} onClick={() => setParams(id === 'listas' ? {} : { tab: id }, { replace: true })}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 -mb-px ${tab === id ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300' : 'border-transparent text-gray-500 dark:text-gray-400'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'listas' ? <Lists /> : <Students />}
    </div>
  )
}
