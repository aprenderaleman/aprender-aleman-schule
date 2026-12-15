import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  CheckCircle, ChevronRight, Star, Moon, Sun, ShieldCheck, Bot, BookOpen,
  GraduationCap, RotateCw, Users, Mic, PenLine, Target, Zap,
} from 'lucide-react'
import Button from '../components/UI/Button'
import Footer from '../components/Layout/Footer'
import Logo from '../components/UI/Logo'
import { useTheme } from '../context/ThemeContext'
import { useAuth } from '../context/AuthContext'
import PlanCard from '../components/UI/PlanCard'
import { PLANS, track, goToCheckout, fetchPlansStatus } from '../data/plans'
import { ACADEMY_REVIEWS } from '../data/legal'

const API_URL = import.meta.env.VITE_API_URL || ''

// Cifras del catálogo real (server/exerciseTotals.json y server/deutsch*/content).
const STATS = [
  { n: '770', label: 'ejercicios con corrección' },
  { n: '202', label: 'lecciones en 5 cursos' },
  { n: 'A1–C1', label: 'todos los niveles' },
  { n: '24/7', label: 'Hans, tu profe de IA' },
]

const PAINS = [
  'Entiendes bastante, pero cuando te toca hablar te quedas en blanco.',
  'Las apps de vocabulario son entretenidas, pero no te preparan para un examen.',
  'Fallas un ejercicio y nadie te explica por qué.',
  'Una academia o un profesor particular no encajan en tu horario ni en tu bolsillo.',
]

const INCLUDED = [
  { icon: BookOpen, title: '5 cursos completos, de A1 a C1', desc: '202 lecciones ordenadas paso a paso y 25 historias para leer en alemán.' },
  { icon: Target, title: '770 ejercicios con corrección al instante', desc: 'Gramática, Lesen, Hören, Schreiben y Sprechen. En A1 y A2, la explicación de cada fallo está en español.' },
  { icon: PenLine, title: 'Corrección de tus textos y de tu voz', desc: 'Escribes o hablas, y recibes tus errores corregidos, sugerencias y una respuesta modelo de tu nivel.' },
  { icon: GraduationCap, title: 'Simulacros del examen oficial', desc: 'Exámenes completos con el formato del certificado oficial y sus cuatro módulos: Lesen, Hören, Schreiben y Sprechen, con nota por módulo.' },
  { icon: RotateCw, title: 'Repaso de tus errores', desc: 'Lo que fallas vuelve a los pocos días, justo cuando toca repasarlo.' },
  { icon: Bot, title: 'Hans, tu profe de IA', desc: 'Conoce tu progreso y tus errores, y responde a cualquier hora. Incluido en el plan Schule + Hans.' },
]

const EXAM_POINTS = [
  { title: 'Simulacros completos, de A1 a C1', desc: 'Con la estructura del Goethe-Zertifikat: las mismas partes, tiempos y tipos de tarea.' },
  { title: 'Los cuatro módulos, con nota', desc: 'Lesen, Hören, Schreiben y Sprechen. Ves tu resultado por módulo y sabes cuál te falta.' },
  { title: 'Corrección de lo que escribes y dices', desc: 'Schreiben y Sprechen se evalúan con los criterios del examen: contenido, coherencia, vocabulario y gramática, con tus errores corregidos.' },
  { title: 'Cursos que siguen el temario del examen', desc: 'Gramática y vocabulario ordenados por nivel, y lo que fallas vuelve hasta que lo dominas.' },
]

const STEPS = [
  { n: '1', title: 'Haz el test de nivel', desc: 'Gratis y sin tarjeta. En unos minutos sabes si estás en A1, B1 o C1.' },
  { n: '2', title: 'Sigue tu ruta', desc: 'Schule te dice qué ejercicio toca hoy. Tú solo entras y practicas.' },
  { n: '3', title: 'Pregunta y habla', desc: 'Hans resuelve tus dudas al momento y el Club te pone a hablar con personas reales.' },
]

