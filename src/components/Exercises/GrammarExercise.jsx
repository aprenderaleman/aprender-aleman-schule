import React, { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import Button from '../UI/Button'
import { CheckCircle, XCircle } from 'lucide-react'
import { haptics } from '../../utils/haptics'

// Draft persistente por (userId, exerciseId). Si el alumno selecciona pero
// no comprueba ni confirma con "Weiter", al volver recupera su seleccion.
function draftKey(exerciseId) {
  let uid = 'anon'
  try {
    const u = JSON.parse(localStorage.getItem('auth_user') || 'null')
    if (u?.id) uid = u.id
  } catch { /* ignore */ }
  return `ex-draft:grammar:${uid}:${exerciseId}`
}
function loadDraft(exerciseId) {
  try { return JSON.parse(localStorage.getItem(draftKey(exerciseId)) || 'null') } catch { return null }
}
function saveDraft(exerciseId, data) {
  try { localStorage.setItem(draftKey(exerciseId), JSON.stringify(data)) } catch { /* quota */ }
}
function clearDraft(exerciseId) {
  try { localStorage.removeItem(draftKey(exerciseId)) } catch { /* ignore */ }
}

export default function GrammarExercise({ exercise, userName, onComplete }) {
  const [selected, setSelected] = useState(() => loadDraft(exercise.id)?.selected || null)
  const [submitted, setSubmitted] = useState(false)
  const [dragOrder, setDragOrder] = useState(() => {
    if (exercise.subtype !== 'reorder') return []
    return loadDraft(exercise.id)?.dragOrder || exercise.options
  })
  const [restored, setRestored] = useState(() => {
    const d = loadDraft(exercise.id)
    return !!(d?.selected || (d?.dragOrder && d.dragOrder.length))
  })

  // Autosave del borrador en cada cambio
  useEffect(() => {
    if (submitted) return
    const hasData = selected || (exercise.subtype === 'reorder' && dragOrder.length > 0 && dragOrder.join(' ') !== exercise.options.join(' '))
    if (!hasData) { clearDraft(exercise.id); return }
    saveDraft(exercise.id, {
      selected,
      ...(exercise.subtype === 'reorder' ? { dragOrder } : {}),
    })
  }, [selected, dragOrder, submitted, exercise])

  const isCorrect = selected === exercise.answer || (exercise.subtype === 'reorder' && dragOrder.join(' ') === exercise.answer)

  const handleSubmit = () => {
    if (!selected && exercise.subtype !== 'reorder') return
    setSubmitted(true)
    const correct = exercise.subtype === 'reorder'
      ? dragOrder.join(' ') === exercise.answer
      : selected === exercise.answer

    if (correct) haptics.success()
    else haptics.error()
  }

  // Fires only when the student has read the inline feedback and clicks
  // "Weiter" — keeps the explanation on screen for as long as they need.
  // Gate defensivo: solo contamos el ejercicio como completo si hubo
  // submission (selected relleno o reorder movido) y el flujo paso por
  // handleSubmit (submitted=true). Nunca onComplete con estado vacio.
  const handleContinue = () => {
    if (!submitted) return
    if (exercise.subtype !== 'reorder' && !selected) return
    const correct = exercise.subtype === 'reorder'
      ? dragOrder.join(' ') === exercise.answer
      : selected === exercise.answer
    clearDraft(exercise.id)
    onComplete({
      correct,
      selected: exercise.subtype === 'reorder' ? dragOrder.join(' ') : selected,
      answer: exercise.answer,
      explanation: exercise.explanation,
    })
  }

  // Keyboard shortcuts: 1-4 select an option, Enter submits
  useEffect(() => {
    if (submitted || exercise.subtype === 'reorder') return
    const onKey = (e) => {
      // Skip if user is typing in another field
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      // 1..9 selects the matching option
      const num = parseInt(e.key, 10)
      if (!isNaN(num) && num >= 1 && num <= (exercise.options?.length || 0)) {
        e.preventDefault()
        setSelected(exercise.options[num - 1])
        haptics.tap()
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (submitted) handleContinue()
        else handleSubmit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitted, selected, exercise])

  const RestoredBanner = () => (restored && !submitted ? (
    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-3 flex items-start gap-2">
      <CheckCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
      <p className="text-sm text-amber-800 dark:text-amber-200">
        Continúas un ejercicio anterior — tu selección está restaurada. (Du setzt eine Übung fort.)
        <button
          type="button"
          onClick={() => {
            setSelected(null)
            if (exercise.subtype === 'reorder') setDragOrder(exercise.options)
            setRestored(false)
            clearDraft(exercise.id)
          }}
          className="ml-2 underline font-semibold hover:text-amber-900"
        >
          Empezar de nuevo (Von vorn beginnen)
        </button>
      </p>
    </div>
  ) : null)

  if (exercise.subtype === 'reorder') {
    return (
      <div className="space-y-6">
        <RestoredBanner />
        <p className="text-gray-700 dark:text-gray-200 text-lg font-medium">{exercise.question}</p>

        <div className="min-h-14 bg-orange-50 dark:bg-orange-900/20 border-2 border-dashed border-orange-300 dark:border-orange-600 rounded-xl p-3 flex flex-wrap gap-2">
          {dragOrder.map((word, i) => (
            <button
              key={i}
              onClick={() => {
                if (submitted) return
                setDragOrder(prev => prev.filter((_, idx) => idx !== i))
              }}
              disabled={submitted}
              className="px-3 py-1.5 bg-orange-500 text-white rounded-lg text-sm font-semibold hover:bg-orange-600 transition-colors disabled:cursor-default"
            >
              {word}
            </button>
          ))}
        </div>

        {!submitted && (
          <Button onClick={handleSubmit} variant="primary" className="w-full">
            Comprobar (Überprüfen)
          </Button>
        )}

        {submitted && (
          <>
            <FeedbackBlock correct={isCorrect} explanation={exercise.explanation} answer={exercise.answer} userName={userName} />
            <Button onClick={handleContinue} variant="primary" className="w-full">
              Siguiente (Weiter) →
            </Button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <RestoredBanner />
      <div className="bg-gray-50 dark:bg-gray-700/50 rounded-xl p-4">
        <p className="text-lg font-semibold text-gray-800 dark:text-gray-100">{exercise.question}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {exercise.options.map((option, i) => {
          let optClass = 'border-2 border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-orange-400'
          if (submitted) {
            if (option === exercise.answer) optClass = 'border-2 border-green-500 bg-green-50 dark:bg-green-900/30'
            else if (option === selected && option !== exercise.answer) optClass = 'border-2 border-red-400 bg-red-50 dark:bg-red-900/30'
            else optClass = 'border-2 border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 opacity-60'
          } else if (selected === option) {
            optClass = 'border-2 border-orange-500 bg-orange-50 dark:bg-orange-900/30'
          }

          return (
            <motion.button
              key={i}
              whileTap={{ scale: submitted ? 1 : 0.98 }}
              onClick={() => { if (submitted) return; setSelected(option); if (restored) setRestored(false) }}
              disabled={submitted}
              aria-pressed={selected === option}
              className={`p-4 rounded-xl text-left font-medium text-gray-800 dark:text-gray-100 transition-all ${optClass} disabled:cursor-default`}
            >
              <span className="mr-2 font-bold text-gray-400">{String.fromCharCode(65 + i)}.</span>
              {option}
              <kbd className="hidden md:inline-flex items-center justify-center ml-2 w-5 h-5 text-[10px] font-bold text-gray-400 bg-gray-100 dark:bg-gray-800 rounded border border-gray-200 dark:border-gray-700 align-middle">{i + 1}</kbd>
            </motion.button>
          )
        })}
      </div>

      {!submitted && (
        <Button onClick={handleSubmit} disabled={!selected} variant="primary" className="w-full">
          Comprobar respuesta (Antwort überprüfen)
        </Button>
      )}

      <AnimatePresence>
        {submitted && (
          <>
            <FeedbackBlock
              correct={isCorrect}
              explanation={exercise.explanation}
              answer={exercise.answer}
              userName={userName}
            />
            <Button onClick={handleContinue} variant="primary" className="w-full">
              Siguiente (Weiter) →
            </Button>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}

function FeedbackBlock({ correct, explanation, answer, userName }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`rounded-xl p-4 ${correct ? 'bg-green-50 dark:bg-green-900/30 border border-green-300 dark:border-green-700' : 'bg-red-50 dark:bg-red-900/30 border border-red-300 dark:border-red-700'}`}
    >
      <div className="flex items-start gap-3">
        {correct
          ? <CheckCircle className="text-green-500 mt-0.5 shrink-0" size={22} />
          : <XCircle className="text-red-500 mt-0.5 shrink-0" size={22} />
        }
        <div>
          <p className={`font-bold mb-1 ${correct ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}`}>
            {correct
              ? `¡Muy bien, ${userName}! (Sehr gut!)`
              : `Casi, ${userName}. La respuesta correcta es "${answer}" (Fast — die richtige Antwort ist…)`
            }
          </p>
          <p className="text-sm text-gray-600 dark:text-gray-300">{explanation}</p>
        </div>
      </div>
    </motion.div>
  )
}
