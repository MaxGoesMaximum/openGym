// Setline's Upper Body mode (SETLINE.md): training to look bigger, through upper-body hypertrophy,
// on a Push → Pull rotation, with two priority muscle groups, an optional strength lift and
// exercises pinned per routine. Stored on the profile as `S.setline`, a plain setting that syncs
// like any other (newest copy wins, lib/sync-merge.js). A profile saved before this has none and
// reads as "not set up": everything else in openGym works exactly as it did.
//
//   S.setline = {
//     mode: 'upper' | null,            // null: openGym as usual
//     priorities: ['shoulders', 'lats'], // two of PRIORITY_GROUPS
//     strength: '0025' | null,        // the lift whose strength is tracked on its own
//     push: <routine id>, pull: <routine id>,
//     pins: { [routineId]: [exerciseId, ...] },  // kept whole when a session is shortened
//     customMin: 30,                   // the last custom session length
//     reviewDay: 0,                    // weekday of the weekly review (0 Sunday), the profile's timezone
//   }
//
// Pure: no store, no DOM. The server planner (api/planner) reads the same functions.
import { weeklyMuscleSets } from './muscle-targets.js'
import { isWarmupRow } from './workout-model.js'
import { uid } from './format.js'

// The groups you can prioritise, as the muscle-target slugs they add up (lib/muscle-targets.js).
// Shoulders are the side and rear heads: pressing already trains the front.
export const PRIORITY_GROUPS = {
  shoulders: { label: 'Shoulders', slugs: ['side-delts', 'rear-delts'] },
  lats: { label: 'Lats', slugs: ['lats'] },
  chest: { label: 'Chest', slugs: ['chest'] },
  arms: { label: 'Arms', slugs: ['biceps', 'triceps'] },
  'upper-back': { label: 'Upper back', slugs: ['upper-back'] },
}
export const PRIORITY_KEYS = Object.keys(PRIORITY_GROUPS)
export const BENCH = '0025'
export const DEFAULT_PRIORITIES = ['shoulders', 'lats']
export const CUSTOM_MIN = [10, 120]

/** The profile's Setline settings with defaults filled in. Never throws on an old or odd profile. */
export function setlineOf(S) {
  const raw = S?.setline && typeof S.setline === 'object' ? S.setline : {}
  const prios = Array.isArray(raw.priorities) ? raw.priorities.filter(k => PRIORITY_GROUPS[k]) : []
  const pins = raw.pins && typeof raw.pins === 'object' ? raw.pins : {}
  const custom = Math.round(Number(raw.customMin))
  return {
    mode: raw.mode === 'upper' ? 'upper' : null,
    priorities: [...new Set(prios)].slice(0, 2),
    strength: typeof raw.strength === 'string' && raw.strength ? raw.strength : null,
    push: typeof raw.push === 'string' ? raw.push : null,
    pull: typeof raw.pull === 'string' ? raw.pull : null,
    pins: Object.fromEntries(Object.entries(pins).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.filter(x => typeof x === 'string')])),
    customMin: custom >= CUSTOM_MIN[0] && custom <= CUSTOM_MIN[1] ? custom : null,
    reviewDay: Number.isInteger(raw.reviewDay) && raw.reviewDay >= 0 && raw.reviewDay <= 6 ? raw.reviewDay : 0,
    // Ask the Coach (ChatGPT or another provider) for advice after every finished workout.
    debrief: raw.debrief !== false,
  }
}

export const isUpper = S => setlineOf(S).mode === 'upper'

/** The exercises pinned in the routines `rids` (a session can combine several). */
export function pinsFor(S, rids) {
  const pins = setlineOf(S).pins
  return [...new Set([].concat(rids || []).flatMap(rid => pins[rid] || []))]
}

/** Clamp a custom length in minutes to what the sheet offers, or null. */
export function clampMinutes(v) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return null
  return Math.min(CUSTOM_MIN[1], Math.max(CUSTOM_MIN[0], n))
}