// Schule va en la primera columna para que en móvil se vea sin desplazar la tabla.
const COMPARE_COLS = ['Schule', 'Apps de idiomas', 'Academia', 'Profesor particular']
const COMPARE_ROWS = [
  ['Pensado para hispanohablantes', 'Sí', 'A veces', 'Depende', 'Depende'],
  ['Te prepara para el examen', 'Sí', 'Rara vez', 'Sí', 'Sí'],
  ['Corrige tus textos y tu voz', 'Sí', 'Rara vez', 'Sí', 'Sí'],
  ['Disponible a cualquier hora', 'Sí', 'Sí', 'No', 'No'],
  ['Conversación en vivo', 'Con el plan con Club', 'No', 'Sí', 'Sí'],
  ['Precio', 'Desde 9 €/mes', 'Bajo', 'Alto', 'Muy alto'],
]

const FAQ = [
  { q: '¿Me sirve si empiezo de cero?', a: 'Sí. El curso A1 arranca desde tu primera frase en alemán, y en A1 y A2 las explicaciones de gramática están en español.' },
  { q: '¿Para qué exámenes me prepara?', a: 'Los cursos y los simulacros siguen el formato de los certificados de alemán de A1 a C1, con sus cuatro módulos: Lesen, Hören, Schreiben y Sprechen.' },
  { q: '¿Hans habla español?', a: 'Puedes escribirle en español. Hans responde en alemán adaptado a tu nivel y te traduce al español las palabras difíciles, para que practiques sin perderte.' },
  { q: '¿Cómo funciona la garantía de 14 días?', a: 'Si en los primeros 14 días decides que Schule no es para ti, pides la devolución desde tu perfil con un clic y recuperas el 100 % de lo que pagaste. Sin preguntas.' },
  { q: '¿Puedo cancelar cuando quiera?', a: 'Sí. Cancelas tú mismo desde tu perfil, sin llamadas ni correos.' },
  { q: '¿Cuándo es el Club de conversación?', a: 'Cada sábado a las 16:00 (hora de Berlín), online y en vivo, en grupo y con un profesor alemán nativo. Está incluido en el plan Schule + Hans + Club.' },
  { q: '¿Funciona en el móvil?', a: 'Sí. Schule funciona en el navegador de tu móvil, tablet u ordenador, sin instalar nada.' },
  { q: 'Ya soy alumno de Aprender-Aleman.de', a: 'Entonces Schule ya está incluido en tu curso. Entra desde tu plataforma de alumno.' },
]

function scrollToPlans(from) {
  track('landing_cta_click', { cta: 'ver_planes', location: from })
  document.getElementById('planes')?.scrollIntoView({ behavior: 'instant' })
}

const fadeUp = { initial: { opacity: 0, y: 20 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true } }

// Ilustración de los cursos (public/kurs-art). Decorativa: alt vacío.
function Art({ src, className = '', ratio = 'aspect-[21/9]' }) {
  return (
    <motion.div {...fadeUp} className={`overflow-hidden rounded-3xl shadow-xl ${ratio} ${className}`}>
      <img src={src} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
    </motion.div>
  )
}

function SectionTitle({ kicker, children, sub }) {
  return (
    <div className="max-w-2xl mx-auto text-center mb-10">
      {kicker && <p className="text-xs font-bold uppercase tracking-widest text-orange-500 mb-2">{kicker}</p>}
      <h2 className="text-2xl sm:text-4xl font-extrabold leading-tight">{children}</h2>
      {sub && <p className="mt-3 text-gray-500 dark:text-gray-400 sm:text-lg">{sub}</p>}
    </div>
  )
}

function GuaranteeLine({ className = '' }) {
  return (
    <p className={`flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-gray-500 dark:text-gray-400 ${className}`}>
      <ShieldCheck size={16} className="text-green-500 shrink-0" />
      <span>Garantía de devolución de 14 días · Cancelas cuando quieras</span>
    </p>
  )
}

