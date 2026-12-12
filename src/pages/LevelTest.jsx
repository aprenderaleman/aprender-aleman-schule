import React, { useEffect, useState, useRef, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Clock, BookOpen, Headphones, MessageCircle, Pencil, GraduationCap,
  Mic, Square, Volume2, ArrowRight, Sparkles, CheckCircle, Trophy,
  Loader2, Send, Mail, Flag, X, Video, Users, ExternalLink,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import Button from '../components/UI/Button'
import Logo from '../components/UI/Logo'
import { haptics } from '../utils/haptics'
import { speak, stopSpeaking } from '../utils/speech'
import { usePlansStatus, track } from '../data/plans'

const API_URL = import.meta.env.VITE_API_URL || ''

const TYPE_META = {
  grammar:    { icon: GraduationCap, label: 'Grammatik',  color: 'text-blue-500' },
  vocabulary: { icon: BookOpen,      label: 'Vokabular',  color: 'text-emerald-500' },
  reading:    { icon: BookOpen,      label: 'Lesen',      color: 'text-purple-500' },
  listening:  { icon: Headphones,    label: 'Hören',      color: 'text-pink-500' },
  writing:    { icon: Pencil,        label: 'Schreiben',  color: 'text-amber-500' },
  speaking:   { icon: Mic,           label: 'Sprechen',   color: 'text-red-500' },
}

const LEVEL_DESCRIPTIONS = {
  A1: 'Anfänger — Du kannst dich auf einfache Weise verständigen.',
  A2: 'Grundlegende Kenntnisse — Du verstehst alltägliche Themen.',
  B1: 'Mittelstufe — Du kommst in den meisten Situationen zurecht.',
  B2: 'Obere Mittelstufe — Du kommunizierst klar und detailliert.',
  C1: 'Fortgeschritten — Du sprichst fließend über komplexe Themen.',
}

const NEXT_LEVEL = { A1: 'A2', A2: 'B1', B1: 'B2', B2: 'C1', C1: 'C1' }

// Minimum answers required before the "Aufgeben" button appears.
// 5 ensures the user has completed all A1 questions, so we have a meaningful
// result floor.
const MIN_ANSWERS_TO_SUBMIT_EARLY = 5

export default function LevelTest() {
  const { user, ssoLogin } = useAuth()
  const navigate = useNavigate()

  // State machine: 'intro' | 'running' | 'submitting' | 'email' | 'result'
  const [phase, setPhase] = useState('intro')
  const [questions, setQuestions] = useState([])
  const [currentIdx, setCurrentIdx] = useState(0)
  const [answers, setAnswers] = useState({})
  const [openResponses, setOpenResponses] = useState({})
  const [result, setResult] = useState(null)
  const [email, setEmail] = useState(user?.email || '')
  const [lead, setLead] = useState({ name: '', consent: false })
  const plansStatus = usePlansStatus()
  const [error, setError] = useState('')
  const [showGiveUp, setShowGiveUp] = useState(false)
  const startTimeRef = useRef(null)

  // Count actual answers given (multiple choice + open responses)
  const answeredCount = Object.keys(answers).length +
    Object.values(openResponses).filter(v => v && v !== '__SKIPPED__').length
  const canSubmitEarly = answeredCount >= MIN_ANSWERS_TO_SUBMIT_EARLY

  // Load questions on mount
  useEffect(() => {
    fetch(`${API_URL}/api/level-test/questions`)
      .then(r => r.json())
      .then(data => setQuestions(data.questions || []))
      .catch(() => setError('Der Test konnte nicht geladen werden. Bitte später erneut versuchen.'))
  }, [])

  const startTest = () => {
    haptics.tap()
    startTimeRef.current = Date.now()
    setPhase('running')
  }

  const goToQuestion = (idx) => {
    setCurrentIdx(idx)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleAnswer = (questionId, value) => {
    haptics.tap()
    setAnswers(prev => ({ ...prev, [questionId]: value }))
  }

  const handleOpenResponse = (questionId, value) => {
    setOpenResponses(prev => ({ ...prev, [questionId]: value }))
  }

  const next = () => {
    if (currentIdx < questions.length - 1) {
      goToQuestion(currentIdx + 1)
    } else {
      // Last question — go to email capture (or skip if logged in)
      if (user?.email) submitTest(user.email)
      else setPhase('email')
    }
  }

  const submitTest = async (capturedEmail, capturedLead = lead) => {
    setPhase('submitting')
    const durationSeconds = Math.round((Date.now() - startTimeRef.current) / 1000)
    try {
      const headers = { 'Content-Type': 'application/json' }
      const token = localStorage.getItem('auth_token')
      if (token) headers.Authorization = `Bearer ${token}`

      const res = await fetch(`${API_URL}/api/level-test/submit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          answers,
          openResponses,
          email: capturedEmail || email,
          name: capturedLead.name,
          consent: capturedLead.consent === true,
          durationSeconds,
          source: user ? 'app-logged' : 'app-anon',
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || 'No se pudo corregir el test. Inténtalo de nuevo.')
      }
      const data = await res.json()
      setError('')
      if (!user) track('generate_lead', { source: 'level_test', level: data.level })
      setResult(data)
      haptics.celebrate()
      setPhase('result')
    } catch (err) {
      setError(err.message || 'No se pudo corregir el test. Inténtalo de nuevo.')
      // Con sesión no hay pantalla de email: se reintenta desde la última pregunta.
      setPhase(user ? 'running' : 'email')
    }
  }

  // ─── Render ────────────────────────────────────────────────────────

  if (error && phase === 'intro') {
    return <ErrorScreen message={error} onRetry={() => window.location.reload()} />
  }

  if (phase === 'intro') return <IntroScreen total={questions.length} onStart={startTest} loading={questions.length === 0} />
  if (phase === 'submitting') return <SubmittingScreen />
  if (phase === 'email') {
    return (
      <EmailCaptureScreen
        defaultEmail={email}
        error={error}
        defaultName={lead.name}
        onSubmit={(captured, capturedLead) => { setEmail(captured); setLead(capturedLead); submitTest(captured, capturedLead) }}
      />
    )
  }
  if (phase === 'result') return <ResultScreen result={result} loggedIn={!!user} plansLive={plansStatus.live} onContinue={() => navigate(user ? '/dashboard' : plansStatus.live ? '/pricing' : '/registro')} />

  // 'running' — show current question
  const question = questions[currentIdx]
  if (!question) return <SubmittingScreen />

  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900">
      <ProgressHeader
        current={currentIdx + 1}
        total={questions.length}
        startTime={startTimeRef.current}
        canSubmitEarly={canSubmitEarly}
        onGiveUp={() => setShowGiveUp(true)}
      />

      <main className="max-w-2xl mx-auto px-4 py-6 sm:py-10">
        <AnimatePresence mode="wait">
          <QuestionCard
            key={question.id}
            question={question}
            answer={answers[question.id]}
            openResponse={openResponses[question.id]}
            onAnswer={handleAnswer}
            onOpenResponse={handleOpenResponse}
            onNext={next}
            isLast={currentIdx === questions.length - 1}
            canSubmitEarly={canSubmitEarly}
            onGiveUp={() => setShowGiveUp(true)}
          />
        </AnimatePresence>

      </main>

      {/* Give-up confirmation modal */}
      <GiveUpModal
        open={showGiveUp}
        answeredCount={answeredCount}
        totalCount={questions.length}
        onCancel={() => setShowGiveUp(false)}
        onConfirm={() => {
          setShowGiveUp(false)
          if (user?.email) submitTest(user.email)
          else setPhase('email')
        }}
      />
    </div>
  )
}

// ─── Sub-components ──────────────────────────────────────────────────

function IntroScreen({ total, onStart, loading }) {
  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
        className="max-w-lg w-full"
      >
        <div className="text-center mb-8">
          <Link to="/" className="inline-flex items-center gap-2 mb-6">
            <Logo size={36} />
            <span className="font-extrabold text-warm text-2xl">Schule</span>
          </Link>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-warm/15 mb-4">
            <Sparkles size={14} className="text-warm" />
            <span className="text-xs font-bold text-warm uppercase tracking-wider">Kostenloser Test</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-gray-800 dark:text-gray-100 mb-3">
            Wie gut ist dein Deutsch?
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            Finde dein offizielles CEFR-Niveau (A1 – C1) in 12 Minuten.
          </p>
        </div>

        <div className="card mb-6 space-y-3">
          <Detail icon={Clock}     text="12-15 Minuten" />
          <Detail icon={BookOpen}  text={`${total || '~26'} progressive Fragen`} />
          <Detail icon={Headphones} text="Grammatik, Vokabular, Lesen und Hören" />
          <Detail icon={Trophy}    text="Offizielles CEFR-Ergebnis + Empfehlung" />
        </div>

        <Button
          onClick={onStart}
          disabled={loading}
          variant="primary"
          size="lg"
          className="w-full"
        >
          {loading ? <Loader2 className="animate-spin" size={18} /> : (
            <>Test starten<ArrowRight size={18} className="ml-2" /></>
          )}
        </Button>

        <p className="text-center text-xs text-gray-400 mt-4">
          Unverbindlich · Kein Konto nötig
        </p>
      </motion.div>
    </div>
  )
}

function Detail({ icon: Icon, text }) {
  return (
    <div className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-200">
      <div className="w-8 h-8 rounded-lg bg-warm/15 flex items-center justify-center shrink-0">
        <Icon size={16} className="text-warm" />
      </div>
      <span>{text}</span>
    </div>
  )
}

function ProgressHeader({ current, total, startTime, canSubmitEarly, onGiveUp }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!startTime) return
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startTime) / 1000)), 1000)
    return () => clearInterval(id)
  }, [startTime])
  const mins = Math.floor(elapsed / 60)
  const secs = elapsed % 60
  const pct = Math.round((current / total) * 100)

  return (
    <header className="sticky top-0 z-10 bg-card/90 backdrop-blur-md border-b border-border">
      <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3 sm:gap-4">
        <Link to="/" className="shrink-0">
          <Logo size={28} />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">
              Frage {current} / {total}
            </span>
            <span className="text-xs text-gray-400 flex items-center gap-1">
              <Clock size={11} /> {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </span>
          </div>
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <motion.div
              className="h-full bg-warm rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ type: 'spring', damping: 25, stiffness: 250 }}
            />
          </div>
        </div>
        {/* Give up button — visible once enough answers have been given */}
        <AnimatePresence>
          {canSubmitEarly && (
            <motion.button
              initial={{ opacity: 0, scale: 0.8, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={onGiveUp}
              aria-label="Test früher beenden und Niveau ansehen"
              className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-warm text-warm-foreground shadow-md hover:shadow-lg transition-shadow"
            >
              <Flag size={13} />
              <span>Beenden</span>
              <ArrowRight size={12} className="hidden sm:inline" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </header>
  )
}

function GiveUpModal({ open, answeredCount, totalCount, onCancel, onConfirm }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onCancel}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
        >
          <motion.div
            initial={{ y: 30, scale: 0.95 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 30, scale: 0.95 }}
            transition={{ type: 'spring', damping: 25, stiffness: 320 }}
            onClick={e => e.stopPropagation()}
            className="bg-card border border-border rounded-2xl shadow-2xl max-w-md w-full p-6"
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-warm/15 flex items-center justify-center shrink-0">
                <Flag size={20} className="text-warm" />
              </div>
              <div className="flex-1">
                <h3 className="font-extrabold text-lg text-foreground mb-1">Test jetzt beenden?</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Du hast <strong className="text-foreground">{answeredCount} von {totalCount}</strong> Fragen beantwortet.
                  Wir werten dein Niveau mit den bisherigen Antworten aus.
                </p>
              </div>
              <button
                onClick={onCancel}
                aria-label="Schließen"
                className="text-muted-foreground hover:text-foreground p-1 -m-1"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="flex-1 px-4 py-2.5 rounded-xl border border-border text-foreground text-sm font-semibold hover:bg-muted transition-colors"
              >
                Weitermachen
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className="flex-1 px-4 py-2.5 rounded-xl bg-warm text-warm-foreground text-sm font-bold hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-1.5"
              >
                <Flag size={14} /> Beenden &amp; Niveau ansehen
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function QuestionCard({ question, answer, openResponse, onAnswer, onOpenResponse, onNext, isLast, canSubmitEarly, onGiveUp }) {
  const meta = TYPE_META[question.type] || TYPE_META.grammar
  const Icon = meta.icon

  const canAdvance = ['writing', 'speaking'].includes(question.type)
    ? (openResponse && (openResponse.length || 0) > 0)
    : !!answer

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ duration: 0.25 }}
      className="card"
    >
      {/* Type badge */}
      <div className="flex items-center justify-between mb-4">
        <span className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider ${meta.color}`}>
          <Icon size={14} /> {meta.label}
        </span>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
          {question.level}
        </span>
      </div>

      {/* Reading passage */}
      {question.passage && (
        <div className="mb-4 p-4 rounded-xl bg-muted/40 border border-border text-sm leading-relaxed text-gray-700 dark:text-gray-200 prose-comfy">
          {question.passage}
        </div>
      )}

      {/* Listening audio */}
      {question.type === 'listening' && question.audioPrompt && (
        <ListeningPlayer questionId={question.id} />
      )}

      {/* Prompt */}
      <h2 className="text-lg sm:text-xl font-bold text-gray-800 dark:text-gray-100 mb-5 leading-snug">
        {question.prompt}
      </h2>

      {/* Answer area */}
      {question.options ? (
        <MultipleChoice
          options={question.options}
          selected={answer}
          onSelect={(v) => onAnswer(question.id, v)}
        />
      ) : question.type === 'writing' ? (
        <WritingArea
          value={openResponse || ''}
          onChange={(v) => onOpenResponse(question.id, v)}
          minWords={question.minWords}
          maxWords={question.maxWords}
        />
      ) : question.type === 'speaking' ? (
        <SpeakingArea
          response={openResponse}
          onChange={(v) => onOpenResponse(question.id, v)}
          minSeconds={question.minSeconds}
          maxSeconds={question.maxSeconds}
        />
      ) : null}

      {/* Next button + early-submit option */}
      <div className="mt-6">
        <Button
          onClick={onNext}
          disabled={!canAdvance}
          variant="primary"
          size="lg"
          className="w-full"
        >
          {isLast ? 'Test beenden' : 'Weiter'}
          {!isLast && <ArrowRight size={18} className="ml-2" />}
        </Button>

        {/* Beenden & Niveau ansehen — directly below Weiter so users can't
            miss it once they hit their ceiling. Visible only after the
            5-answer minimum so the result is meaningful. */}
        <AnimatePresence>
          {canSubmitEarly && !isLast && (
            <motion.button
              type="button"
              onClick={onGiveUp}
              initial={{ opacity: 0, y: -4, height: 0 }}
              animate={{ opacity: 1, y: 0, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="w-full mt-3 px-4 py-3 rounded-xl border-2 border-warm/40 bg-warm/5 hover:bg-warm/15 hover:border-warm/60 transition-colors flex items-center justify-center gap-2 text-sm font-bold text-warm"
            >
              <Flag size={15} />
              Beenden &amp; mein Niveau ansehen
            </motion.button>
          )}
        </AnimatePresence>

        {['writing', 'speaking'].includes(question.type) && (
          <button
            type="button"
            onClick={() => { onOpenResponse(question.id, '__SKIPPED__'); onNext() }}
            className="w-full mt-2 text-xs text-muted-foreground hover:text-foreground py-2"
          >
            Diese Frage überspringen
          </button>
        )}
      </div>
    </motion.div>
  )
}

function MultipleChoice({ options, selected, onSelect }) {
  return (
    <div className="space-y-2.5">
      {options.map((opt, i) => {
        const active = selected === opt
        return (
          <motion.button
            key={i}
            whileTap={{ scale: 0.98 }}
            onClick={() => onSelect(opt)}
            className={
              'w-full text-left px-4 py-3 rounded-xl border-2 font-medium transition-all flex items-center gap-3 ' +
              (active
                ? 'border-warm bg-warm/10 text-foreground'
                : 'border-border bg-card text-gray-700 dark:text-gray-200 hover:border-warm/50')
            }
          >
            <span className={
              'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ' +
              (active ? 'bg-warm text-warm-foreground' : 'bg-muted text-muted-foreground')
            }>
              {String.fromCharCode(65 + i)}
            </span>
            <span className="flex-1">{opt}</span>
          </motion.button>
        )
      })}
    </div>
  )
}

function WritingArea({ value, onChange, minWords = 25, maxWords = 80 }) {
  const wordCount = value.trim().split(/\s+/).filter(Boolean).length
  const progress = Math.min(100, (wordCount / minWords) * 100)
  return (
    <div>
      <textarea
        value={value === '__SKIPPED__' ? '' : value}
        onChange={e => onChange(e.target.value)}
        placeholder="Schreibe deine Antwort hier…"
        rows={5}
        className="input-field w-full resize-none text-base"
      />
      <div className="flex items-center justify-between mt-2 text-xs">
        <span className={wordCount >= minWords ? 'text-success' : 'text-muted-foreground'}>
          {wordCount} / {minWords}-{maxWords} Wörter
        </span>
        <div className="w-32 h-1 bg-muted rounded-full overflow-hidden">
          <div className="h-full bg-warm transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>
    </div>
  )
}

function SpeakingArea({ response, onChange, minSeconds = 20, maxSeconds = 90 }) {
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [transcript, setTranscript] = useState(response && !response.startsWith('[') ? response : '')
  const [interim, setInterim] = useState('')
  const recognitionRef = useRef(null)
  const timerRef = useRef(null)

  const start = () => {
    // Feature-detect Web Speech Recognition without importing again
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) {
      alert('Dein Browser unterstützt keine Spracherkennung. Nutze bitte Chrome, Edge oder Safari.')
      return
    }
    const rec = new SR()
    rec.lang = 'de-DE'
    rec.continuous = true
    rec.interimResults = true
    let final = ''
    rec.onresult = (e) => {
      let live = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) final += r[0].transcript + ' '
        else live += r[0].transcript
      }
      setInterim((final + ' ' + live).trim())
    }
    rec.onend = () => {
      const clean = final.trim()
      setTranscript(clean)
      onChange(clean || `[Audio recorded · ${seconds}s]`)
      setInterim('')
    }
    try { rec.start() } catch {}
    recognitionRef.current = rec
    setRecording(true)
    setSeconds(0)
    timerRef.current = setInterval(() => {
      setSeconds(s => {
        if (s + 1 >= maxSeconds) { stop(); return s + 1 }
        return s + 1
      })
    }, 1000)
  }

  const stop = () => {
    if (recognitionRef.current) { try { recognitionRef.current.stop() } catch {} }
    setRecording(false)
    clearInterval(timerRef.current)
  }

  if (transcript) {
    return (
      <div className="text-center py-4 space-y-3">
        <div className="inline-flex items-center gap-2 text-success">
          <CheckCircle size={20} />
          <span className="font-semibold">Aufnahme gespeichert ({seconds}s)</span>
        </div>
        <p className="text-xs italic text-muted-foreground max-w-md mx-auto">„{transcript}"</p>
        <button
          type="button"
          onClick={() => { setTranscript(''); setSeconds(0); onChange('') }}
          className="block mx-auto text-xs text-muted-foreground hover:text-foreground underline"
        >
          Erneut aufnehmen
        </button>
      </div>
    )
  }

  return (
    <div className="text-center py-4">
      <p className="text-xs text-muted-foreground mb-4">
        Mind. {minSeconds}s · Max {maxSeconds}s
      </p>
      <button
        type="button"
        onClick={recording ? stop : start}
        className={
          'w-20 h-20 mx-auto rounded-full flex items-center justify-center transition-all ' +
          (recording ? 'bg-red-500 animate-pulse' : 'bg-warm hover:scale-105')
        }
      >
        {recording ? <Square size={28} className="text-white" /> : <Mic size={28} className="text-warm-foreground" />}
      </button>
      <p className="mt-3 text-sm font-bold text-foreground">
        {recording
          ? `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
          : 'Tippe zum Aufnehmen'}
      </p>
      {recording && interim && (
        <p className="mt-2 text-xs italic text-muted-foreground max-w-md mx-auto">„{interim}"</p>
      )}
    </div>
  )
}

function ListeningPlayer({ questionId }) {
  const [playing, setPlaying] = useState(false)
  const [audioText, setAudioText] = useState('')

  useEffect(() => {
    let cancelled = false
    fetch(`${API_URL}/api/level-test/audio/${questionId}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!cancelled && data?.text) setAudioText(data.text) })
      .catch(() => {})
    return () => { cancelled = true; stopSpeaking() }
  }, [questionId])

  const play = () => {
    if (!audioText) return
    setPlaying(true)
    speak(audioText, { lang: 'de-DE', onEnd: () => setPlaying(false) })
  }

  return (
    <button
      type="button"
      onClick={play}
      className="w-full mb-4 px-4 py-4 rounded-xl bg-pink-50 dark:bg-pink-900/20 border-2 border-pink-200 dark:border-pink-900/40 flex items-center gap-3 hover:scale-[1.01] transition-transform"
    >
      <div className="w-10 h-10 rounded-full bg-pink-500 flex items-center justify-center shrink-0">
        {playing ? (
          <Volume2 size={20} className="text-white animate-pulse" />
        ) : (
          <Headphones size={20} className="text-white" />
        )}
      </div>
      <div className="flex-1 text-left">
        <div className="font-bold text-pink-700 dark:text-pink-300 text-sm">Audio abspielen</div>
        <div className="text-xs text-pink-600/70 dark:text-pink-400/70">
          {playing ? 'Spielt gerade ab…' : 'Klicke zum Anhören (du kannst die Aufnahme mehrmals abspielen)'}
        </div>
      </div>
    </button>
  )
}

