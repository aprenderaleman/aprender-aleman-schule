import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Volume2, CheckCircle, XCircle, RotateCcw, Loader2, Keyboard } from 'lucide-react'
import { vocabFetch, refreshVocab, speak, canSpeak, checkAnswer, canWrite } from '../../utils/vocab'

const SESSION_SIZE = 15
const WRITE_FROM_STEP = 2   // las dos primeras veces basta reconocerla

const nextText = d => (d <= 0 ? 'Volverá a salir en unos minutos' : d === 1 ? 'Vuelve mañana' : `Vuelve en ${d} días`)

/**
 * Sesión de repaso: unas 15 palabras, unos 5 minutos.
 * Palabras nuevas → reconocer (alemán → español). A partir del tercer
 * acierto → escribirla en alemán, con su artículo.
 */
export default function VocabReview({ onExit }) {
  const [queue, setQueue] = useState(null)
  const [error, setError] = useState(null)
  const [i, setI] = useState(0)
  const [phase, setPhase] = useState('ask')       // ask | shown | result
  const [answer, setAnswer] = useState('')
  const [verdict, setVerdict] = useState(null)    // { ok, articulo, next, learnedNow }
  const [stats, setStats] = useState({ ok: 0, ko: 0, learned: 0 })
  const [left, setLeft] = useState(0)
  const inputRef = useRef(null)

  const load = () => {
    setQueue(null); setError(null); setI(0); setPhase('ask'); setAnswer(''); setVerdict(null); setStats({ ok: 0, ko: 0, learned: 0 })
    vocabFetch(`/api/vocab/due?limit=${SESSION_SIZE}`)
      .then(d => { setQueue(d.items); setLeft(Math.max(0, (d.counts?.due || 0) - d.items.length)) })
      .catch(err => setError(err.message))
  }
  useEffect(load, [])

  const card = queue?.[i]
  const mode = card && card.step >= WRITE_FROM_STEP && canWrite(card.de) ? 'write' : 'flip'

  useEffect(() => { if (card && mode === 'write' && phase === 'ask') inputRef.current?.focus() }, [card, mode, phase])

  const grade = async (ok, extra = {}) => {
    let res = null
    // Una palabra fallada vuelve a salir al final: ese segundo intento no cuenta.
    if (!card.retry) {
      try { res = await vocabFetch(`/api/vocab/${card.id}/review`, { method: 'POST', body: { ok, mode } }) } catch (err) { setError(err.message); return }
      setStats(s => ({ ok: s.ok + (ok ? 1 : 0), ko: s.ko + (ok ? 0 : 1), learned: s.learned + (res.learnedNow ? 1 : 0) }))
    }
    if (!ok && !card.retry) setQueue(q => [...q, { ...card, retry: true, step: 0 }])
    setVerdict({ ok, ...extra, next: res ? res.nextInDays : null, learnedNow: !!res?.learnedNow })
    setPhase('result')
    if (canSpeak()) speak(card.de)
  }

  const submitWrite = (e) => {
    e.preventDefault()
    if (!answer.trim()) return
    const r = checkAnswer(answer, card.de)
    grade(r.ok, { articulo: r.articulo, typed: answer })
  }

  // «Me equivoqué al teclear»: corrige el fallo recién apuntado.
  const overrideOk = async () => {
    try {
      const res = await vocabFetch(`/api/vocab/${card.id}/review`, { method: 'POST', body: { ok: true, mode, fix: true } })
      setStats(s => ({ ok: s.ok + 1, ko: Math.max(0, s.ko - 1), learned: s.learned + (res.learnedNow ? 1 : 0) }))
      setQueue(q => q.filter((c, n) => !(n > i && c.id === card.id && c.retry)))
      setVerdict(v => ({ ...v, ok: true, next: res.nextInDays, learnedNow: !!res.learnedNow, overridden: true }))
    } catch (err) { setError(err.message) }
  }

  const next = () => { setI(n => n + 1); setPhase('ask'); setAnswer(''); setVerdict(null) }

  useEffect(() => {
    const onKey = (e) => {
      if (e.target?.tagName === 'INPUT') { if (e.key === 'Enter' && phase === 'result') { e.preventDefault(); next() } return }
      if (!card) return
      if (phase === 'result' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); next() }
      else if (mode === 'flip' && phase === 'ask' && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setPhase('shown') }
      else if (mode === 'flip' && phase === 'shown' && e.key === '1') grade(false)
      else if (mode === 'flip' && phase === 'shown' && e.key === '2') grade(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const exit = () => { refreshVocab(); onExit() }

  if (error) {
    return (
      <div className="max-w-lg mx-auto text-center py-12">
        <p className="text-red-600 dark:text-red-300 mb-4">{error}</p>
        <button onClick={exit} className="bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-bold px-5 py-3 rounded-xl">Volver</button>
      </div>
    )
  }
  if (!queue) return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-orange-500" size={28} /></div>

  if (!queue.length) {
    return (
      <div className="max-w-lg mx-auto text-center py-12">
        <div className="text-5xl mb-3">✅</div>
        <h2 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-2">Hoy no te toca ninguna palabra</h2>
        <p className="text-gray-500 dark:text-gray-400 mb-6">Vuelve mañana o guarda palabras nuevas en tus Cursos.</p>
        <button onClick={exit} className="bg-orange-500 text-white font-bold px-6 py-3 rounded-xl hover:bg-orange-600">Volver a mi vocabulario</button>
      </div>
    )
  }

  if (!card) {
    const total = stats.ok + stats.ko
    const pct = total ? Math.round((stats.ok / total) * 100) : 0
    return (
      <div className="max-w-lg mx-auto text-center py-10" data-testid="vocab-done">
        <div className="text-6xl mb-3">{pct >= 80 ? '🎉' : pct >= 50 ? '👍' : '💪'}</div>
        <h2 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-1">¡Repaso terminado!</h2>
        <p className="text-gray-500 dark:text-gray-400 mb-6">
          {stats.learned > 0 ? `${stats.learned} ${stats.learned === 1 ? 'palabra pasa' : 'palabras pasan'} a «aprendidas». ` : ''}
          {left > 0 ? `Te quedan ${left} para hoy.` : 'Has terminado las de hoy.'}
        </p>
        <div className="flex justify-center gap-8 mb-8">
          <div><p className="text-3xl font-bold text-green-500">{stats.ok}</p><p className="text-sm text-gray-400">Las sabías</p></div>
          <div><p className="text-3xl font-bold text-red-500">{stats.ko}</p><p className="text-sm text-gray-400">A repetir</p></div>
          <div><p className="text-3xl font-bold text-orange-500">{pct}%</p><p className="text-sm text-gray-400">Aciertos</p></div>
        </div>
        <div className="flex justify-center gap-3 flex-wrap">
          {left > 0 && (
            <button onClick={load} className="bg-orange-500 text-white px-6 py-3 rounded-xl font-bold hover:bg-orange-600 inline-flex items-center gap-2">
              <RotateCcw size={18} /> Seguir con {Math.min(left, SESSION_SIZE)} más
            </button>
          )}
          <button onClick={exit} className="bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-6 py-3 rounded-xl font-bold hover:bg-gray-300 dark:hover:bg-gray-600">
            Terminar
          </button>
        </div>
      </div>
    )
  }

  const audioBtn = canSpeak() && (
    <button type="button" onClick={() => speak(card.de)} aria-label={`Escuchar ${card.de}`}
      className="w-11 h-11 grid place-items-center rounded-full bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-300 hover:bg-orange-200">
      <Volume2 size={20} />
    </button>
  )
  const details = (
    <>
      {card.note && <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">{card.note}</p>}
      {card.example && <p className="mt-3 bg-gray-50 dark:bg-gray-700/50 rounded-xl p-3 text-sm italic text-gray-600 dark:text-gray-300">„{card.example}“</p>}
    </>
  )

  return (
    <div className="max-w-lg mx-auto" data-testid="vocab-review">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={exit} aria-label="Salir del repaso" className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><ArrowLeft size={20} /></button>
        <div className="flex-1">
          <div className="flex justify-between text-sm mb-1">
            <span className="font-semibold text-gray-600 dark:text-gray-300 inline-flex items-center gap-1.5">
              {mode === 'write' ? <><Keyboard size={14} /> Escríbela en alemán</> : 'Repaso de hoy'}
            </span>
            <span className="text-gray-400">{Math.min(i + 1, queue.length)} / {queue.length}</span>
          </div>
          <div className="bg-gray-200 dark:bg-gray-700 rounded-full h-2 overflow-hidden">
            <div className="bg-orange-500 h-full rounded-full transition-all" style={{ width: `${(i / queue.length) * 100}%` }} />
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-lg border-2 border-orange-200 dark:border-orange-800 p-6 sm:p-8 min-h-[260px] flex flex-col items-center justify-center text-center">
        {mode === 'flip' && (
          <>
            <span className="text-xs font-bold text-orange-400 uppercase tracking-wider mb-3">Deutsch</span>
            <p className="text-3xl font-extrabold text-gray-800 dark:text-gray-100 break-words" data-testid="vocab-front">{card.de}</p>
            <div className="mt-3">{audioBtn}</div>
            {phase !== 'ask' && (
              <div className="mt-5 pt-5 border-t border-gray-200 dark:border-gray-700 w-full">
                <p className="text-2xl font-bold text-blue-600 dark:text-blue-300">{card.es}</p>
                {details}
              </div>
            )}
          </>
        )}

        {mode === 'write' && (
          <>
            <span className="text-xs font-bold text-blue-400 uppercase tracking-wider mb-3">¿Cómo se dice en alemán?</span>
            <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 break-words" data-testid="vocab-front">{card.es}</p>
            {phase === 'ask' ? (
              <form onSubmit={submitWrite} className="mt-5 w-full">
                <input
                  ref={inputRef}
                  value={answer}
                  onChange={e => setAnswer(e.target.value)}
                  aria-label="Tu respuesta en alemán"
                  placeholder="Escribe la palabra, con su artículo"
                  autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} lang="de"
                  className="w-full rounded-xl border-2 border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-4 py-3 text-lg text-center text-gray-800 dark:text-gray-100 focus:border-orange-500 outline-none"
                />
                <div className="flex justify-center gap-1.5 mt-2" aria-label="Letras alemanas">
                  {['ä', 'ö', 'ü', 'ß'].map(ch => (
                    <button key={ch} type="button" onClick={() => { setAnswer(a => a + ch); inputRef.current?.focus() }}
                      className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold hover:bg-gray-200">{ch}</button>
                  ))}
                </div>
                <div className="flex gap-2 mt-4">
                  <button type="button" onClick={() => grade(false, { typed: '' })} className="flex-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold py-3 rounded-xl">No la sé</button>
                  <button type="submit" disabled={!answer.trim()} className="flex-1 bg-orange-500 text-white font-bold py-3 rounded-xl hover:bg-orange-600 disabled:opacity-50">Comprobar</button>
                </div>
              </form>
            ) : (
              <div className="mt-5 pt-5 border-t border-gray-200 dark:border-gray-700 w-full">
                {!verdict?.ok && verdict?.typed && <p className="text-sm text-red-500 line-through mb-1">{verdict.typed}</p>}
                <p className="text-2xl font-bold text-gray-800 dark:text-gray-100 inline-flex items-center gap-3">{card.de} {audioBtn}</p>
                {verdict?.articulo && <p className="text-sm text-amber-600 dark:text-amber-400 mt-1">Casi: revisa el artículo.</p>}
                {details}
              </div>
            )}
          </>
        )}
      </div>

      <div className="mt-6" aria-live="polite">
        {mode === 'flip' && phase === 'ask' && (
          <button onClick={() => setPhase('shown')} className="w-full bg-orange-500 text-white font-bold py-3.5 rounded-xl hover:bg-orange-600">Ver la traducción</button>
        )}
        {mode === 'flip' && phase === 'shown' && (
          <div className="flex gap-3">
            <button onClick={() => grade(false)} className="flex-1 inline-flex items-center justify-center gap-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-300 font-bold py-3.5 rounded-xl hover:bg-red-100">
              <XCircle size={18} /> No la sabía
            </button>
            <button onClick={() => grade(true)} className="flex-1 inline-flex items-center justify-center gap-2 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 font-bold py-3.5 rounded-xl hover:bg-green-100">
              <CheckCircle size={18} /> La sabía
            </button>
          </div>
        )}
        {phase === 'result' && verdict && (
          <div>
            <p className={`text-center font-bold mb-3 ${verdict.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-300'}`} data-testid="vocab-verdict">
              {verdict.ok ? '¡Correcto!' : 'Todavía no'}
              {verdict.next != null && <span className="font-normal text-gray-500 dark:text-gray-400"> · {verdict.learnedNow ? 'Palabra aprendida 🎉' : nextText(verdict.next)}</span>}
            </p>
            <button onClick={next} className="w-full bg-orange-500 text-white font-bold py-3.5 rounded-xl hover:bg-orange-600">Siguiente</button>
            {mode === 'write' && !verdict.ok && verdict.typed && !card.retry && !verdict.overridden && (
              <button onClick={overrideOk} className="block mx-auto mt-3 text-sm text-gray-500 dark:text-gray-400 underline">Me equivoqué al teclear: contarla como correcta</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