function HeroDemo() {
  return (
    <div className="bg-white dark:bg-gray-800 rounded-3xl p-5 sm:p-6 shadow-2xl border border-orange-100 dark:border-gray-700 text-left">
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-3">Así se ve un ejercicio de A1</p>
      <div className="bg-gray-50 dark:bg-gray-700/60 rounded-xl p-4 mb-3">
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">Completa la frase</p>
        <p className="text-lg font-semibold">Ich ___ müde.</p>
      </div>
      <div className="grid grid-cols-2 gap-2 mb-3">
        {['bin', 'bist', 'ist', 'sind'].map((opt, i) => (
          <div key={opt} className={`p-2.5 rounded-xl text-center text-sm font-semibold ${i === 0 ? 'bg-green-500 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
            {opt}{i === 0 && ' ✓'}
          </div>
        ))}
      </div>
      <div className="bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 rounded-xl p-3">
        <p className="text-sm font-bold text-green-700 dark:text-green-300">¡Muy bien! (Sehr gut!)</p>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
          Con «ich» (yo) usamos «bin». Conjugación completa: ich bin, du bist, er/sie/es ist…
        </p>
      </div>
    </div>
  )
}

function HansDemo() {
  return (
    <div className="bg-white dark:bg-gray-800 rounded-3xl p-5 shadow-xl border border-gray-200 dark:border-gray-700">
      <div className="flex items-center gap-3 pb-3 mb-4 border-b border-gray-100 dark:border-gray-700">
        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-orange-400 to-amber-500 flex items-center justify-center text-white">
          <Bot size={20} />
        </div>
        <div>
          <p className="font-bold leading-tight">Hans</p>
          <p className="text-xs text-gray-400">Ejemplo de conversación</p>
        </div>
      </div>
      <div className="space-y-3 text-sm">
        <div className="ml-auto max-w-[85%] bg-orange-500 text-white rounded-2xl rounded-br-md px-4 py-2.5">
          ¿Por qué se dice «Ich bin müde» y no «Ich habe müde»?
        </div>
        <div className="max-w-[90%] bg-gray-100 dark:bg-gray-700 rounded-2xl rounded-bl-md px-4 py-2.5 leading-relaxed">
          Gute Frage! «müde» ist ein Adjektiv (adjetivo). Mit Adjektiven benutzen wir <strong>sein</strong>: Ich <strong>bin</strong> müde.
          Mit <strong>haben</strong> brauchst du ein Nomen (sustantivo): Ich <strong>habe</strong> Hunger.
        </div>
        <div className="ml-auto max-w-[85%] bg-orange-500 text-white rounded-2xl rounded-br-md px-4 py-2.5">
          ¿Me pones dos frases para practicar?
        </div>
        <div className="max-w-[90%] bg-gray-100 dark:bg-gray-700 rounded-2xl rounded-bl-md px-4 py-2.5 leading-relaxed">
          Gern! Ergänze (completa): 1) Ich ___ Durst. 2) Wir ___ glücklich.
        </div>
      </div>
    </div>
  )
}

const LANDING_THEME_KEY = 'landing_theme'

export default function LandingEs() {
  // La landing es clara por defecto, con su propia preferencia: no cambia el
  // tema del resto de la app (que sigue siendo oscuro por defecto).
  const { setPageTheme } = useTheme()
  const [darkMode, setLandingDark] = useState(() => {
    try { return localStorage.getItem(LANDING_THEME_KEY) === 'dark' } catch { return false }
  })
  useEffect(() => {
    setPageTheme(darkMode ? 'dark' : 'light')
    return () => setPageTheme(null)
  }, [darkMode, setPageTheme])
  const toggleDarkMode = () => setLandingDark(prev => {
    try { localStorage.setItem(LANDING_THEME_KEY, prev ? 'light' : 'dark') } catch { /* modo privado */ }
    return !prev
  })
  const { user } = useAuth()
  const navigate = useNavigate()
  const choosePlan = async plan => {
    track('landing_cta_click', { cta: 'plan', plan: plan.id })
    if (user?.subscription?.paid) return navigate('/dashboard')
    // Directo a Stripe: la cuenta se crea cuando el pago se confirma. Solo si
    // el servidor ya lo admite; si no, el recorrido anterior.
    const status = await fetchPlansStatus()
    if (!user && !status.direct) return navigate(`/registro?plan=${plan.id}`)
    if (!goToCheckout(plan.id, user)) navigate(`/pricing?plan=${plan.id}`)
  }
  const [reviews, setReviews] = useState([])

  useEffect(() => {
    document.title = 'Schule: prepara tu examen oficial de alemán, de A1 a C1'
    fetch(`${API_URL}/api/reviews/public`)
      .then(r => r.json())
      .then(data => setReviews(Array.isArray(data.reviews) ? data.reviews : []))
      .catch(() => {})
  }, [])

  // Solo reseñas reales. Con menos de tres, la sección no se muestra.
  const showReviews = reviews.length >= 3
  const avg = showReviews ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 pb-20 sm:pb-0">
      {/* Navegación */}
      <nav className="sticky top-0 z-40 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Logo size={32} />
            <div className="leading-tight min-w-0">
              <span className="font-extrabold text-orange-500 text-lg block">Schule</span>
              <span className="block text-[11px] text-gray-400 -mt-1 truncate">de Aprender-Aleman.de</span>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <button onClick={toggleDarkMode} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500" aria-label={darkMode ? 'Activar modo claro' : 'Activar modo oscuro'}>
              {darkMode ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <Link to="/login" className="text-sm font-semibold text-gray-600 dark:text-gray-300 hover:text-orange-500 transition-colors whitespace-nowrap">
              Iniciar sesión
            </Link>
            <Button variant="primary" size="sm" onClick={() => scrollToPlans('nav')} className="hidden sm:inline-flex">Ver planes</Button>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-16 pb-14 grid lg:grid-cols-2 gap-10 items-center">
        <motion.div initial={false} className="text-center lg:text-left">
          <div className="inline-flex items-center gap-2 bg-orange-50 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-semibold mb-3 sm:mb-5">
            <Zap size={15} /> De A1 a C1 · exámenes oficiales<span className="hidden sm:inline"> · para hispanohablantes</span>
          </div>
          <h1 className="text-[1.75rem] sm:text-5xl font-extrabold leading-[1.1] mb-3 sm:mb-5">
            Aprende alemán con un profe de IA que <span className="text-gradient">conoce tus errores</span>
          </h1>
          {/* En móvil, texto corto: los dos botones tienen que verse al entrar,
              también con el aviso de cookies abierto. */}
          <p className="sm:hidden text-base text-gray-500 dark:text-gray-400 mb-4 leading-snug">
            Prepárate para tu examen oficial con ejercicios que te corrigen al instante. Desde 9 € al mes.
          </p>
          <p className="hidden sm:block text-lg text-gray-500 dark:text-gray-400 mb-7 max-w-xl mx-auto lg:mx-0 leading-relaxed">
            Prepárate para tu examen oficial de alemán: ejercicios que te corrigen al instante, simulacros con el formato del examen real
            y Hans, tu profe disponible a cualquier hora. Todo en una sola plataforma, desde 9 € al mes.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center lg:justify-start">
            <Button variant="primary" size="lg" onClick={() => scrollToPlans('hero')} className="w-full sm:w-auto whitespace-nowrap">
              Ver planes <ChevronRight size={20} className="ml-1" />
            </Button>
            <Link to="/test-de-nivel" target="_blank" rel="noopener" onClick={() => track('landing_cta_click', { cta: 'test_nivel', location: 'hero' })}>
              <Button variant="secondary" size="lg" className="w-full sm:w-auto whitespace-nowrap">Hacer el test gratis</Button>
            </Link>
          </div>
          <GuaranteeLine className="mt-4 lg:justify-start" />
        </motion.div>
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.2, duration: 0.5 }}>
          <HeroDemo />
        </motion.div>
      </section>

      {/* Cifras */}
      <section className="border-y border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-2 lg:grid-cols-4 gap-y-5 text-center">
          {STATS.map(s => (
            <div key={s.label}>
              <p className="text-2xl sm:text-3xl font-extrabold text-orange-500">{s.n}</p>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">{s.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Dolores */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-16">
        <SectionTitle kicker="¿Te suena?">Estudiar alemán por tu cuenta suele acabar así</SectionTitle>
        <div className="grid sm:grid-cols-2 gap-4">
          {PAINS.map((p, i) => (
            <motion.div key={p} {...fadeUp} transition={{ delay: i * 0.05 }} className="flex items-start gap-3 bg-gray-50 dark:bg-gray-800 rounded-2xl p-5">
              <span className="text-xl leading-none mt-0.5" aria-hidden="true">😩</span>
              <p className="text-gray-700 dark:text-gray-200">{p}</p>
            </motion.div>
          ))}
        </div>
        <p className="text-center text-lg font-semibold mt-8">
          Schule junta lo que te falta: práctica diaria, alguien que te corrija y con quién hablar.
        </p>
      </section>

      {/* Exámenes oficiales */}
      <section className="bg-gray-900 text-white py-16 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto grid lg:grid-cols-2 gap-10 items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-orange-400 mb-3">Exámenes oficiales</p>
            <h2 className="text-3xl sm:text-4xl font-extrabold leading-tight mb-4">¿Necesitas aprobar un examen de alemán? Schule te prepara para él</h2>
            <p className="text-gray-300 leading-relaxed">
              Para el visado, la nacionalidad, la universidad o el trabajo te van a pedir un certificado. En Schule practicas con el mismo formato
              que encontrarás el día del examen, de A1 a C1, para que llegues sabiendo exactamente qué te espera.
            </p>
            <Art src="/kurs-art/b1/26.webp" ratio="aspect-[3/2]" className="mt-7 max-w-md" />
          </div>
          <ul className="space-y-4">
            {EXAM_POINTS.map(p => (
              <li key={p.title} className="flex items-start gap-3 bg-white/5 border border-white/10 rounded-2xl p-4">
                <GraduationCap size={22} className="text-orange-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">{p.title}</p>
                  <p className="text-sm text-gray-300 mt-0.5">{p.desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="max-w-5xl mx-auto text-xs text-gray-500 mt-8">
          Schule es una plataforma de preparación. El examen oficial se presenta en un centro examinador autorizado.
        </p>
      </section>

      {/* Qué incluye */}
      <section className="bg-gray-50 dark:bg-gray-800/50 py-16 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto">
          <SectionTitle kicker="Todo lo que incluye" sub="Sin extras ocultos ni niveles de pago aparte.">
            Una plataforma completa para llegar a tu certificado
          </SectionTitle>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {INCLUDED.map((f, i) => (
              <motion.div key={f.title} {...fadeUp} transition={{ delay: i * 0.05 }} className="bg-white dark:bg-gray-800 rounded-2xl p-6 border border-gray-100 dark:border-gray-700">
                <div className="w-11 h-11 rounded-xl bg-orange-100 dark:bg-orange-900/30 text-orange-500 flex items-center justify-center mb-4">
                  <f.icon size={22} />
                </div>
                <h3 className="font-bold mb-1.5">{f.title}</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 leading-relaxed">{f.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Hans */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-16 grid lg:grid-cols-2 gap-10 items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-orange-500 mb-2">Hans, dein KI-Lehrer</p>
          <h2 className="text-2xl sm:text-4xl font-extrabold leading-tight mb-4">El profe que nunca se cansa de tus preguntas</h2>
          <p className="text-gray-500 dark:text-gray-400 sm:text-lg mb-6">
            Escríbele en español o en alemán, a las 7 de la mañana o a medianoche. Hans te responde en un alemán
            adaptado a tu nivel y te traduce lo difícil.
          </p>
          <ul className="space-y-3">
            {[
              [Bot, 'Sabe en qué nivel estás y qué ejercicios has fallado.'],
              [Mic, 'Puedes hablarle por voz y practicar la conversación.'],
              [PenLine, 'Te explica la gramática con ejemplos y te pone frases para practicar.'],
            ].map(([Icon, text]) => (
              <li key={text} className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-lg bg-orange-100 dark:bg-orange-900/30 text-orange-500 flex items-center justify-center shrink-0"><Icon size={16} /></span>
                <span className="pt-1">{text}</span>
              </li>
            ))}
          </ul>
          <Art src="/kurs-art/b1/91.webp" className="mt-8 hidden sm:block" />
        </div>
        <motion.div {...fadeUp}><HansDemo /></motion.div>
      </section>

      {/* Club de conversación */}
      <section className="bg-gray-900 text-white py-16 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-2 gap-10 items-center">
          <Art src="/kurs-art/a1/28.webp" ratio="aspect-[16/9]" />
          <div className="text-center lg:text-left">
          <div className="w-14 h-14 rounded-2xl bg-orange-500 flex items-center justify-center mx-auto lg:mx-0 mb-5"><Users size={26} /></div>
          <p className="text-xs font-bold uppercase tracking-widest text-orange-400 mb-2">Club de conversación</p>
          <h2 className="text-2xl sm:text-4xl font-extrabold leading-tight mb-4">
            Para aprender alemán de verdad necesitas hablar más alemán, con más personas
          </h2>
          <p className="text-gray-300 sm:text-lg mb-6">
            Cada sábado a las 16:00 te conectas a una clase en vivo con un profesor alemán nativo y otros
            estudiantes como tú. Hablas, te equivocas, te corrigen y vuelves a hablar.
          </p>
          <p className="text-sm text-orange-300 font-semibold">Incluido en el plan Schule + Hans + Club</p>
          </div>
        </div>
      </section>

      {/* Cómo funciona */}
      <section className="max-w-5xl mx-auto px-4 sm:px-6 py-16">
        <SectionTitle kicker="Cómo funciona">Tres pasos y diez minutos al día</SectionTitle>
        <Art src="/kurs-art/b1/01.webp" className="mb-10" />
        <div className="grid sm:grid-cols-3 gap-6">
          {STEPS.map(s => (
            <div key={s.n} className="text-center">
              <div className="w-12 h-12 rounded-full bg-orange-500 text-white font-extrabold text-lg flex items-center justify-center mx-auto mb-4">{s.n}</div>
              <h3 className="font-bold mb-1.5">{s.title}</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 leading-relaxed">{s.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Comparativa */}
      <section className="bg-gray-50 dark:bg-gray-800/50 py-16 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto">
          <SectionTitle kicker="Comparado con lo habitual">Lo mejor de cada opción, en una sola</SectionTitle>
          <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-left">
                  <th className="p-4" />
                  {COMPARE_COLS.map((c, i) => (
                    <th key={c} className={`p-4 font-bold ${i === 0 ? 'text-orange-500 bg-orange-50 dark:bg-orange-900/20' : 'text-gray-500 dark:text-gray-400'}`}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COMPARE_ROWS.map(([label, ...cells]) => (
                  <tr key={label} className="border-t border-gray-100 dark:border-gray-700">
                    <td className="p-4 font-semibold">{label}</td>
                    {cells.map((cell, i) => (
                      <td key={i} className={`p-4 ${i === 0 ? 'font-bold bg-orange-50 dark:bg-orange-900/20' : 'text-gray-500 dark:text-gray-400'}`}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Planes */}
      <section id="planes" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 scroll-mt-20">
        <SectionTitle kicker="Planes" sub="Todos con 14 días de garantía. Cancelas cuando quieras, tú mismo, desde tu perfil.">
          Elige cómo quieres aprender
        </SectionTitle>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5 lg:items-stretch lg:py-4">
          {PLANS.map(p => <PlanCard key={p.id} plan={p} onChoose={choosePlan} />)}
        </div>
        <p className="text-center text-sm text-gray-500 dark:text-gray-400 mt-8">
          ¿Aún no lo tienes claro?{' '}
          <Link to="/test-de-nivel" target="_blank" rel="noopener" className="font-semibold text-orange-500 hover:underline" onClick={() => track('landing_cta_click', { cta: 'test_nivel', location: 'planes' })}>
            Haz primero el test de nivel, es gratis
          </Link>
        </p>
      </section>

      {/* Reseñas reales */}
      {showReviews && (
        <section className="bg-orange-50 dark:bg-gray-800 py-16 px-4 sm:px-6">
          <div className="max-w-5xl mx-auto">
            <SectionTitle kicker="Lo que dicen nuestros alumnos">Opiniones de quienes ya estudian con Schule</SectionTitle>
            <p className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400 -mt-6 mb-8">
              <span className="flex">{[1, 2, 3, 4, 5].map(n => <Star key={n} size={14} className={n <= Math.round(avg) ? 'fill-orange-400 text-orange-400' : 'text-gray-300'} />)}</span>
              <strong>{avg.toFixed(1)}</strong> · {reviews.length} opiniones
            </p>
            <div className="grid md:grid-cols-3 gap-5">
              {reviews.slice(0, 6).map((t, i) => (
                <div key={i} className="bg-white dark:bg-gray-700 rounded-2xl p-6 shadow-sm">
                  <div className="flex gap-0.5 mb-3">{[1, 2, 3, 4, 5].map(n => <Star key={n} size={15} className={n <= t.rating ? 'fill-orange-400 text-orange-400' : 'text-gray-300'} />)}</div>
                  <p className="text-sm text-gray-600 dark:text-gray-300 italic mb-4">«{t.comment}»</p>
                  <p className="font-bold">{t.name}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Opiniones de alumnos de la academia: son reales y hablan de sus
          clases en Aprender-Aleman.de, no de Schule. */}
      <section className="max-w-5xl mx-auto px-4 sm:px-6 py-16">
        <SectionTitle kicker="Quién está detrás">Schule es un producto de Aprender-Aleman.de</SectionTitle>
        <p className="text-center text-gray-600 dark:text-gray-300 max-w-2xl mx-auto -mt-6 mb-10">
          La academia online de alemán para hispanohablantes, con profesores nativos. Schule es la plataforma con la que practican sus alumnos cada día.
          Esto es lo que dicen de sus clases en la academia:
        </p>
        <div className="grid md:grid-cols-3 gap-5">
          {ACADEMY_REVIEWS.map(t => (
            <div key={t.name} className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6">
              <div className="flex gap-0.5 mb-3">{[1, 2, 3, 4, 5].map(n => <Star key={n} size={15} className={n <= t.rating ? 'fill-orange-400 text-orange-400' : 'text-gray-300'} />)}</div>
              <p className="text-sm text-gray-600 dark:text-gray-300 italic mb-4">«{t.quote}»</p>
              <p className="font-bold text-sm">{t.name}</p>
              <p className="text-xs text-gray-400">Sobre sus clases en Aprender-Aleman.de</p>
            </div>
          ))}
        </div>
        <p className="text-center mt-8">
          <a href="https://aprender-aleman.de" target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-orange-500 hover:underline">
            Conoce la academia en aprender-aleman.de
          </a>
        </p>
      </section>

      {/* Garantía */}
      <section className="max-w-3xl mx-auto px-4 sm:px-6 py-16">
        <div className="rounded-3xl border-2 border-green-500/40 bg-green-50 dark:bg-green-900/20 p-8 text-center">
          <ShieldCheck size={44} className="text-green-500 mx-auto mb-4" />
          <h2 className="text-2xl sm:text-3xl font-extrabold mb-3">Pruébalo 14 días. Si no te convence, te devolvemos el 100 %</h2>
          <p className="text-gray-600 dark:text-gray-300 sm:text-lg">
            Sin formularios y sin tener que dar explicaciones: pides la devolución desde tu perfil con un clic.
            Y si te quedas, cancelas el día que quieras.
          </p>
        </div>
      </section>

      {/* Preguntas frecuentes */}
      <section className="max-w-3xl mx-auto px-4 sm:px-6 pb-16">
        <SectionTitle kicker="Preguntas frecuentes">Antes de empezar</SectionTitle>
        <div className="space-y-3">
          {FAQ.map(item => (
            <details key={item.q} className="group rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-5 py-4">
              <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-semibold">
                {item.q}
                <ChevronRight size={18} className="shrink-0 text-gray-400 transition-transform group-open:rotate-90" />
              </summary>
              <p className="mt-3 text-sm text-gray-600 dark:text-gray-300 leading-relaxed">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA final */}
      <section className="py-16 px-4 sm:px-6 text-center bg-gradient-to-r from-orange-500 to-orange-600">
        <h2 className="text-3xl sm:text-4xl font-extrabold text-white mb-3">Los geht's. Empieza hoy.</h2>
        <p className="text-orange-100 mb-7 text-lg max-w-xl mx-auto">Diez minutos al día, un profe que conoce tus errores y 14 días para decidir si es para ti.</p>
        <Button variant="dark" size="xl" onClick={() => scrollToPlans('final')}>Ver planes</Button>
        <p className="text-orange-100 text-sm mt-4">Garantía de devolución de 14 días · Cancelas cuando quieras</p>
      </section>

      <Footer />

      {/* CTA fijo en móvil */}
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-t border-gray-200 dark:border-gray-700 px-4 py-3">
        <Button variant="primary" className="w-full" onClick={() => scrollToPlans('sticky')}>Ver planes · 14 días de garantía</Button>
      </div>
    </div>
  )
}
