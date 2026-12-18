import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, Navigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import C1Sidebar from './C1Sidebar'
import C1Lesson from './C1Lesson'
import HeftBody from './HeftBody'
import { lessonArt, useDisenoV2 } from './lessonArt'
import './deutschc1-v2.css'
import { Link } from 'react-router-dom'
import './deutschc1.css'

const API_URL = import.meta.env.VITE_API_URL || ''
const pad = n => String(n).padStart(2, '0')

/**
 * Página genérica de curso por niveles (C1, B2, …).
 *
 * Recibe toda la identidad por `kurs`:
 *   { name, sub, base, api, total, defaultLesson, artBase }
 * Los wrappers src/pages/DeutschC1.jsx y DeutschB2.jsx solo definen su config.
 * El contenido llega siempre por la API autenticada — nada en el bundle.
 */

function State({ kicker, titel, children }) {
  return (
    <div className="c1-wrap">
      <div className="c1-state">
        <div className="c1-pk">{kicker}</div>
        <h2>{titel}</h2>
        <p>{children}</p>
      </div>
    </div>
  )
}

export default function KursSeite({ kurs, heftMode = false }) {
  const { id } = useParams()
  const { getToken } = useAuth()
  const v2 = useDisenoV2()

  const lessonId = Number(id)
  // Ids 91-95 = Geschichten (lectura graduada), si el curso las declara.
  const validId = Number.isInteger(lessonId) && (
    (lessonId >= 1 && lessonId <= kurs.total) ||
    (kurs.geschichten > 0 && lessonId >= 91 && lessonId <= 90 + kurs.geschichten)
  )

  const [index, setIndex] = useState(null)
  const [lesson, setLesson] = useState(null)
  const [error, setError] = useState(null)
  const [navOpen, setNavOpen] = useState(false)

  // Tema propio del curso: claro por defecto; la preferencia se recuerda
  // por navegador (solo el tema — el progreso sigue sin persistirse).
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('kurs-theme') === 'dark' ? 'dark' : 'light' }
    catch { return 'light' }
  })
  const toggleTheme = () => setTheme(t => {
    const next = t === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('kurs-theme', next) } catch { /* modo privado */ }
    return next
  })

  // Ocultar el menú en escritorio para ganar espacio al presentar la clase.
  // Se recuerda por navegador, igual que el tema.
  const [navHidden, setNavHidden] = useState(() => {
    try { return localStorage.getItem('kurs-nav-hidden') === '1' }
    catch { return false }
  })
  const setHidden = hidden => {
    setNavHidden(hidden)
    try { localStorage.setItem('kurs-nav-hidden', hidden ? '1' : '0') } catch { /* modo privado */ }
  }

  // Cuadernos hechos por este alumno: check verde del menú y de la tarjeta.
  const [heftState, setHeftState] = useState({})

  const mainRef = useRef(null)
  const sidebarRef = useRef(null)
  useFocusTrap(sidebarRef, navOpen)

  const fetchJson = useCallback(async (path) => {
    const res = await fetch(`${API_URL}${path}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    })
    if (!res.ok) {
      const err = new Error('request_failed')
      err.status = res.status
      throw err
    }
    return res.json()
  }, [getToken])

  // Índice del curso — una sola vez.
  useEffect(() => {
    let cancelled = false
    fetchJson(`${kurs.api}/index`)
      .then(data => { if (!cancelled) setIndex(data) })
      .catch(err => { if (!cancelled) setError(err.status || 'network') })
    return () => { cancelled = true }
  }, [fetchJson, kurs.api])

  useEffect(() => {
    let cancelled = false
    fetchJson(`${kurs.api}/heft-progress`)
      .then(data => { if (!cancelled) setHeftState(data.lessons || {}) })
      .catch(() => {})   // sin estado, el curso se ve igual
    return () => { cancelled = true }
  }, [fetchJson, kurs.api])

  // Lección actual — o su Übungsheft cuando la ruta es /:id/heft.
  useEffect(() => {
    if (!validId) return
    let cancelled = false
    setLesson(null)
    setError(null)   // un fallo puntual no debe dejar el curso bloqueado
    const path = heftMode ? `${kurs.api}/heft/${lessonId}` : `${kurs.api}/lessons/${lessonId}`
    fetchJson(path)
      .then(data => { if (!cancelled) setLesson(data) })
      .catch(err => { if (!cancelled) setError(err.status || 'network') })
    return () => { cancelled = true }
  }, [fetchJson, kurs.api, lessonId, validId, heftMode])

  // Al cambiar de lección: cerrar el drawer, subir y mover el foco al contenido.
  useEffect(() => {
    if (!lesson) return
    setNavOpen(false)
    window.scrollTo(0, 0)
    mainRef.current?.focus({ preventScroll: true })
  }, [lesson])

  // Escape cierra el drawer.
  useEffect(() => {
    if (!navOpen) return
    const onKey = e => { if (e.key === 'Escape') setNavOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [navOpen])

  // Título del documento — ayuda al compartir y al historial.
  useEffect(() => {
    if (!lesson) return
    document.title = heftMode
      ? `📝 ${lesson.titel} — ${kurs.name} · Aprender-Aleman.de`
      : `${lesson.nr || pad(lesson.id)} · ${lesson.titel} — ${kurs.name} · Aprender-Aleman.de`
    return () => { document.title = 'Schule - Dein Online-Klassenraum' }
  }, [lesson, kurs.name, heftMode])

  if (!validId) return <Navigate to={`${kurs.base}/${kurs.defaultLesson}`} replace />

  const closeNav = () => setNavOpen(false)

  let body
  if (error === 401) {
    body = (
      <State kicker="Sitzung abgelaufen" titel="Bitte erneut anmelden">
        Deine Sitzung ist abgelaufen. Lade die Seite neu, um dich wieder anzumelden.
      </State>
    )
  } else if (error === 403) {
    body = (
      <State kicker="Kein Zugriff" titel="Dieser Kurs ist reserviert">
        Dieser Kurs steht nur aktiven Teilnehmerinnen und Teilnehmern der Akademie
        sowie den Lehrkräften offen.
      </State>
    )
  } else if (error) {
    body = (
      <State kicker="Fehler" titel="Der Kurs konnte nicht geladen werden">
        Bitte prüfe deine Verbindung und lade die Seite neu.
      </State>
    )
  } else if (!lesson || (heftMode ? !Array.isArray(lesson.teile) : Array.isArray(lesson.teile))) {
    // La instancia sobrevive al cambio de ruta lección↔heft: el primer render
    // tras navegar llega con los datos del modo anterior — mostrar carga.
    body = <State kicker={kurs.name} titel="Lektion wird geladen…">Einen Moment bitte.</State>
  } else if (heftMode) {
    const art = v2 ? lessonArt(kurs, lessonId) : null
    const heftBlock = index?.lessons?.find(l => l.id === lessonId)?.block
    body = (
      <div className={'c1-wrap' + (v2 ? ' c1-v2' : '')} data-block={v2 ? heftBlock : undefined}>
        {art?.hero && <img className="c1-hero c1-art--s" src={art.hero} alt="" />}
        <div className="c1-spec"><span className="c1-mod">Übungsheft</span><span className="c1-sep">·</span><span>Lektion {index?.lessons?.find(l => l.id === lessonId)?.nr || pad(lessonId)}</span></div>
        <h1 className="c1-title">{lesson.titel}</h1>
        <p className="c1-lead">Übe hier, was du in der Lektion gelernt hast.{/A[12]/.test(kurs.name) && <> <span className="c1-gl">(Practica aquí lo que aprendiste en la lección.)</span></>}</p>
        <Link to={`${kurs.base}/${lessonId}`} className="c1-back" style={{ marginTop: 0 }}>‹ Zur Lektion</Link>
        <hr className="c1-rule" />
        <HeftBody
          heft={lesson}
          level={kurs.name.replace('Deutsch ', '')}
          api={kurs.api}
          lessonId={lessonId}
          onProgress={(id, p) => setHeftState(s => ({ ...s, [id]: p }))}
        />
      </div>
    )
  } else {
    body = <C1Lesson lesson={lesson} kurs={kurs} heftState={heftState[lessonId]} />
  }

  return (
    <div className="c1" data-c1-theme={theme}>
      <div className={'c1-app' + (navOpen ? ' is-nav-open' : '') + (navHidden ? ' is-nav-hidden' : '')}>
        {navHidden && (
          <button
            type="button"
            className="c1-expand-btn"
            onClick={() => setHidden(false)}
            aria-label="Menü einblenden"
            title="Menü einblenden"
          >
            ☰
          </button>
        )}
        {index && (
          <C1Sidebar
            kurs={kurs}
            blocks={index.blocks}
            lessons={index.lessons}
            activeId={lessonId}
            onNavigate={closeNav}
            panelRef={sidebarRef}
            theme={theme}
            onToggleTheme={toggleTheme}
            onCollapse={() => setHidden(true)}
            heftState={heftState}
          />
        )}

        <div className="c1-scrim" onClick={closeNav} aria-hidden="true" />

        <div className="c1-main">
          <div className="c1-topbar">
            <button
              type="button"
              className="c1-menu-btn"
              aria-expanded={navOpen}
              aria-controls="c1-sidebar"
              onClick={() => setNavOpen(o => !o)}
            >
              ☰ Lektionen
            </button>
            <span className="c1-t-title">
              {lesson ? `${index?.lessons?.find(l => l.id === lessonId)?.nr || pad(lessonId)} · ${lesson.titel}` : kurs.name}
            </span>
          </div>

          <main id="main" ref={mainRef} tabIndex={-1}>
            {body}
          </main>
        </div>
      </div>
    </div>
  )
}
