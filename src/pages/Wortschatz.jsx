import React, { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookMarked, Play, Plus, Search, Trash2, Volume2, CheckCircle, Clock, Layers, Loader2, Users, Library, BookmarkCheck } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import Navbar from '../components/Layout/Navbar'
import Toast from '../components/UI/Toast'
import VocabReview from '../components/Vocab/VocabReview'
import { vocabFetch, useVocab, refreshVocab, applyCounts, saveWords, wordKey, speak, canSpeak } from '../utils/vocab'

const SOURCE = { kurs: 'Curso', pruefung: 'Examen', text: 'Texto', liste: 'Lista de tu profe', manual: 'Añadida por ti' }
const FILTERS = [['all', 'Todas'], ['due', 'Para hoy'], ['hard', 'Me cuestan'], ['learned', 'Aprendidas']]

function status(w) {
  if (w.learned) return { text: 'Aprendida', cls: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' }
  if (w.reviews === 0) return { text: 'Nueva', cls: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300' }
  if (w.due) return { text: 'Toca hoy', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' }
  const days = Math.max(1, Math.ceil((new Date(w.dueAt).getTime() - Date.now()) / 86400000))
  return { text: days === 1 ? 'Mañana' : `En ${days} días`, cls: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' }
}

function AddWord({ onAdded }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ de: '', es: '', example: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const added = await saveWords([{ ...f, source: 'manual' }])
      setMsg(added ? 'Palabra guardada.' : 'Esa palabra ya estaba en tu vocabulario.')
      setF({ de: '', es: '', example: '' })
      onAdded()
    } catch (err) { setMsg(err.message) }
    setBusy(false)
  }
  const input = 'w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2.5 text-sm text-gray-800 dark:text-gray-100'
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-2 text-sm font-bold text-orange-600 dark:text-orange-400 hover:underline">
        <Plus size={16} /> Añadir una palabra a mano
      </button>
    )
  }
  return (
    <form onSubmit={submit} className="card space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Alemán (con artículo)
          <input required value={f.de} onChange={e => setF({ ...f, de: e.target.value })} placeholder="der Termin" lang="de" className={`${input} mt-1`} />
        </label>
        <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Español
          <input required value={f.es} onChange={e => setF({ ...f, es: e.target.value })} placeholder="la cita" className={`${input} mt-1`} />
        </label>
      </div>
      <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">Frase de ejemplo (opcional)
        <input value={f.example} onChange={e => setF({ ...f, example: e.target.value })} placeholder="Ich habe morgen einen Termin beim Arzt." lang="de" className={`${input} mt-1`} />
      </label>
      <div className="flex items-center gap-3 flex-wrap">
        <button type="submit" disabled={busy} className="bg-orange-500 text-white font-bold px-5 py-2.5 rounded-xl hover:bg-orange-600 disabled:opacity-60">Guardar</button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-gray-500 dark:text-gray-400">Cerrar</button>
        {msg && <span className="text-sm text-gray-600 dark:text-gray-300" role="status">{msg}</span>}
      </div>
    </form>
  )
}

