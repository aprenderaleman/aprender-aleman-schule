import React, { useEffect, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Zap, Play, Trophy, Flame, Video, Users, ExternalLink, MessageCircle, Mic, Sparkles, Clock, ArrowRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useProgress } from '../context/ProgressContext'
import Navbar from '../components/Layout/Navbar'
import Footer from '../components/Layout/Footer'
import SkillCard from '../components/Dashboard/SkillCard'
import StreakCounter from '../components/Dashboard/StreakCounter'
import HansSuggestion from '../components/Dashboard/HansSuggestion'
import RecentBadges from '../components/Dashboard/RecentBadges'
import ReviewChallenge from '../components/Dashboard/ReviewChallenge'
import LearningRoadmap from '../components/Dashboard/LearningRoadmap'
import NextExerciseCard from '../components/Dashboard/NextExerciseCard'
import ReviewPrompt from '../components/UI/ReviewPrompt'
import AnimatedNumber from '../components/UI/AnimatedNumber'
import Toast from '../components/UI/Toast'
import { EXERCISES } from '../utils/exercises'
import { getPlan, track } from '../data/plans'

const SKILLS = ['grammar', 'reading', 'listening', 'writing', 'speaking']

export default function Dashboard() {
  const { user, toast } = useAuth()
  const { progress } = useProgress()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const hasHans = user?.subscription?.hasHans !== false

  // Vuelta de Stripe con el pago confirmado: se registra la compra una vez.
  useEffect(() => {
    if (searchParams.get('payment') !== 'success' || !user?.subscription?.paid) return
    const plan = getPlan(user.subscription.plan) || getPlan(searchParams.get('plan'))
    // La marca evita contarla dos veces si el efecto se repite.
    if (!sessionStorage.getItem('schule_purchase_tracked')) {
      sessionStorage.setItem('schule_purchase_tracked', '1')
      track('purchase', { plan: plan?.id, value: plan?.value, currency: 'EUR' })
    }
    setSearchParams({}, { replace: true })
  }, [searchParams, setSearchParams, user])

  const lastExercise = useMemo(() => {
    if (!progress.exerciseHistory?.length) return null
    const lastId = progress.exerciseHistory[0]?.exerciseId
    return EXERCISES.find(e => e.id === lastId)
  }, [progress.exerciseHistory])

  const container = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { staggerChildren: 0.1 } }
  }
  const item = { hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0 } }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <Toast toast={toast} />
      <ReviewPrompt exerciseHistory={progress.exerciseHistory || []} />

      <main id="main" className="max-w-7xl md:pl-72 mx-auto px-4 sm:px-6 py-8 flex-1 w-full">
        {/* Greeting */}
        <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
          <h1 className="text-3xl font-extrabold text-gray-800 dark:text-gray-100">
            Hallo, <span className="text-orange-500">{user?.name}</span>! 👋
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1 text-lg">
            Du bist auf Niveau <span className="font-bold text-orange-500">{user?.level}</span>. Lass uns üben!
          </p>
        </motion.div>

        {/* Hans proactivo — sugerencia contextual segun patrones de errores */}
        <HansSuggestion />

        {/* Streak */}
        <motion.div variants={container} initial="hidden" animate="show" className="mb-8">
          <motion.div variants={item}>
            <StreakCounter streak={progress.streak} />
          </motion.div>
        </motion.div>

        {/* Next exercise CTA — drives the learning path */}
        <NextExerciseCard />

        {/* Review challenge — earn +2000 XP for trial users (only shown if not yet reviewed) */}
        <ReviewChallenge />

        {/* Visual roadmap of the user's level */}
        <LearningRoadmap />

        {/* Skills grid — historical scores, kept as a secondary stat */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 mb-8">
          {SKILLS.map((skill, idx) => (
            <SkillCard
              key={skill}
              skill={skill}
              score={progress.skillScores?.[skill] || 0}
              index={idx}
            />
          ))}
        </div>

        {/* Bottom row */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Quick start */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.3 }}
            className="card"
          >
            <h2 className="font-bold text-gray-800 dark:text-gray-100 text-lg mb-4 flex items-center gap-2">
              <Play size={18} className="text-orange-500" />
              Schnellstart
            </h2>
            <div className="grid grid-cols-2 gap-3">
              {[
                { type: 'grammar',   label: 'Grammatik', emoji: '📚', color: 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300' },
                { type: 'reading',   label: 'Lesen',     emoji: '📖', color: 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300' },
                { type: 'listening', label: 'Hören',     emoji: '🎧', color: 'bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300' },
                { type: 'writing',   label: 'Schreiben', emoji: '✍️', color: 'bg-pink-50 dark:bg-pink-900/20 text-pink-700 dark:text-pink-300' },
              ].map(({ type, label, emoji, color }) => (
                  <button
                    key={type}
                    onClick={() => navigate(`/ejercicios?tipo=${type}`)}
                    aria-label={`${label}-Übung starten`}
                    className={`${color} rounded-xl p-4 text-left hover:opacity-80 transition-opacity`}
                  >
                    <span className="text-2xl block mb-2">{emoji}</span>
                    <p className="font-semibold text-sm">{label}</p>
                  </button>
              ))}
            </div>
          </motion.div>

          {/* Recent badges */}
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.4 }}>
            <RecentBadges earnedIds={progress.achievements || []} />
          </motion.div>
        </div>

        {/* Club de conversación: solo en el plan con Club. El Club vive en la
            plataforma de la academia; el alumno entra con el acceso que
            recibió por correo al suscribirse. */}
        {user?.subscription?.hasClub && (
          <motion.a
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.45 }}
            href="https://b2c.aprender-aleman.de"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-8 flex flex-col sm:flex-row items-center gap-5 rounded-3xl bg-gray-900 text-white p-6 md:p-8 border border-orange-500/40 hover:shadow-2xl transition-shadow"
          >
            <div className="w-16 h-16 rounded-2xl bg-orange-500 flex items-center justify-center shrink-0"><Users size={30} /></div>
            <div className="flex-1 text-center sm:text-left">
              <p className="text-xs font-bold uppercase tracking-widest text-orange-400 mb-1">Incluido en tu plan</p>
              <h2 className="text-xl md:text-2xl font-extrabold">Club de conversación · sábados a las 16:00</h2>
              <p className="text-sm text-gray-300 mt-1.5 leading-relaxed">
                Clase en vivo con profesor nativo (hora de Berlín). Entra en la plataforma de Aprender-Aleman.de con el acceso que te enviamos
                por correo y pulsa «Me apunto» en el sábado que quieras.
              </p>
            </div>
            <span className="inline-flex items-center gap-2 bg-orange-500 text-white font-bold px-5 py-3 rounded-xl whitespace-nowrap">
              Ir al Club <ExternalLink size={16} />
            </span>
          </motion.a>
        )}

        {/* Hans - Virtual Teacher CTA (HERO) */}
        {hasHans && <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="mt-8"
        >
          <a
            href={user?.subscription?.paid ? '/abrir-hans' : 'https://hans.aprender-aleman.de'}
            target="_blank"
            rel="noopener noreferrer"
            className="block relative overflow-hidden bg-gradient-to-br from-indigo-700 via-purple-700 to-pink-600 rounded-3xl p-8 md:p-10 hover:shadow-2xl hover:scale-[1.005] transition-all group border-2 border-white/10"
          >
            <div className="absolute -top-20 -right-20 w-64 h-64 bg-gradient-to-br from-pink-400/30 to-purple-500/20 rounded-full blur-3xl" />
            <div className="absolute -bottom-20 -left-20 w-72 h-72 bg-gradient-to-br from-blue-400/30 to-indigo-500/20 rounded-full blur-3xl" />
            <div className="absolute top-1/2 left-1/2 w-40 h-40 bg-yellow-400/10 rounded-full blur-2xl animate-pulse" />

            <div className="absolute top-5 right-5 md:top-7 md:right-7 flex items-center gap-1.5 bg-yellow-400 text-yellow-900 text-[10px] md:text-xs font-extrabold px-3 py-1.5 rounded-full uppercase tracking-widest shadow-lg animate-pulse">
              <Sparkles size={12} /> KI 24/7
            </div>

            <div className="relative flex flex-col md:flex-row items-center gap-6 md:gap-8">
              <div className="relative shrink-0">
                <div className="absolute inset-0 bg-white/20 rounded-full blur-2xl scale-110 group-hover:scale-125 transition-transform" />
                <div className="relative w-28 h-28 md:w-36 md:h-36 bg-gradient-to-br from-white/30 to-white/10 backdrop-blur-sm rounded-full flex items-center justify-center text-7xl md:text-8xl border-2 border-white/20 shadow-2xl group-hover:scale-110 transition-transform">
                  🤖
                </div>
                <div className="absolute bottom-2 right-2 w-5 h-5 md:w-6 md:h-6 bg-green-400 rounded-full border-4 border-white shadow-lg">
                  <span className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-75" />
                </div>
              </div>

              <div className="flex-1 text-center md:text-left">
                <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur-sm rounded-full px-3 py-1 mb-3 border border-white/20">
                  <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
                  <span className="text-white/90 text-xs font-semibold uppercase tracking-wider">Jetzt online</span>
                </div>
                <h2 className="text-white font-extrabold text-3xl md:text-4xl leading-tight mb-2">
                  Triff <span className="text-yellow-300">Hans</span> 👋
                </h2>
                <p className="text-white/90 text-lg md:text-xl font-semibold mb-2">
                  Dein virtueller Deutschlehrer — rund um die Uhr verfügbar
                </p>
                <p className="text-white/75 text-sm md:text-base leading-relaxed mb-5 max-w-2xl">
                  Unterhalte dich mit Hans per <strong className="text-white">Text oder Sprache</strong>. Er korrigiert deine Aussprache, erklärt Grammatik, beantwortet Fragen und hilft dir beim Üben natürlicher Konversationen — wann immer du willst.
                </p>

                <div className="flex flex-wrap justify-center md:justify-start gap-2 mb-5">
                  <div className="inline-flex items-center gap-1.5 bg-white/15 backdrop-blur-sm text-white text-xs md:text-sm font-semibold px-3 py-1.5 rounded-full border border-white/20">
                    <MessageCircle size={14} /> Textchat
                  </div>
                  <div className="inline-flex items-center gap-1.5 bg-white/15 backdrop-blur-sm text-white text-xs md:text-sm font-semibold px-3 py-1.5 rounded-full border border-white/20">
                    <Mic size={14} /> Sprachchat
                  </div>
                  <div className="inline-flex items-center gap-1.5 bg-white/15 backdrop-blur-sm text-white text-xs md:text-sm font-semibold px-3 py-1.5 rounded-full border border-white/20">
                    <Clock size={14} /> 24/7 verfügbar
                  </div>
                  <div className="inline-flex items-center gap-1.5 bg-white/15 backdrop-blur-sm text-white text-xs md:text-sm font-semibold px-3 py-1.5 rounded-full border border-white/20">
                    <Sparkles size={14} /> KI-gestützt
                  </div>
                </div>

                <span className="inline-flex items-center gap-2 bg-white text-purple-700 text-base md:text-lg font-extrabold px-6 py-3 rounded-2xl shadow-xl group-hover:shadow-2xl group-hover:scale-105 transition-all">
                  <MessageCircle size={20} />
                  Jetzt mit Hans sprechen
                  <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
                </span>
              </div>
            </div>
          </a>
        </motion.div>}

        {/* CTA: Live classes */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45 }}
          className="mt-6"
        >
          <a
            href="https://aprender-aleman.de/de"
            target="_blank"
            rel="noopener noreferrer"
            className="group block relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 p-5 sm:p-6 shadow-lg hover:shadow-xl transition-all"
          >
            <div className="absolute top-0 right-0 w-48 h-48 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2" />
            <div className="absolute bottom-0 left-0 w-32 h-32 bg-white/5 rounded-full translate-y-1/2 -translate-x-1/2" />

            <div className="relative flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
              <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white/15 backdrop-blur-sm rounded-2xl flex items-center justify-center shrink-0 border border-white/20 group-hover:scale-110 transition-transform">
                <Video size={32} className="text-white sm:w-10 sm:h-10" />
              </div>
              <div className="flex-1 text-center sm:text-left">
                <div className="inline-flex items-center gap-1.5 bg-white/15 text-white/90 text-[10px] sm:text-xs font-bold px-2.5 py-1 rounded-full uppercase tracking-wider mb-2">
                  <Users size={12} /> Live-Unterricht
                </div>
                <h3 className="text-white font-extrabold text-lg sm:text-xl leading-tight mb-1">
                  Lerne Deutsch mit <span className="text-yellow-300">muttersprachlichen Lehrern</span>
                </h3>
                <p className="text-white/80 text-sm leading-relaxed max-w-xl">
                  Ergänze dein Selbststudium mit Live-Unterricht per Video. Kleine Gruppen, flexible Zeiten, echte Konversation.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 bg-white text-emerald-700 text-sm sm:text-base font-extrabold px-5 py-2.5 sm:px-6 sm:py-3 rounded-xl shadow-lg group-hover:shadow-xl group-hover:scale-105 transition-all shrink-0">
                Mehr erfahren
                <ExternalLink size={16} className="group-hover:translate-x-0.5 transition-transform" />
              </div>
            </div>
          </a>
        </motion.div>

        {/* Stats summary */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
        >
          {[
            { label: 'Abgeschlossene Übungen', value: progress.completedExercises?.length || 0, icon: Trophy },
            { label: 'Gesamt-XP',              value: progress.xp || 0,                        icon: Zap },
            { label: 'Serien-Tage',            value: progress.streak || 0,                    icon: Flame },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="card text-center">
              <Icon size={24} className="text-orange-500 mx-auto mb-2" />
              <p className="text-2xl font-extrabold text-gray-800 dark:text-gray-100">
                <AnimatedNumber value={value} />
              </p>
              <p className="text-xs text-gray-400 mt-0.5">{label}</p>
            </div>
          ))}
        </motion.div>
      </main>
      <Footer />
    </div>
  )
}
