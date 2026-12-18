import React, { useState, useRef, useEffect, useCallback } from 'react'
import { MessageCircle, X, Send, Bot, User, Sparkles, HelpCircle, Loader2, Trash2, Mic, Square, Volume2, VolumeX } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { isSpeechRecognitionSupported, startRecognition, speak, stopSpeaking } from '../../utils/speech'

const API_URL = import.meta.env.VITE_API_URL || ''

const MODES = {
  tutor: {
    label: 'Hans · KI-Lehrer',
    icon: Sparkles,
    color: 'from-orange-500 to-amber-500',
    placeholder: 'Frag Hans auf Deutsch oder Spanisch...',
    description: 'Tu profesor personal que conoce tu progreso',
  },
  support: {
    label: 'Support',
    icon: HelpCircle,
    color: 'from-blue-500 to-indigo-500',
    placeholder: 'Wie funktioniert...?',
    description: 'Ayuda técnica sobre la plataforma',
  },
}

// Contextual quick prompts that Hans understands — visible when the
// chat is empty. Alumno da un click en vez de escribir.
const QUICK_PROMPTS = [
  'Übe meine gespeicherten Wörter mit mir (practica conmigo mis palabras guardadas).',
  '¿Cuál fue mi último error? Ayúdame a repasarlo.',
  '¿En qué tema debería enfocarme para llegar a mi próximo nivel?',
  'Hazme una pregunta rápida de gramática para practicar.',
  'Explica la Adjektivdeklination con un ejemplo.',
]

