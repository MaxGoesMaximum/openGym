// Setline: a suggestion for the next set, shown during the rest with Use or Keep (FocusView). Only
// with clear evidence from the set just done, so it stays quiet most of the time:
//   - two or more reps over the top of the range, and RIR 3 or more when it was rated → one step up;
//   - two or more reps under the bottom of the range → one step down.
// The step is the exercise's own (the caller passes `step`, e.g. the next owned dumbbell). Pure and
// offline: it reads only the running session.
import { isWarmupRow } from './workout-model.js'

const rirOf = s => (s?.rir != null ? +s.rir : s?.rpe != null ? 10 - +s.rpe : null)

/**
 * `{ idx, w, from, reason: [template, ...args] }` for row `nextIdx` of `entry` after row `doneIdx`,
 * or null. `step(w, dir)` returns the weight one step up (dir 1) or down (dir -1).
 */
export function nextSetSuggestion(entry, doneIdx, step) {
  const sets = entry?.sets || []
  const prev = sets[doneIdx]
  if (!prev || !prev.done || isWarmupRow(prev) || prev.sides) return null
  const nextIdx = sets.findIndex((s, i) => i > doneIdx && !s.done && !isWarmupRow(s))
  if (nextIdx < 0) return null
  const next = sets[nextIdx]
  const tg = entry.target || {}
  const top = Number(tg.reps) || 0
  const low = Number(tg.repsMin) || top
  const r = Number(prev.r) || 0, w = Number(prev.w) || 0
  if (!top || !(w > 0)) return null
  const rir = rirOf(prev)
  if (r >= top + 2 && (rir == null || rir >= 3) && (Number(next.w) || 0) <= w) {
    const up = step(w, 1)
    if (up > w) return { idx: nextIdx, w: up, from: Number(next.w) || 0, reason: rir == null ? ['You did {0} reps at {1}, two or more over {2}.', r, w, top] : ['You did {0} reps at {1} with RIR {2}.', r, w, rir] }
  }
  if (r <= low - 2 && (Number(next.w) || 0) >= w) {
    const down = step(w, -1)
    if (down < w && down > 0) return { idx: nextIdx, w: down, from: Number(next.w) || 0, reason: ['You got {0} of {1} reps at {2}.', r, low, w] }
  }
  return null
}
