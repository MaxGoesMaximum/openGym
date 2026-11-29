// Setline: the line under a set's numbers, "Last time: 75 kg × 8", for the matching work set of
// the last session (the second work set today against the second work set then). Warm-ups and
// non-rep exercises get no line; a session with fewer work sets falls back to its last one.
import { isWarmupRow, isSideSet } from './workout-model.js'
import { fmtNum } from './format.js'
import { t, tn } from './i18n-core.js'

const valuesOf = row => (isSideSet(row) ? row.sides.L : row) || {}

/** The matching work set of `last` (a lastEntryFor entry) for row `setIdx` of `entry`, or null. */
export function matchingLastSet(entry, setIdx, last) {
  const sets = entry?.sets || []
  const row = sets[setIdx]
  if (!row || isWarmupRow(row)) return null
  const k = sets.slice(0, setIdx).filter(r => !isWarmupRow(r)).length
  const then = (last?.sets || []).filter(r => !isWarmupRow(r) && (r.done || r.r > 0))
  return then[k] || then.at(-1) || null
}

/** "Last time: 75 kg × 8", or '' when there is nothing to compare with. */
export function setlineLastLine(S, entry, setIdx, last, mode) {
  if (mode !== 'reps') return ''
  const then = matchingLastSet(entry, setIdx, last)
  if (!then) return ''
  const { w, r } = valuesOf(then)
  const reps = Number(r) || 0
  if (!reps) return ''
  const what = Number(w) > 0 ? `${fmtNum(w)} ${S?.unit || 'kg'} × ${reps}` : tn('{0} rep', '{0} reps', reps)
  return t('Last time: {0}', what)
}