export default function ChatBot() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('tutor')
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPulse, setShowPulse] = useState(true)
  const [voiceMode, setVoiceMode] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const [playingAudio, setPlayingAudio] = useState(null) // message index currently playing

  const messagesEndRef = useRef(null)
  const inputRef = useRef(null)
  const recognitionRef = useRef(null)
  const timerRef = useRef(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (open && !voiceMode && inputRef.current) inputRef.current.focus()
  }, [open, voiceMode])

  useEffect(() => {
    if (open) setShowPulse(false)
  }, [open])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
      if (recognitionRef.current) { recognitionRef.current.abort(); recognitionRef.current = null }
      stopSpeaking()
    }
  }, [])

  const getToken = () => localStorage.getItem('auth_token')
  const authHeaders = (extra = {}) => {
    const token = getToken()
    return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }
  }

  // ─── TEXT CHAT ─────────────────────────────────────
  const sendMessage = async (text) => {
    const msg = (text || input).trim()
    if (!msg || loading) return

    const userMsg = { role: 'user', content: msg }
    const newMessages = [...messages, userMsg]
    setMessages(newMessages)
    setInput('')
    setLoading(true)

    try {
      const res = await fetch(`${API_URL}/api/chat`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ message: msg, mode, history: newMessages.slice(-20) }),
      })
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}))
        if (body.code === 'hans_not_in_plan') {
          setMessages(prev => [...prev, { role: 'assistant', content: 'Hans está incluido en el plan Schule + Hans. Puedes cambiar de plan desde tu perfil.' }])
          return
        }
      }
      if (!res.ok) throw new Error()
      const data = await res.json()
      const assistantMsg = { role: 'assistant', content: data.reply }
      setMessages(prev => [...prev, assistantMsg])

      // Auto-speak in voice mode via browser SpeechSynthesis
      if (voiceMode && data.reply) {
        speakText(data.reply, messages.length + 1)
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: '❌ Verbindungsfehler. Bitte versuche es erneut.' }])
    } finally {
      setLoading(false)
    }
  }

  // ─── VOICE INPUT (Web Speech Recognition) ─────────
  const startRecording = () => {
    if (!isSpeechRecognitionSupported()) {
      setMessages(prev => [...prev, { role: 'assistant', content: 'Dein Browser unterstützt keine Spracherkennung. Nutze bitte Chrome, Edge oder Safari.' }])
      return
    }
    stopSpeaking()
    setRecording(true)
    setRecordingTime(0)
    timerRef.current = setInterval(() => setRecordingTime(t => t + 1), 1000)
    recognitionRef.current = startRecognition({
      lang: 'de-DE',
      onPartial: () => {},
    })
  }

  const stopRecording = useCallback(async () => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    setRecording(false)
    if (!recognitionRef.current) return
    const { transcript } = await recognitionRef.current.stop()
    recognitionRef.current = null
    if (!transcript || transcript.trim().length === 0) {
      setMessages(prev => [...prev, { role: 'assistant', content: '🎙️ (kein Audio erkannt)' }])
      return
    }
    // Send the recognized text through the normal text-chat path;
    // the reply is auto-spoken in voiceMode.
    sendMessage(transcript)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ─── TTS: browser SpeechSynthesis ─────────────────
  const speakText = async (text, msgIndex) => {
    setPlayingAudio(msgIndex ?? -1)
    await speak(text, {
      lang: 'de-DE',
      onEnd: () => setPlayingAudio(null),
    })
    setPlayingAudio(null)
  }

  const stopAudio = () => {
    stopSpeaking()
    setPlayingAudio(null)
  }

  // ─── HANDLERS ─────────────────────────────────────
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  const clearChat = () => {
    setMessages([])
    stopAudio()
  }

  const switchMode = (newMode) => {
    if (newMode !== mode) { setMode(newMode); setMessages([]); stopAudio() }
  }

  const toggleVoiceMode = () => {
    if (recording) stopRecording()
    stopAudio()
    setVoiceMode(v => !v)
  }

  const handleMicClick = () => {
    if (recording) stopRecording()
    else startRecording()
  }

  const formatTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

  const currentMode = MODES[mode]
  const ModeIcon = currentMode.icon

  if (!user) return null

  return (
    <>
      {/* Floating button */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed right-4 sm:right-6 z-30 flex items-center justify-center w-14 h-14 rounded-full bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg hover:shadow-xl hover:scale-105 transition-all duration-200 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:bottom-6"
          aria-label="Chat öffnen"
        >
          <MessageCircle className="w-6 h-6" />
          {showPulse && <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 rounded-full animate-pulse" />}
        </button>
      )}

      {/* Chat window */}
      {open && (
        <div className="fixed inset-0 sm:inset-auto sm:bottom-6 sm:right-6 z-50 w-full sm:w-[380px] sm:max-w-[calc(100vw-2rem)] h-full sm:h-[560px] sm:max-h-[calc(100dvh-4rem)] flex flex-col bg-white dark:bg-gray-900 sm:rounded-2xl shadow-2xl sm:border border-gray-200 dark:border-gray-700 overflow-hidden">
          {/* Header */}
          <div className={`bg-gradient-to-r ${currentMode.color} p-3 sm:p-4 text-white`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ModeIcon className="w-5 h-5" />
                <span className="font-semibold text-sm sm:text-base">{currentMode.label}</span>
                {voiceMode && (
                  <span className="text-[10px] bg-white/25 px-1.5 py-0.5 rounded-full font-medium">VOZ</span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {messages.length > 0 && (
                  <button onClick={clearChat} className="p-2.5 sm:p-1.5 rounded-lg hover:bg-white/20 transition-colors" title="Chat löschen">
                    <Trash2 className="w-5 h-5 sm:w-4 sm:h-4" />
                  </button>
                )}
                <button onClick={() => setOpen(false)} className="p-2.5 sm:p-1.5 rounded-lg hover:bg-white/20 transition-colors">
                  <X className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>
              </div>
            </div>
            {/* Mode switcher */}
            <div className="flex gap-2 mt-2 sm:mt-3">
              {Object.entries(MODES).map(([key, m]) => (
                <button
                  key={key}
                  onClick={() => switchMode(key)}
                  className={`flex-1 text-xs py-2 sm:py-1.5 px-2 rounded-lg transition-all ${mode === key ? 'bg-white/30 font-semibold' : 'bg-white/10 hover:bg-white/20'}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
            {messages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center text-gray-400 dark:text-gray-500 gap-3">
                <ModeIcon className="w-10 h-10 opacity-50" />
                <p className="text-sm">{currentMode.description}</p>
                {voiceMode ? (
                  <p className="text-xs text-gray-400">Drücke das Mikrofon zum Sprechen</p>
                ) : (
                  <div className="space-y-1.5 w-full">
                    {(mode === 'tutor'
                      ? QUICK_PROMPTS
                      : ['Wie funktionieren die Übungen?', 'Was beinhaltet das Abo?', 'Wie übe ich für die Prüfung?']
                    ).map((q) => (
                      <button
                        key={q}
                        onClick={() => { sendMessage(q) }}
                        className={`w-full text-left text-sm sm:text-xs px-3 py-3 sm:py-2 rounded-xl sm:rounded-lg bg-gray-50 dark:bg-gray-800 ${mode === 'tutor' ? 'hover:bg-orange-50' : 'hover:bg-blue-50'} dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 transition-colors`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {msg.role === 'assistant' && (
                  <div className="flex-shrink-0 w-7 h-7 rounded-full bg-gradient-to-br from-orange-100 to-amber-100 dark:from-orange-900/30 dark:to-amber-900/30 flex items-center justify-center">
                    <Bot className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                  </div>
                )}
                <div className={`max-w-[80%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                  msg.role === 'user'
                    ? 'bg-gradient-to-br from-orange-500 to-amber-500 text-white rounded-br-md'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200 rounded-bl-md'
                }`}>
                  {msg.content}
                  {/* Play button on assistant messages */}
                  {msg.role === 'assistant' && !msg.content.startsWith('❌') && (
                    <button
                      onClick={() => {
                        if (playingAudio === i) stopAudio()
                        else speakText(msg.content, i)
                      }}
                      className="mt-1.5 flex items-center gap-1.5 text-xs py-1 opacity-70 hover:opacity-100 transition-opacity"
                    >
                      {playingAudio === i
                        ? <><VolumeX className="w-3.5 h-3.5" /> Stopp</>
                        : <><Volume2 className="w-3.5 h-3.5" /> Anhören</>
                      }
                    </button>
                  )}
                </div>
                {msg.role === 'user' && (
                  <div className="flex-shrink-0 w-7 h-7 rounded-full bg-gradient-to-br from-gray-200 to-gray-300 dark:from-gray-700 dark:to-gray-600 flex items-center justify-center">
                    <User className="w-4 h-4 text-gray-600 dark:text-gray-300" />
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex gap-2 justify-start">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-gradient-to-br from-orange-100 to-amber-100 dark:from-orange-900/30 dark:to-amber-900/30 flex items-center justify-center">
                  <Bot className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                </div>
                <div className="bg-gray-100 dark:bg-gray-800 rounded-2xl rounded-bl-md px-4 py-3">
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input area */}
          <div className="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-gray-200 dark:border-gray-700">
            {/* Voice mode: big mic button */}
            {voiceMode ? (
              <div className="flex flex-col items-center gap-2 py-2">
                {recording && (
                  <div className="flex items-center gap-2 text-sm text-red-500">
                    <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                    Aufnahme {formatTime(recordingTime)}
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleMicClick}
                    disabled={loading}
                    className={`flex items-center justify-center w-16 h-16 rounded-full transition-all duration-200 ${
                      recording
                        ? 'bg-red-500 hover:bg-red-600 animate-pulse'
                        : 'bg-gradient-to-br from-orange-500 to-amber-500 hover:shadow-lg hover:scale-105'
                    } text-white disabled:opacity-40`}
                  >
                    {recording ? <Square className="w-7 h-7" /> : <Mic className="w-7 h-7" />}
                  </button>
                  <button
                    onClick={toggleVoiceMode}
                    className="p-3 rounded-xl text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    title="Zum Text wechseln"
                  >
                    <Send className="w-5 h-5" />
                  </button>
                </div>
                <p className="text-xs text-gray-400">
                  {recording ? 'Drücke zum Stoppen' : 'Drücke zum Sprechen'}
                </p>
              </div>
            ) : (
              /* Text mode */
              <div className="flex gap-2 items-end">
                <button
                  onClick={toggleVoiceMode}
                  className="flex items-center justify-center w-11 h-11 shrink-0 rounded-xl text-gray-400 hover:text-orange-500 hover:bg-orange-50 dark:hover:bg-gray-800 transition-all"
                  title="Sprachmodus"
                >
                  <Mic className="w-5 h-5" />
                </button>
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={currentMode.placeholder}
                  rows={1}
                  style={{ maxHeight: '120px' }}
                  className="flex-1 resize-none rounded-xl border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 px-3.5 py-2.5 text-sm text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-transparent"
                />
                <button
                  onClick={() => sendMessage()}
                  disabled={!input.trim() || loading}
                  className="flex items-center justify-center w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white disabled:opacity-40 disabled:cursor-not-allowed hover:shadow-md transition-all"
                >
                  <Send className="w-5 h-5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
