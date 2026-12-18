import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookmarkPlus, BookmarkCheck, Loader2, Volume2, X } from 'lucide-react'
import { useVocab, vocabFetch, saveWords, wordKey, speak, canSpeak } from '../../utils/vocab'
import './vocab.css'

const LETTER = /[\p{L}\-]/u
const SKIP = 'a,button,input,textarea,select,summary,label,audio,video,[data-no-tap],[contenteditable="true"]'

/** Palabra bajo el punto tocado, con su nodo de texto. */
function wordAt(x, y) {
  let node = null
  let offset = 0
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y)
    if (r) { node = r.startContainer; offset = r.startOffset }
  } else if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y)
    if (p) { node = p.offsetNode; offset = p.offset }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null
  const text = node.textContent || ''
  let a = offset
  let b = offset
  while (a > 0 && LETTER.test(text[a - 1])) a--
  while (b < text.length && LETTER.test(text[b])) b++
  const word = text.slice(a, b).replace(/^-+|-+$/g, '')
  if (word.length < 2) return null
  const range = document.createRange()
  range.setStart(node, a)
  range.setEnd(node, b)
  const rect = range.getBoundingClientRect()
  // El punto tocado debe caer sobre la palabra (no en el hueco de al lado).
  if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return null
  return { word, node, rect }
}

/** La frase que rodea a la palabra, para traducirla en su contexto. */
function sentenceAround(node, word) {
  const block = node.parentElement?.closest('p,li,td,th,dd,blockquote,figcaption,h1,h2,h3,h4,div') || node.parentElement
  const text = (block?.textContent || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const parts = text.split(/(?<=[.!?…])\s+/)
  const hit = parts.find(p => p.includes(word)) || text
  return hit.slice(0, 300)
}

/**
 * Envuelve cualquier texto en alemán: al tocar una palabra sale su traducción
 * y un botón para guardarla en «Mein Wortschatz».
 *
 * `known`: { palabra en minúsculas: { de?, es, note? } } — traducciones que ya
 * trae el contenido, para no consultar al traductor.
 */
export default function WordTapper({ children, source = 'text', sourceRef = null, level = null, known = null, as: Tag = 'div', className = '' }) {
  const vocab = useVocab()
  const [pop, setPop] = useState(null)
  const [saving, setSaving] = useState(false)
  const reqId = useRef(0)

  const close = useCallback(() => { reqId.current++; setPop(null) }, [])

  useEffect(() => {
    if (!pop) return undefined
    const onKey = e => { if (e.key === 'Escape') close() }
    const onDown = e => { if (!e.target.closest?.('.vocab-pop')) close() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [pop, close])

  const onClick = async (e) => {
    if (!vocab.available) return
    if (e.target.closest?.(SKIP)) return
    const sel = window.getSelection?.()
    let word
    let rect
    let node
    if (sel && !sel.isCollapsed && sel.toString().trim()) {
      // Selección a mano: sirve para expresiones de dos o tres palabras.
      word = sel.toString().replace(/\s+/g, ' ').trim()
      if (word.length > 60 || word.split(' ').length > 4) return
      rect = sel.getRangeAt(0).getBoundingClientRect()
      node = sel.anchorNode
    } else {
      const hit = wordAt(e.clientX, e.clientY)
      if (!hit) return
      ;({ word, rect, node } = hit)
    }
    if (!/^[\p{L}][\p{L}\-' ]*$/u.test(word)) return

    const sentence = node ? sentenceAround(node.nodeType === Node.TEXT_NODE ? node : node.firstChild || node, word) : ''
    const width = Math.min(300, window.innerWidth - 16)
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8))
    const below = rect.bottom + 190 < window.innerHeight
    const base = { word, sentence, width, left, top: below ? rect.bottom + 8 : null, bottom: below ? null : window.innerHeight - rect.top + 8 }
    const id = ++reqId.current

    const local = known?.[word.toLowerCase()]
    if (local?.es) return setPop({ ...base, status: 'ok', data: { de: local.de || word, es: local.es, note: local.note || null, example: sentence || null } })

    setPop({ ...base, status: 'loading' })
    try {
      const data = await vocabFetch('/api/vocab/lookup', { method: 'POST', body: { word, sentence } })
      if (reqId.current === id) setPop(p => p && { ...p, status: 'ok', data })
    } catch (err) {
      if (reqId.current === id) setPop(p => p && { ...p, status: 'error', error: err.message })
    }
  }

  const save = async () => {
    if (!pop?.data || saving) return
    setSaving(true)
    try {
      await saveWords([{ de: pop.data.de, es: pop.data.es, note: pop.data.note, example: pop.data.example, source, sourceRef, level }])
    } catch (err) {
      setPop(p => p && { ...p, saveError: err.message })
    }
    setSaving(false)
  }

  const saved = pop?.data ? vocab.keys.has(wordKey(pop.data.de)) : false

  return (
    <Tag className={`${vocab.available ? 'vocab-tap ' : ''}${className}`} onClick={onClick}>
      {children}
      {pop && createPortal(
        <div
          className="vocab-pop"
          role="dialog"
          aria-label={`Traducción de ${pop.word}`}
          data-no-tap
          style={{ left: pop.left, width: pop.width, ...(pop.top != null ? { top: pop.top } : { bottom: pop.bottom }) }}
          onClick={e => e.stopPropagation()}
        >
          <button type="button" className="vocab-pop-x" onClick={close} aria-label="Cerrar"><X size={15} /></button>
          {pop.status === 'loading' && (
            <p className="vocab-pop-load"><Loader2 size={16} className="animate-spin" /> Traduciendo «{pop.word}»…</p>
          )}
          {pop.status === 'error' && <p className="vocab-pop-err">{pop.error}</p>}
          {pop.status === 'ok' && (
            <>
              <p className="vocab-pop-de">
                {pop.data.de}
                {canSpeak() && (
                  <button type="button" onClick={() => speak(pop.data.de)} aria-label={`Escuchar ${pop.data.de}`} className="vocab-pop-audio"><Volume2 size={16} /></button>
                )}
              </p>
              <p className="vocab-pop-es">{pop.data.es}</p>
              {pop.data.note && <p className="vocab-pop-note">{pop.data.note}</p>}
              <button type="button" className={`vocab-pop-save${saved ? ' is-saved' : ''}`} onClick={save} disabled={saved || saving}>
                {saving ? <Loader2 size={15} className="animate-spin" /> : saved ? <BookmarkCheck size={15} /> : <BookmarkPlus size={15} />}
                {saved ? 'En tu vocabulario' : 'Guardar en mi vocabulario'}
              </button>
              {pop.saveError && <p className="vocab-pop-err">{pop.saveError}</p>}
            </>
          )}
        </div>,
        document.body
      )}
    </Tag>
  )
}
