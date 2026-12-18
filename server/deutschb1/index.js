// Deutsch B2 — capa de acceso al curso. Misma arquitectura que deutschc1:
// el contenido vive en el servidor y solo sale por la API autenticada.

import { B1_BLOCKS, B1_LESSON_COUNT, B1_GESCHICHTEN, B1_ORDER, blockOf, extraOf, titelOf } from './blocks.js'
import { CONTENT } from './content/index.js'
import { hasHeft } from './heft/index.js'

export { B1_LESSON_COUNT }

export function getCourseIndex() {
  return {
    blocks: [...B1_BLOCKS, { n: 'G', name: 'Geschichten', range: [91, 90 + B1_GESCHICHTEN.length] }],
    lessons: B1_ORDER.map(id => {
      const b = blockOf(id)
      return {
        id,
        titel: titelOf(id),
        ...(extraOf(id) ? { nr: extraOf(id).nr } : {}),
        block: b ? b.n : null,
        blockName: b ? b.name : null,
        ready: Boolean(CONTENT[id]),
        heft: hasHeft(id),
      }
    }).concat(B1_GESCHICHTEN.map(g => ({
      id: g.id,
      titel: g.titel,
      block: 'G',
      blockName: 'Geschichten',
      ready: Boolean(CONTENT[g.id]),
    }))),
  }
}

export function getLesson(id) {
  const gi = B1_GESCHICHTEN.findIndex(g => g.id === id)
  const pos = B1_ORDER.indexOf(id)
  if (!Number.isInteger(id) || (gi === -1 && pos === -1)) return null
  const ref = n => (n == null ? null : { id: n, titel: titelOf(n), ...(extraOf(n) ? { nr: extraOf(n).nr } : {}) })

  const b = gi === -1 ? blockOf(id) : null
  const base = gi !== -1
    ? {
        id,
        titel: B1_GESCHICHTEN[gi].titel,
        block: 'G',
        blockName: 'Geschichten',
        blockStart: gi === 0,
        prev: gi > 0 ? { id: B1_GESCHICHTEN[gi - 1].id, titel: B1_GESCHICHTEN[gi - 1].titel } : null,
        next: gi < B1_GESCHICHTEN.length - 1 ? { id: B1_GESCHICHTEN[gi + 1].id, titel: B1_GESCHICHTEN[gi + 1].titel } : null,
      }
    : {
        id,
        titel: titelOf(id),
        ...(extraOf(id) ? { nr: extraOf(id).nr } : {}),
        block: b ? b.n : null,
        blockName: b ? b.name : null,
        blockStart: b ? id === b.range[0] : false,
        prev: ref(B1_ORDER[pos - 1]),
        next: ref(B1_ORDER[pos + 1]),
      }

  const full = CONTENT[id]
  if (!full) return { ...base, ready: false }

  return { ...base, heft: hasHeft(id), ready: true, spec: full.spec, h1: full.h1, lead: full.lead, content: full.content }
}