// Two templates for a profile with no Push and Pull yet: the big lifts first, then the priority
// muscles' isolation work. Double progression across a rep range for everything but the bench,
// which progresses linearly from heavier sets. Ordinary routines: edit them like any other.
const PUSH = [
  { id: BENCH, sets: 4, reps: 6, weight: 0, restSec: 180 },
  { id: '0314', sets: 3, reps: 12, repsMin: 8, prog: 'double', weight: 0, restSec: 120 },
  { id: '0405', sets: 3, reps: 12, repsMin: 8, prog: 'double', weight: 0, restSec: 120 },
  { id: '0334', sets: 4, reps: 20, repsMin: 12, prog: 'double', weight: 0, restSec: 60 },
  { id: '0241', sets: 3, reps: 15, repsMin: 10, prog: 'double', weight: 0, restSec: 60 },
  { id: '1724', sets: 2, reps: 15, repsMin: 10, prog: 'double', weight: 0, restSec: 60 },
]
const PULL = [
  { id: '0198', sets: 4, reps: 12, repsMin: 8, prog: 'double', weight: 0, restSec: 120 },
  { id: '0180', sets: 3, reps: 12, repsMin: 8, prog: 'double', weight: 0, restSec: 120 },
  { id: '0238', sets: 2, reps: 15, repsMin: 12, prog: 'double', weight: 0, restSec: 60 },
  { id: '0203', sets: 3, reps: 15, repsMin: 12, prog: 'double', weight: 0, restSec: 60 },
  { id: '0294', sets: 3, reps: 12, repsMin: 8, prog: 'double', weight: 0, restSec: 60 },
  { id: '0313', sets: 2, reps: 12, repsMin: 10, prog: 'double', weight: 0, restSec: 60 },
]
export function upperTemplates(known = () => true) {
  const keep = list => list.filter(e => known(e.id)).map(e => ({ ...e }))
  return [
    { id: uid(), name: 'Push', emoji: 'dumbbell', ex: keep(PUSH) },
    { id: uid(), name: 'Pull', emoji: 'dumbbell', ex: keep(PULL) },
  ]
}

/**
 * This week's working sets for the two priority groups, from the same muscle weights every map
 * uses: [{ key, label, sets, lo, hi, status }]. A group's range is the sum of its muscles'.
 */
export function priorityWeek(S, today) {
  const rows = weeklyMuscleSets(S, today)
  const bySlug = Object.fromEntries(rows.map(r => [r.slug, r]))
  return setlineOf(S).priorities.map(key => {
    const g = PRIORITY_GROUPS[key]
    const parts = g.slugs.map(s => bySlug[s]).filter(Boolean)
    const sets = Math.round(parts.reduce((n, r) => n + r.sets, 0) * 10) / 10
    const lo = parts.reduce((n, r) => n + r.lo, 0), hi = parts.reduce((n, r) => n + r.hi, 0)
    return { key, label: g.label, sets, lo, hi, status: sets < lo ? 'below' : sets > hi ? 'above' : 'in' }
  })
}

/**
 * What a shortened session left out, for the saved workout (`w.fit`), so the history can tell a
 * set skipped for time from a set that was planned and missed: { budget, skipped: [{ id, sets,
 * whole }] } with `sets` the work sets, or null when the session was not shortened.
 */
export function fitRecord(active) {
  const fit = active?.fit
  if (!fit || !(fit.budget > 0)) return null
  const by = new Map()
  const add = (id, n, whole) => {
    if (!id || !(n > 0)) return
    const cur = by.get(id) || { id, sets: 0, whole: false }
    cur.sets += n
    cur.whole = cur.whole || whole
    by.set(id, cur)
  }
  for (const { entry } of fit.removed?.entries || []) add(entry?.id, (entry?.sets || []).filter(s => !isWarmupRow(s)).length, true)
  for (const x of fit.removed?.sets || []) {
    if (isWarmupRow(x.row)) continue
    add(x.id || (active.entries || []).find(e => e.fk === x.fk)?.id, 1, false)
  }
  return { budget: fit.budget, skipped: [...by.values()] }
}