function EmailCaptureScreen({ defaultEmail, defaultName, error, onSubmit }) {
  const [email, setEmail] = useState(defaultEmail || '')
  const [name, setName] = useState(defaultName || '')
  const [consent, setConsent] = useState(false)
  const valid = name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
        className="max-w-md w-full text-center"
      >
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-warm/15 flex items-center justify-center">
          <Mail size={28} className="text-warm" />
        </div>
        <h1 className="text-2xl font-extrabold text-gray-800 dark:text-gray-100 mb-2">
          Tu resultado está listo
        </h1>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
          Dinos a quién se lo enviamos. Lo verás ahora en pantalla y te llegará también por email.
        </p>

        {error && (
          <div className="bg-red-50 dark:bg-red-900/20 text-red-600 text-sm px-3 py-2 rounded-lg mb-4">
            {error}
          </div>
        )}

        <form onSubmit={e => { e.preventDefault(); if (valid) onSubmit(email.trim(), { name: name.trim(), consent }) }}>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Tu nombre"
            aria-label="Tu nombre"
            autoFocus
            autoComplete="given-name"
            autoCapitalize="words"
            className="input-field w-full mb-3"
          />
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="tu@email.com"
            aria-label="Tu email"
            inputMode="email"
            autoComplete="email"
            className="input-field w-full mb-3"
          />
          <Button type="submit" disabled={!valid} variant="primary" size="lg" className="w-full">
            <Send size={16} className="mr-2" /> Ver mi resultado
          </Button>
          <label className="flex items-start gap-2 mt-4 text-left text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
            <input
              type="checkbox"
              checked={consent}
              onChange={e => setConsent(e.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <span><strong>Sí, envíame también qué me falta para llegar al siguiente nivel</strong>, consejos para aprender alemán y novedades de Schule. Gratis, y me doy de baja cuando quiera.</span>
          </label>
        </form>

        <p className="mt-4 text-[11px] text-muted-foreground">
          Si no marcas la casilla, solo usaremos tu email para enviarte el resultado.{' '}
          <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline">Política de privacidad</a>.
        </p>
      </motion.div>
    </div>
  )
}

function SubmittingScreen() {
  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        className="text-center"
      >
        <Loader2 size={48} className="mx-auto text-warm animate-spin mb-4" />
        <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 mb-1">
          Wir werten deine Antworten aus…
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Die KI prüft deine offenen Antworten.
        </p>
      </motion.div>
    </div>
  )
}

