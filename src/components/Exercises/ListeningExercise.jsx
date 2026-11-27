import React, { useState, useCallback, useRef, useEffect } from 'react'
import { motion } from 'framer-motion'
import Button from '../UI/Button'
import { Volume2, Eye, EyeOff, CheckCircle, XCircle, Pause } from 'lucide-react'
import MistakeExplanation from './MistakeExplanation'

// Draft persistente por (userId, exerciseId). Mismo patron que ReadingExercise:
// si el alumno responde parcial y cierra, al volver recupera lo respondido.
function draftKey(exerciseId) {
  let uid = 'anon'
  try {
    const u = JSON.parse(localStorage.getItem('auth_user') || 'null')
    if (u?.id) uid = u.id
  } catch { /* ignore */ }
  return `ex-draft:listening:${uid}:${exerciseId}`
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

export default function ListeningExercise({ exercise, userName, onComplete }) {
  const [answers, setAnswers] = useState(() => loadDraft(exercise.id)?.answers || {})
  const [submitted, setSubmitted] = useState(false)
  const [showTranscript, setShowTranscript] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [restored, setRestored] = useState(() => {
    const d = loadDraft(exercise.id)
    return !!(d?.answers && Object.keys(d.answers).length > 0)
  })
  const audioRef = useRef(null)
  const utteranceRef = useRef(null)
  const useFallbackRef = useRef(false)

  useEffect(() => {
    if (submitted) return
    if (Object.keys(answers).length === 0) { clearDraft(exercise.id); return }
    saveDraft(exercise.id, { answers })
  }, [answers, submitted, exercise.id])

  // Fallback to speechSynthesis if audio file fails
  const speakFallback = useCallback(() => {
    if (!('speechSynthesis' in window)) {
      alert('Tu navegador no soporta síntesis de voz. Lee la transcripción abajo. (Dein Browser unterstützt keine Sprachsynthese.)')
      setShowTranscript(true)
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(exercise.audioText)
    utterance.lang = 'de-DE'
    utterance.rate = 0.85
    utterance.pitch = 1

    const voices = window.speechSynthesis.getVoices()
    const germanVoice = voices.find(v => v.lang.startsWith('de'))
    if (germanVoice) utterance.voice = germanVoice

    utterance.onstart = () => setPlaying(true)
    utterance.onend = () => setPlaying(false)
    utterance.onerror = () => {
      setPlaying(false)
      setShowTranscript(true)
    }

    utteranceRef.current = utterance
    window.speechSynthesis.speak(utterance)
  }, [exercise.audioText])

  const play = useCallback(() => {
    // If we already know audio file is broken, use fallback
    if (useFallbackRef.current) {
      speakFallback()
      return
    }

    const audio = audioRef.current
    if (!audio) {
      speakFallback()
      return
    }

    if (playing) {
      // Pause
      audio.pause()
      window.speechSynthesis?.cancel()
      setPlaying(false)
      return
    }

    // Reset to beginning if ended
    if (audio.ended) {
      audio.currentTime = 0
    }

    audio.play().catch(() => {
      // Audio file failed to play, use fallback
      useFallbackRef.current = true
      speakFallback()
    })
  }, [playing, speakFallback])

  const handleAudioError = useCallback(() => {
    // Audio file not found or failed to load — mark fallback
    useFallbackRef.current = true
  }, [])

  const allAnswered = exercise.questions.every((_, i) => answers[i] !== undefined)

  const handleSubmit = () => {
    // Defensa en profundidad: nunca procesar un submit si quedan preguntas
    // sin responder (ni siquiera por un bypass del boton disabled).
    if (!allAnswered) return
    setSubmitted(true)
  }

  // Two-step finish: "Antworten absenden" reveals the inline feedback
  // (correct answers + AI explanations for mistakes), then a second
  // "Weiter zur Auswertung" call lifts the result up to the parent so
  // students actually have time to read why they got things wrong.
  const handleContinue = () => {
    if (!allAnswered) return
    let correct = 0
    exercise.questions.forEach((q, i) => {
      if (answers[i] === q.answer) correct++
    })
    const score = Math.round((correct / exercise.questions.length) * 100)
    clearDraft(exercise.id)
    onComplete({ score, correct, total: exercise.questions.length })
  }

  const audioSrc = `/audio/exercises/${exercise.id}.mp3`

  return (
    <div className="space-y-6">
      {/* Hidden audio element */}
      <audio
        ref={audioRef}
        src={audioSrc}
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={handleAudioError}
      />

      {/* Audio player */}
      <div className="bg-gradient-to-br from-purple-50 to-pink-50 dark:from-purple-900/20 dark:to-pink-900/20 rounded-2xl p-6 border border-purple-200 dark:border-purple-800 text-center">
        <p className="text-sm font-semibold text-purple-600 dark:text-purple-400 mb-4">
          Escucha el audio y responde las preguntas (Höre und beantworte die Fragen)
        </p>
        <motion.button
          whileTap={{ scale: 0.95 }}
          whileHover={{ scale: 1.05 }}
          onClick={play}
          aria-label={playing ? 'Audio pausieren' : 'Audio abspielen'}
          className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto shadow-lg transition-all ${playing ? 'bg-purple-600 animate-pulse' : 'bg-purple-500 hover:bg-purple-600'}`}
        >
          {playing ? <Pause size={36} className="text-white" /> : <Volume2 size={36} className="text-white" />}
        </motion.button>
        {playing && (
          <p className="text-sm text-purple-600 dark:text-purple-400 mt-3 animate-pulse font-medium">
            🎧 Reproduciendo... (Wird abgespielt)
          </p>
        )}
        <p className="text-xs text-gray-400 mt-2">Puedes escucharlo varias veces (mehrmals anhören)</p>
      </div>

      {/* Transcript toggle */}
      <div className="flex justify-center">
        <button
          onClick={() => setShowTranscript(prev => !prev)}
          className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-orange-500 transition-colors"
          aria-label={showTranscript ? 'Ocultar transcripción' : 'Mostrar transcripción'}
        >
          {showTranscript ? <EyeOff size={16} /> : <Eye size={16} />}
          {showTranscript ? 'Ocultar transcripción (Transkript ausblenden)' : 'Mostrar transcripción — ayuda (Transkript anzeigen)'}
        </button>
      </div>

      {showTranscript && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="bg-gray-50 dark:bg-gray-700 rounded-xl p-4 border border-gray-200 dark:border-gray-600"
        >
          <p className="text-xs font-bold text-gray-500 uppercase mb-2">Transcripción (Transkript)</p>
          <p className="text-gray-700 dark:text-gray-200 text-sm leading-relaxed italic">{exercise.audioText}</p>
        </motion.div>
      )}

      {/* Banner cuando recuperamos un intento parcial */}
      {restored && !submitted && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-3 flex items-start gap-2">
          <CheckCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800 dark:text-amber-200">
            Continúas un ejercicio anterior — tus respuestas están restauradas. (Du setzt eine Übung fort.)
            <button
              type="button"
              onClick={() => { setAnswers({}); setRestored(false); clearDraft(exercise.id) }}
              className="ml-2 underline font-semibold hover:text-amber-900"
            >
              Empezar de nuevo (Von vorn beginnen)
            </button>
          </p>
        </div>
      )}

      {/* Questions */}
      <div className="space-y-4">
        {exercise.questions.map((q, qi) => (
          <div key={qi} className="bg-white dark:bg-gray-700 rounded-xl p-4 border border-gray-200 dark:border-gray-600">
            <p className="font-semibold text-gray-800 dark:text-gray-100 mb-3">
              {qi + 1}. {q.question}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {q.options.map((opt, oi) => {
                let cls = 'border border-gray-200 dark:border-gray-600 hover:border-purple-400'
                if (submitted) {
                  if (opt === q.answer) cls = 'border-2 border-green-500 bg-green-50 dark:bg-green-900/30'
                  else if (opt === answers[qi]) cls = 'border-2 border-red-400 bg-red-50 dark:bg-red-900/30'
                  else cls = 'border border-gray-200 dark:border-gray-600 opacity-50'
                } else if (answers[qi] === opt) {
                  cls = 'border-2 border-purple-500 bg-purple-50 dark:bg-purple-900/30'
                }
                return (
                  <button
                    key={oi}
                    onClick={() => {
                      if (submitted) return
                      setAnswers(prev => ({ ...prev, [qi]: opt }))
                      if (restored) setRestored(false)
                    }}
                    disabled={submitted}
                    className={`p-2.5 rounded-lg text-sm text-left font-medium text-gray-700 dark:text-gray-200 transition-all ${cls}`}
                  >
                    {opt}
                  </button>
                )
              })}
            </div>
            {submitted && (
              <>
                <p className={`mt-2 text-xs font-semibold flex items-center gap-1 ${answers[qi] === q.answer ? 'text-green-600' : 'text-red-500'}`}>
                  {answers[qi] === q.answer ? <><CheckCircle size={14} /> ¡Correcto! (Richtig)</> : <><XCircle size={14} /> Respuesta correcta: {q.answer}</>}
                </p>
                {answers[qi] && answers[qi] !== q.answer && (
                  <MistakeExplanation
                    exerciseId={exercise.id}
                    qIndex={qi}
                    level={exercise.level}
                    question={q.question}
                    userAnswer={answers[qi]}
                    correctAnswer={q.answer}
                    context={exercise.audioText}
                  />
                )}
              </>
            )}
          </div>
        ))}
      </div>

      {!submitted ? (
        <Button onClick={handleSubmit} disabled={!allAnswered} variant="primary" className="w-full">
          Enviar respuestas (Antworten absenden)
        </Button>
      ) : (
        <Button onClick={handleContinue} variant="primary" className="w-full">
          Ver resultado (Weiter zur Auswertung) →
        </Button>
      )}
    </div>
  )
}
