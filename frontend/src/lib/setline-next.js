// Setline: one concrete "Next time" for a priority lift on the finish screen, from the same
// progression the next session will use (buildPlannedEntry → nextPrescription), with a short
// reason you can check against what you just did: "77.5 kg × 9 · You got 8 reps today".
//
// The exercise: the first priority exercise of the session (entry.prio, lib/session-fit.js), else
// the session's first rep exercise. Without a routine to progress from, or with no comparable
// history, it says so plainly instead of guessing.
import { buildPlannedEntry } from './session-start.js'
import { isWarmupRow } from './workout-model.js'
import { modeOf } from './history.js'

const workDone = entry => (entry?.sets || []).filter(s => s?.done && !isWarmupRow(s))

/** The exercise the card is about: { id, rid } or null. */
export function nextCardPick(w, prioIds = []) {
  const entries = (w?.entries || []).filter(e => modeOf({ ...(e.target || {}), id: e.id }) === 'reps' && workDone(e).length)
  return entries.find(e => prioIds.includes(e.id)) || entries[0] || null
}

/**
 * `{ id, w, r, kind, today: { w, r }, enough }` for the picked exercise, or null when there is
 * nothing to say. `enough` is false when the progression has no comparable session to go on
 * (a first session, or a routine that does not progress it).
 */
export function nextCard(st, w, prioIds = []) {
  const entry = nextCardPick(w, prioIds)
  if (!entry) return null
  const done = workDone(entry)
  // Today's limiting set: the heaviest weight, and the fewest reps done at it.
  const top = Math.max(...done.map(s => Number(s.w) || 0))
  const atTop = done.filter(s => (Number(s.w) || 0) === top)
  const today = { w: top, r: Math.min(...atTop.map(s => Number(s.r) || 0)) }
  const routine = entry.rid ? (st.routines || []).find(r => r.id === entry.rid) : null
  const cfg = routine && !routine.excludeFromProgression && !entry.noProg ? (routine.ex || []).find(c => c?.id === entry.id) : null
  if (!cfg) return { id: entry.id, today, enough: false }
  let built
  try { built = buildPlannedEntry(st, cfg, routine) } catch { return { id: entry.id, today, enough: false } }
  const plan = built?.plan || {}
  const first = (built?.sets || []).find(s => s && !isWarmupRow(s)) || {}
  const nw = Number(first.w ?? built?.target?.weight) || 0
  const nr = Math.round(Number(first.r ?? built?.target?.reps)) || 0
  if (!nr || plan.kind === 'first' || plan.kind === 'off') return { id: entry.id, today, enough: false }
  return { id: entry.id, w: nw, r: nr, kind: plan.kind, today, enough: true }
}
