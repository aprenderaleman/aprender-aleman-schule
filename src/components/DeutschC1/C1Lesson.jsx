import React from 'react'
import { Link } from 'react-router-dom'
import C1LessonBody from './C1LessonBody'
import { renderInline } from './inline'
import { lessonArt, useDisenoV2 } from './lessonArt'
import WordTapper from '../Vocab/WordTapper'
import { useVocab, cleanWord, splitWort, levelFromKurs } from '../../utils/vocab'

const pad = n => String(n).padStart(2, '0')

/**
 * Sello de examen: las coordenadas en monoespaciada sobre el título.
 * Es el elemento de identidad del curso — el primer campo (el módulo) va
 * en dorado, los separadores en línea fina.
 */
function ExamStamp({ spec }) {
  if (!spec?.length) return null
  return (
    <div className="c1-spec">
      {spec.map((s, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="c1-sep" aria-hidden="true">/</span>}
          <span className={i === 0 ? 'c1-mod' : undefined}>{s}</span>
        </React.Fragment>
      ))}
    </div>
  )
}

function Pager({ prev, next, base }) {
  return (
    <nav className="c1-pager" aria-label="Lektionen">
      {prev ? (
        <Link to={`${base}/${prev.id}`} className="c1-prev">
          <span className="c1-dir">‹ Vorherige Lektion</span>
          <span className="c1-lt">{prev.nr || pad(prev.id)} · {prev.titel}</span>
        </Link>
      ) : (
        <span className="c1-disabled c1-prev" aria-hidden="true">
          <span className="c1-dir">‹ Vorherige</span>
          <span className="c1-lt">—</span>
        </span>
      )}
      {next ? (
        <Link to={`${base}/${next.id}`} className="c1-next">
          <span className="c1-dir">Nächste Lektion ›</span>
          <span className="c1-lt">{next.nr || pad(next.id)} · {next.titel}</span>
        </Link>
      ) : (
        <span className="c1-disabled c1-next" aria-hidden="true">
          <span className="c1-dir">Nächste ›</span>
          <span className="c1-lt">—</span>
        </span>
      )}
    </nav>
  )
}

export default function C1Lesson({ lesson, kurs, heftState }) {
  const v2 = useDisenoV2()
  const art = v2 ? lessonArt(kurs, lesson.id) : null
  const heftDone = !!heftState?.completedAt
  const heftUrl = `${kurs.base}/${lesson.id}/heft`
  const vocab = useVocab()
  const vocabRef = { level: levelFromKurs(kurs.name), ref: `${kurs.base.replace('/', '')}:${lesson.id}` }
  // Las palabras de las tablas de la lección ya traen traducción revisada:
  // al tocarlas en el texto no hace falta consultar al traductor.
  const known = {}
  for (const b of lesson.content || []) {
    if (b.type !== 'wortschatz') continue
    for (const w of b.items || []) {
      const { de, note } = splitWort(w.wort)
      const entry = { de, es: cleanWord(w.es), note }
      known[de.toLowerCase()] = entry
      known[de.replace(/^(der|die|das|sich)\s+/i, '').toLowerCase()] = entry
    }
  }
  return (
    <div className={'c1-wrap' + (v2 ? ' c1-v2' : '')} data-block={v2 ? lesson.block : undefined}>
      {lesson.ready ? (
        <>
          {art?.hero && <img className={`c1-hero c1-art--${art.size || 'l'}`} src={art.hero} alt="" />}
          {lesson.blockStart && lesson.block !== 'G' && !art?.hero && (
            <img
              className="c1-block-art"
              src={`${kurs.artBase}/block-${lesson.block}.svg`}
              alt=""
              loading="lazy"
            />
          )}
          <ExamStamp spec={lesson.spec} />
          <h2 className="c1-title">{lesson.h1 || lesson.titel}</h2>
          {lesson.lead && <p className="c1-lead">{renderInline(lesson.lead)}</p>}
          {lesson.heft && (
            <Link to={heftUrl} className={'c1-heft-toplink' + (heftDone ? ' is-done' : '')}>
              {heftDone ? '✓' : '📝'} Übungsheft{heftDone ? ' erledigt' : ' zu dieser Lektion'} →
            </Link>
          )}
          <hr className="c1-rule" />
          {vocab.available && (
            <p className="vocab-hint">💡 Toca cualquier palabra en alemán para ver su traducción y guardarla en tu vocabulario.</p>
          )}
          <WordTapper source="kurs" sourceRef={vocabRef.ref} level={vocabRef.level} known={known}>
            <C1LessonBody content={lesson.content || []} next={lesson.next} base={kurs.base} v2={v2} art={art} vocabRef={vocabRef} />
          </WordTapper>
        </>
      ) : (
        <div className="c1-placeholder">
          <div className="c1-pk">Bloque {lesson.block} · {lesson.blockName}</div>
          <h2>{lesson.nr || pad(lesson.id)} — {lesson.titel}</h2>
          <p>
            Diese Lektion wird nach demselben Aufbau erstellt: Lernziele, Kernteil,
            Anwendung mit Lösung und Prüfungsbezug — durchgehend auf Deutsch.
          </p>
          <span className="c1-badge">Inhalt in Vorbereitung</span>
        </div>
      )}

      {lesson.heft && (
        <Link to={heftUrl} className={'c1-heft-card' + (heftDone ? ' is-done' : '')}>
          <span className="c1-hc-ico" aria-hidden="true">{heftDone ? '✓' : '📝'}</span>
          <span className="c1-hc-body">
            <span className="c1-hc-k">Übungsheft</span>
            <span className="c1-hc-t">
              {heftDone
                ? `Erledigt am ${new Date(heftState.completedAt).toLocaleDateString('de-DE')}${heftState.autoPct != null ? ` · ${heftState.autoPct} %` : ''}`
                : heftState?.partsDone > 0
                  ? `Weitermachen: ${heftState.partsDone} von ${heftState.partsTotal} Teilen erledigt`
                  : 'Jetzt üben: Aufgaben zu dieser Lektion'}
            </span>
            <span className="c1-hc-s">Grammatik · Lesen · Hören · Schreiben · Sprechen — mit Korrektur{/A[12]/.test(kurs.name) ? ' (practica lo aprendido)' : ''}</span>
          </span>
          <span className="c1-hc-go" aria-hidden="true">→</span>
        </Link>
      )}
      <Pager prev={lesson.prev} next={lesson.next} base={kurs.base} />
    </div>
  )
}
