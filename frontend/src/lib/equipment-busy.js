// Setline: "Equipment busy" on an exercise during a workout. Two ways out, both for this session
// only:
//   - Later: the exercise (its whole superset, when it is in one) moves to the end of the session,
//     so the rest of the plan comes first. Logged sets move with it and stay logged.
//   - Swap: the planned backup first (lib/routine-backups.js), else a substitute that trains the
//     same muscle with equipment this gym has (lib/session-builder.js swapPick, through the picker).
//     The swap itself goes through the existing safe swap (sheets.jsx swapActiveWorkoutExercise),
//     which keeps logged sets and asks about a logged superset member.

import { supersetUnits } from './history.js'

/**
 * Move the unit holding `index` behind every other unit. Returns `{ indices }`, the new order as
 * old indexes (the same shape as lib/active-workout-order.js), or null when nothing moves.
 * `active.cur` goes to whatever now sits where the moved unit was, the next thing to do.
 */
export function moveUnitToEnd(active, index) {
  if (!active || !Array.isArray(active.entries)) return null
  const units = supersetUnits(active.entries)
  const at = units.findIndex(unit => unit.includes(index))
  if (at < 0 || at === units.length - 1) return null
  const moved = units[at]
  const rest = units.filter((_, k) => k !== at)
  const indices = [...rest.flat(), ...moved]
  const entries = indices.map(i => active.entries[i])
  active.entries.splice(0, active.entries.length, ...entries)
  // The unit that took the moved one's place, else the first one still open.
  const nextIdx = rest[at]?.[0]
  active.cur = nextIdx != null ? indices.indexOf(nextIdx) : 0
  return { indices }
}

/** Whether "Later" can move anything: the exercise is not already in the last unit. */
export function canDoLater(active, index) {
  if (!active || !Array.isArray(active.entries)) return false
  const units = supersetUnits(active.entries)
  const at = units.findIndex(unit => unit.includes(index))
  return at >= 0 && at < units.length - 1
}