function ResultScreen({ result, loggedIn, plansLive, onContinue }) {
  const { level, breakdown } = result || {}
  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900 px-4 py-8">
      <motion.div
        initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }}
        className="max-w-md mx-auto"
      >
        <div className="text-center mb-8">
          <motion.div
            initial={{ scale: 0 }} animate={{ scale: 1 }}
            transition={{ type: 'spring', damping: 18, stiffness: 200, delay: 0.2 }}
            className="inline-block mb-4"
          >
            <div className="w-24 h-24 rounded-full bg-gradient-to-br from-warm to-orange-600 flex items-center justify-center shadow-lg">
              <Trophy size={42} className="text-warm-foreground" />
            </div>
          </motion.div>
          <p className="text-xs font-bold uppercase tracking-widest text-warm mb-2">Dein Niveau</p>
          <h1 className="text-6xl font-extrabold text-gray-800 dark:text-gray-100 mb-3">
            {level}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 max-w-xs mx-auto leading-relaxed">
            {LEVEL_DESCRIPTIONS[level]}
          </p>
        </div>

        {/* Breakdown */}
        <div className="card mb-6">
          <h3 className="font-bold text-gray-800 dark:text-gray-100 text-sm mb-3 uppercase tracking-wider">
            Aufschlüsselung nach Niveau
          </h3>
          <div className="space-y-2.5">
            {breakdown && Object.entries(breakdown).map(([lvl, score]) => {
              const pct = Math.round(score * 100)
              const passed = score >= 0.7
              return (
                <div key={lvl} className="flex items-center gap-3">
                  <span className={`w-8 font-bold text-sm ${passed ? 'text-success' : 'text-muted-foreground'}`}>
                    {lvl}
                  </span>
                  <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.8, delay: 0.3 }}
                      className={passed ? 'h-full bg-success' : 'h-full bg-muted-foreground/40'}
                    />
                  </div>
                  <span className="w-12 text-right text-xs text-muted-foreground">{pct}%</span>
                </div>
              )
            })}
          </div>
        </div>

        {/* CTA */}
        {loggedIn ? (
          <Button onClick={onContinue} variant="primary" size="lg" className="w-full">
            Starte deine Übungen <ArrowRight size={18} className="ml-2" />
          </Button>
        ) : (
          <>
            <Button onClick={onContinue} variant="primary" size="lg" className="w-full">
              {plansLive ? 'Ver planes y empezar' : 'Probar gratis: 10.000 XP'} <ArrowRight size={18} className="ml-2" />
            </Button>
            <p className="text-center text-xs text-muted-foreground mt-3">
              {NEXT_LEVEL[level] ? `Tu ruta para pasar de ${level} a ${NEXT_LEVEL[level]}.` : 'Tu ruta para seguir avanzando.'}
              {plansLive ? ' 14 días de garantía.' : ''}
            </p>
          </>
        )}

        {/* Secondary CTA: live classes with native teachers */}
        <a
          href="https://b2c.aprender-aleman.de/"
          target="_blank"
          rel="noopener noreferrer"
          className="group block relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 p-5 mt-5 shadow-lg hover:shadow-xl transition-all"
        >
          <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2" />
          <div className="absolute bottom-0 left-0 w-24 h-24 bg-white/5 rounded-full translate-y-1/2 -translate-x-1/2" />

          <div className="relative flex items-center gap-4">
            <div className="w-12 h-12 bg-white/15 backdrop-blur-sm rounded-xl flex items-center justify-center shrink-0 border border-white/20 group-hover:scale-110 transition-transform">
              <Video size={22} className="text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="inline-flex items-center gap-1.5 bg-white/15 text-white/90 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider mb-1.5">
                <Users size={11} /> Clases en vivo
              </div>
              <h3 className="text-white font-extrabold text-base leading-tight">
                Aprende alemán con <span className="text-yellow-200">profesores nativos alemanes que hablan español</span>
              </h3>
              <p className="text-white/85 text-xs mt-1 leading-relaxed">
                Agenda una <strong>Clase de Prueba Gratis</strong> y descubre lo rápido que puedes avanzar.
              </p>
            </div>
            <ExternalLink size={16} className="text-white/80 shrink-0 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </a>
      </motion.div>
    </div>
  )
}

function ErrorScreen({ message, onRetry }) {
  return (
    <div className="min-h-screen-d bg-gradient-to-br from-orange-50 via-white to-amber-50 flex items-center justify-center p-4">
      <div className="text-center max-w-md">
        <div className="text-5xl mb-4">😕</div>
        <h1 className="text-xl font-bold mb-2">{message}</h1>
        <Button onClick={onRetry} variant="primary">Neu laden</Button>
      </div>
    </div>
  )
}
