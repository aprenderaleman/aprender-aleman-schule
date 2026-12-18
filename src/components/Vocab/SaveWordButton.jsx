import React, { useState } from 'react'
import { BookmarkPlus, BookmarkCheck, Loader2 } from 'lucide-react'
import { useVocab, saveWords, wordKey } from '../../utils/vocab'
import './vocab.css'

/**
 * Botón «guardar en mi vocabulario» para una palabra concreta.
 * `item`: { de, es, example?, note?, source?, sourceRef?, level? }
 */
export default function SaveWordButton({ item, className = '', label = false }) {
  const vocab = useVocab()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (!vocab.available || !item?.de || !item?.es) return null
  const saved = vocab.keys.has(wordKey(item.de))

  const save = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (saved || busy) return
    setBusy(true); setError(null)
    try { await saveWords([item]) } catch (err) { setError(err.message) }
    setBusy(false)
  }

  const title = error || (saved ? 'Ya está en tu vocabulario' : 'Guardar en mi vocabulario')
  return (
    <button
      type="button"
      onClick={save}
      disabled={saved || busy}
      title={title}
      aria-label={`${title}: ${item.de}`}
      data-no-tap
      className={`vocab-save${saved ? ' is-saved' : ''}${error ? ' is-error' : ''} ${className}`}
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : saved ? <BookmarkCheck size={16} /> : <BookmarkPlus size={16} />}
      {label && <span>{saved ? 'Guardada' : 'Guardar'}</span>}
    </button>
  )
}

/** Guarda de una vez todas las palabras de una tabla. */
export function SaveAllButton({ items }) {
  const vocab = useVocab()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  if (!vocab.available || !items?.length) return null
  const pending = items.filter(i => !vocab.keys.has(wordKey(i.de)))

  const saveAll = async () => {
    setBusy(true); setMsg(null)
    try {
      const added = await saveWords(pending)
      setMsg(`${added} ${added === 1 ? 'palabra guardada' : 'palabras guardadas'}. Las repasarás en «Mein Wortschatz».`)
    } catch (err) { setMsg(err.message) }
    setBusy(false)
  }

  return (
    <p className="vocab-saveall" data-no-tap>
      {pending.length > 0 ? (
        <button type="button" onClick={saveAll} disabled={busy}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <BookmarkPlus size={15} />}
          Guardar {pending.length === items.length ? `las ${items.length} palabras` : `las ${pending.length} que faltan`} en mi vocabulario
        </button>
      ) : (
        <span className="vocab-saveall-done"><BookmarkCheck size={15} /> Todas estas palabras están en tu vocabulario</span>
      )}
      {msg && <span className="vocab-saveall-msg" role="status">{msg}</span>}
    </p>
  )
}