/** Listas que comparten los profes. `code` abre una directamente (enlace compartido). */
function TeacherLists({ code, onAdded }) {
  const vocab = useVocab()
  const [lists, setLists] = useState(null)
  const [open, setOpen] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    vocabFetch('/api/vocab/lists').then(d => setLists(d.lists)).catch(err => setError(err.message))
  }, [])
  const show = (c) => {
    setMsg(null); setError(null)
    vocabFetch(`/api/vocab/lists/${c}`).then(d => setOpen(d.list)).catch(err => setError(err.message))
  }
  useEffect(() => { if (code) show(code) }, [code])

  const addAll = async () => {
    setBusy(true)
    try {
      const d = await vocabFetch(`/api/vocab/lists/${open.code}/add`, { method: 'POST' })
      setMsg(d.added ? `${d.added} ${d.added === 1 ? 'palabra añadida' : 'palabras añadidas'} a tu vocabulario.` : 'Ya tenías todas las palabras de esta lista.')
      await refreshVocab()
      onAdded()
    } catch (err) { setError(err.message) }
    setBusy(false)
  }

  if (error && !open) return <p className="text-red-600 dark:text-red-300 text-sm">{error}</p>
  if (!lists) return <div className="flex justify-center py-10"><Loader2 className="animate-spin text-orange-500" /></div>

  if (open) {
    const missing = open.items.filter(i => !vocab.keys.has(wordKey(i.de))).length
    return (
      <div data-testid="vocab-list-open">
        <button onClick={() => { setOpen(null); setMsg(null) }} className="text-sm text-gray-500 dark:text-gray-400 hover:underline mb-3">← Todas las listas</button>
        <h2 className="text-xl font-extrabold text-gray-800 dark:text-gray-100">{open.title}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">
          {open.count} palabras{open.level ? ` · ${open.level}` : ''}{open.teacher ? ` · de ${open.teacher}` : ''}
        </p>
        {open.description && <p className="text-sm text-gray-600 dark:text-gray-300 mb-3">{open.description}</p>}
        <div className="flex items-center gap-3 flex-wrap my-4">
          {missing > 0 ? (
            <button onClick={addAll} disabled={busy} className="inline-flex items-center gap-2 bg-orange-500 text-white font-bold px-5 py-3 rounded-xl hover:bg-orange-600 disabled:opacity-60">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Añadir {missing === open.count ? 'toda la lista' : `las ${missing} que me faltan`}
            </button>
          ) : (
            <span className="inline-flex items-center gap-2 text-green-600 dark:text-green-400 font-bold"><BookmarkCheck size={18} /> Ya tienes toda la lista</span>
          )}
          {msg && <span className="text-sm text-gray-600 dark:text-gray-300" role="status">{msg}</span>}
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
        <ul className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
          {open.items.map((it, i) => (
            <li key={i} className="px-4 py-3">
              <p className="font-bold text-gray-800 dark:text-gray-100">{it.de} <span className="font-normal text-gray-500 dark:text-gray-400">— {it.es}</span></p>
              {it.example && <p className="text-sm italic text-gray-500 dark:text-gray-400">„{it.example}“</p>}
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (!lists.length) return <p className="text-gray-500 dark:text-gray-400">Tus profes todavía no han compartido ninguna lista.</p>
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      {lists.map(l => (
        <button key={l.code} onClick={() => show(l.code)} className="card text-left hover:shadow-lg transition-shadow">
          <p className="font-bold text-gray-800 dark:text-gray-100">{l.title}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">{l.count} palabras{l.level ? ` · ${l.level}` : ''}{l.teacher ? ` · ${l.teacher}` : ''}</p>
          {l.description && <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">{l.description}</p>}
        </button>
      ))}
    </div>
  )
}

export default function Wortschatz() {
  const { toast } = useAuth()
  const vocab = useVocab()
  const [params, setParams] = useSearchParams()
  const listCode = params.get('liste')
  const [reviewing, setReviewing] = useState(params.get('repasar') === '1')
  const [tab, setTab] = useState(listCode ? 'lists' : 'words')
  const [items, setItems] = useState(null)
  const [error, setError] = useState(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')

  const load = () => vocabFetch('/api/vocab').then(d => { setItems(d.items); applyCounts(d.counts) }).catch(err => setError(err.message))
  useEffect(() => { if (!reviewing) load() }, [reviewing])

  const remove = async (w) => {
    if (!window.confirm(`¿Quitar «${w.de}» de tu vocabulario? Perderás su avance.`)) return
    try {
      const d = await vocabFetch(`/api/vocab/${w.id}`, { method: 'DELETE' })
      setItems(list => list.filter(x => x.id !== w.id))
      applyCounts(d.counts, wordKey(w.de))
    } catch (err) { setError(err.message) }
  }

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (items || []).filter(w => {
      if (filter === 'due' && !w.due) return false
      if (filter === 'hard' && !(w.lapses > 0)) return false
      if (filter === 'learned' && !w.learned) return false
      return !needle || w.de.toLowerCase().includes(needle) || w.es.toLowerCase().includes(needle)
    })
  }, [items, q, filter])

  const exitReview = () => {
    setReviewing(false)
    if (params.get('repasar')) { params.delete('repasar'); setParams(params, { replace: true }) }
  }

  const minutes = Math.max(1, Math.round(Math.min(vocab.due, 15) / 3))

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <Toast toast={toast} />
      <main id="main" className="max-w-7xl md:pl-72 mx-auto px-4 sm:px-6 py-8">
        {reviewing ? <VocabReview onExit={exitReview} /> : (
          <>
            <div className="mb-6">
              <h1 className="text-3xl font-extrabold text-gray-800 dark:text-gray-100 flex items-center gap-3">
                <BookMarked className="text-orange-500" size={28} /> Mein Wortschatz
              </h1>
              <p className="text-gray-500 dark:text-gray-400 mt-1">
                Tus palabras guardadas. Las repasas justo antes de olvidarlas: al día siguiente, a los 3 días, a la semana…
              </p>
            </div>

            {error && <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl p-4 text-sm mb-6">{error}</div>}

            <div className="grid grid-cols-3 gap-3 sm:gap-4 mb-6">
              <div className="card text-center">
                <Layers size={22} className="text-orange-500 mx-auto mb-1" />
                <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100" data-testid="vocab-total">{vocab.total}</p>
                <p className="text-xs text-gray-400">Guardadas</p>
              </div>
              <div className="card text-center">
                <Clock size={22} className="text-amber-500 mx-auto mb-1" />
                <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100" data-testid="vocab-due">{vocab.due}</p>
                <p className="text-xs text-gray-400">Para hoy</p>
              </div>
              <div className="card text-center">
                <CheckCircle size={22} className="text-green-500 mx-auto mb-1" />
                <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100">{vocab.learned}</p>
                <p className="text-xs text-gray-400">Aprendidas</p>
              </div>
            </div>

            {vocab.due > 0 ? (
              <button onClick={() => setReviewing(true)} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-orange-500 text-white font-bold px-6 py-3.5 rounded-xl hover:bg-orange-600 mb-6">
                <Play size={18} /> Repasar ahora · {Math.min(vocab.due, 15)} palabras, unos {minutes} min
              </button>
            ) : vocab.total > 0 ? (
              <p className="inline-flex items-center gap-2 text-green-600 dark:text-green-400 font-bold mb-6"><CheckCircle size={18} /> Hoy ya no te toca ninguna. Vuelve mañana.</p>
            ) : null}

            <div className="flex gap-2 mb-5 border-b border-gray-200 dark:border-gray-700">
              {[['words', 'Mis palabras', BookMarked], ['lists', 'Listas de mis profes', Users]].map(([id, label, Icon]) => (
                <button key={id} onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px ${tab === id ? 'border-orange-500 text-orange-600 dark:text-orange-400' : 'border-transparent text-gray-500 dark:text-gray-400'}`}>
                  <Icon size={16} /> {label}
                </button>
              ))}
            </div>

            {tab === 'lists' && <TeacherLists code={listCode} onAdded={load} />}

            {tab === 'words' && (
              <>
                <div className="mb-4"><AddWord onAdded={load} /></div>

                {items && items.length === 0 && (
                  <div className="card text-center py-10">
                    <Library size={36} className="text-orange-400 mx-auto mb-3" />
                    <h2 className="text-lg font-bold text-gray-800 dark:text-gray-100">Aún no has guardado ninguna palabra</h2>
                    <p className="text-gray-500 dark:text-gray-400 mt-1 mb-5 max-w-md mx-auto">
                      En cada lección de tus Cursos hay una tabla de vocabulario: pulsa el marcador de la palabra que quieras aprender. También puedes tocar cualquier palabra de un texto.
                    </p>
                    <Link to="/cursos" className="inline-flex bg-orange-500 text-white font-bold px-6 py-3 rounded-xl hover:bg-orange-600">Ir a mis Cursos</Link>
                  </div>
                )}

                {items && items.length > 0 && (
                  <>
                    <div className="flex flex-wrap items-center gap-2 mb-4">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar una palabra" aria-label="Buscar una palabra"
                          className="w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 pl-9 pr-3 py-2.5 text-sm text-gray-800 dark:text-gray-100" />
                      </div>
                      {FILTERS.map(([id, label]) => (
                        <button key={id} onClick={() => setFilter(id)}
                          className={`px-3 py-2 rounded-xl text-sm font-bold ${filter === id ? 'bg-orange-500 text-white' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700'}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                    {shown.length === 0 ? <p className="text-gray-500 dark:text-gray-400">Ninguna palabra con ese filtro.</p> : (
                      <ul className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700" data-testid="vocab-words">
                        {shown.map(w => {
                          const st = status(w)
                          return (
                            <li key={w.id} className="flex items-start gap-3 px-4 py-3">
                              {canSpeak() && (
                                <button onClick={() => speak(w.de)} aria-label={`Escuchar ${w.de}`} className="mt-0.5 w-9 h-9 shrink-0 grid place-items-center rounded-full bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-300 hover:bg-orange-100">
                                  <Volume2 size={16} />
                                </button>
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-gray-800 dark:text-gray-100 break-words">{w.de}</p>
                                <p className="text-sm text-gray-600 dark:text-gray-300 break-words">{w.es}</p>
                                {w.note && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{w.note}</p>}
                                {w.example && <p className="text-xs italic text-gray-500 dark:text-gray-400 mt-0.5">„{w.example}“</p>}
                                <p className="text-[11px] text-gray-400 mt-1">{SOURCE[w.source] || ''}{w.level ? ` · ${w.level}` : ''}{w.lapses > 0 ? ` · fallada ${w.lapses} ${w.lapses === 1 ? 'vez' : 'veces'}` : ''}</p>
                              </div>
                              <span className={`shrink-0 text-xs font-bold px-2 py-1 rounded-full ${st.cls}`}>{st.text}</span>
                              <button onClick={() => remove(w)} aria-label={`Quitar ${w.de}`} className="shrink-0 w-9 h-9 grid place-items-center rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">
                                <Trash2 size={16} />
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </>
                )}
                {!items && !error && <div className="flex justify-center py-10"><Loader2 className="animate-spin text-orange-500" /></div>}
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}
