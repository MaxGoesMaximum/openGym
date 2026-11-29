// Setline: fit the session you are about to do (or the rest of the one you are in) into the time
// you have. A shorter version of the same session, built from the routine you already have:
//
//   - Exercises marked as a priority (`entry.prio`) are never touched: their warm-ups, their sets
//     and their rest stay as planned.
//   - Everything else gives way in a fixed order, one step at a time, until the estimate fits:
//     extra work sets first (down to two), then whole optional exercises (last first), then the
//     remaining sets down to one, then their warm-ups.
//   - Logged work is never removed: an exercise with a logged set stays, and only its unlogged
//     rows can go.
//   - When nothing more can go and it still does not fit, the result is the shortest version that
//     keeps the priorities, flagged `feasible: false`, so the screen can say so.
//
// Session only. The routine, the history and every logged set stay as they are. What was taken
// out is kept on the session (`fit.removed`), so "Full" puts it back, also after a reload.
//
// Sets dropped for time are not a missed attempt: an exercise that lost planned work sets has its
// `target.sets` lowered to what is left (the original is kept as `target.fitSets`), so the
// progression read of this session (lib/progression.js readSession) judges the sets it was
// actually asked for, not the ones the clock took away.
//
// Pure: takes entries and returns new ones. The caller writes them to S.active.

import { supersetUnits, modeOf } from './history.js'
import { isWarmupRow } from './workout-model.js'
import { restSecFor } from './supersetFlow.js'

// Seconds a set takes when it has no clock of its own: a working set of reps, a warm-up row, and
// walking to the next exercise and setting it up. Conservative, round numbers: the estimate is a
// guide ("~27 min"), not a promise.
export const WORK_SEC = 40
export const WARMUP_SEC = 30
export const SETUP_SEC = 60
// Never cut an exercise below this many work sets in the first pass.
const KEEP_SETS = 2

export const BUDGETS = [25, 40]

const clone = v => JSON.parse(JSON.stringify(v))
const isDone = row => row?.done === true
const workRows = entry => (entry?.sets || []).filter(row => !isWarmupRow(row))
const hasLogged = entry => (entry?.sets || []).some(isDone)

/** Seconds one row takes to do, its rest not included. */
export function rowSec(entry, row) {
  if (isWarmupRow(row)) return WARMUP_SEC
  const mode = modeOf({ ...(entry?.target || {}), id: entry?.id })
  if (mode === 'time') return Number(row?.sec ?? entry?.target?.sec) || 45
  if (mode === 'cardio') return (Number(row?.min ?? entry?.target?.min) || 10) * 60
  return WORK_SEC
}

/**
 * Seconds the unlogged part of `entries` will take: the work, the rest after each set (the
 * exercise's own, else `restSec`; a warm-up its `warmupRestSec` when set), and a setup per
 * exercise still to start. A superset rests once per round. No rest after the very last set.
 */
export function estimateSec(entries, { restSec = 90, warmupRestSec = null } = {}) {
  const list = Array.isArray(entries) ? entries : []
  let total = 0
  let lastRest = 0
  for (const unit of supersetUnits(list)) {
    const open = unit.filter(i => (list[i].sets || []).some(row => !isDone(row)))
    if (!open.length) continue
    const fresh = open.every(i => !hasLogged(list[i]))
    if (fresh) total += SETUP_SEC
    const workRest = restSecFor(list, unit, restSec)
    if (unit.length > 1) {
      const rounds = Math.max(...unit.map(i => (list[i].sets || []).filter(row => !isDone(row)).length))
      for (let k = 0; k < rounds; k++) {
        for (const i of unit) {
          const row = (list[i].sets || []).filter(r => !isDone(r))[k]
          if (row) total += rowSec(list[i], row)
        }
        total += workRest
        lastRest = workRest
      }
      continue
    }
    const entry = list[unit[0]]
    for (const row of entry.sets || []) {
      if (isDone(row)) continue
      const rest = isWarmupRow(row) && warmupRestSec > 0 ? warmupRestSec : workRest
      total += rowSec(entry, row) + rest
      lastRest = rest
    }
  }
  return Math.max(0, total - lastRest)
}

export const estimateMin = (entries, opts) => Math.max(1, Math.round(estimateSec(entries, opts) / 60))

// A stable identity per exercise occurrence (`fk`), so the marker, the rest timer and what a fit
// removed can find their exercise again after a fit, a swap or a move, and so two occurrences of
// one exercise are never confused. Given once and kept on the entry for the rest of the session.
let keySeq = 0
const newKey = id => `${id}~${Date.now().toString(36)}${(keySeq++).toString(36)}`
function ensureKeys(entries) {
  for (const e of entries) if (!e.fk) e.fk = newKey(e.id)
}
/** Give every entry of `entries` its occurrence id, in place. True when one was missing. */
export function ensureOccurrenceIds(entries) {
  let added = false
  for (const e of entries || []) if (e && !e.fk) { e.fk = newKey(e.id); added = true }
  return added
}

/**
 * Where the marker goes after a fit. The same occurrence when it survived; when it was removed,
 * the next occurrence after it (in the order before the fit) that is still there and has a set
 * left, else the first one with a set left, else 0. `before`: the occurrence ids before the fit.
 */
export function curAfterFit(entries, before, curKey) {
  const at = entries.findIndex(e => e.fk === curKey)
  if (at >= 0) return at
  const open = e => (e?.sets || []).some(s => !s.done)
  const from = Math.max(0, before.indexOf(curKey))
  for (const key of before.slice(from + 1)) {
    const k = entries.findIndex(e => e.fk === key)
    if (k >= 0 && open(entries[k])) return k
  }
  return Math.max(0, entries.findIndex(open))
}

function setTargetSets(entry) {
  const target = entry.target
  if (!target || typeof target !== 'object') return
  const n = workRows(entry).length
  if (target.fitSets == null && Number(target.sets) > 0 && n !== Number(target.sets)) target.fitSets = Number(target.sets)
  if (target.fitSets != null) target.sets = Math.max(n, 0)
  if (Array.isArray(target.rowReps)) {
    if (!Array.isArray(target.fitRowReps)) target.fitRowReps = target.rowReps.slice()
    target.rowReps = target.fitRowReps.slice(0, Math.max(n, 1))
  }
}

/** The last unlogged work row of `entry`, by its index, or -1. */
function lastOpenWork(entry) {
  const sets = entry.sets || []
  for (let i = sets.length - 1; i >= 0; i--) if (!isWarmupRow(sets[i]) && !isDone(sets[i])) return i
  return -1
}

/**
 * Fit `entries` into `budgetMin` minutes from now. Returns `{ entries, removed, estSec,
 * feasible, setsRemoved, exercisesRemoved, exercises }`; nothing in the input is changed.
 * `budgetMin` null or 0 means no limit (the full session).
 */
export function fitSession(entries, { budgetMin, restSec = 90, warmupRestSec = null } = {}) {
  const out = clone(Array.isArray(entries) ? entries : [])
  ensureKeys(out)
  const removed = { sets: [], entries: [] }
  const opts = { restSec, warmupRestSec }
  const budget = budgetMin > 0 ? budgetMin * 60 : Infinity
  const fits = () => estimateSec(out, opts) <= budget
  const optional = e => e.prio !== true

  const takeRow = (entry, i) => {
    const [row] = entry.sets.splice(i, 1)
    removed.sets.push({ fk: entry.fk, id: entry.id, row, at: i })
    setTargetSets(entry)
  }

  // A pass over the optional exercises from the last one up, taking one row from each that
  // `can` allows, repeated until it fits or nothing more can go.
  const trimPass = can => {
    let moved = true
    while (!fits() && moved) {
      moved = false
      for (let k = out.length - 1; k >= 0 && !fits(); k--) {
        const entry = out[k]
        if (!optional(entry)) continue
        const at = can(entry)
        if (at >= 0) { takeRow(entry, at); moved = true }
      }
    }
  }

  // 1. Extra work sets, down to two per exercise.
  trimPass(entry => (workRows(entry).length > KEEP_SETS ? lastOpenWork(entry) : -1))
  // 2. Whole optional exercises with nothing logged, the last first.
  for (let k = out.length - 1; k >= 0 && !fits(); k--) {
    const entry = out[k]
    if (!optional(entry) || hasLogged(entry)) continue
    removed.entries.push({ entry: out[k], at: k })
    out.splice(k, 1)
  }
  // 3. The remaining optional sets, down to one (or to what is already logged).
  trimPass(entry => {
    const logged = workRows(entry).filter(isDone).length
    return workRows(entry).length > Math.max(1, logged) ? lastOpenWork(entry) : -1
  })
  // 4. Their warm-ups that are still to do.
  trimPass(entry => {
    const sets = entry.sets || []
    for (let i = sets.length - 1; i >= 0; i--) if (isWarmupRow(sets[i]) && !isDone(sets[i])) return i
    return -1
  })
  // 5. Last: the unlogged sets of an optional exercise already started.
  trimPass(entry => (hasLogged(entry) ? lastOpenWork(entry) : -1))

  // Superset tags that now have no partner next to them read as a superset of one; leave them,
  // supersetUnits already treats a lone tag as a single exercise.
  const estSec = estimateSec(out, opts)
  const workIn = list => list.reduce((n, e) => n + workRows(e).length, 0)
  const setsRemoved = removed.sets.filter(x => !isWarmupRow(x.row)).length
    + workIn(removed.entries.map(x => x.entry))
  return {
    entries: out,
    removed,
    estSec,
    feasible: estSec <= budget,
    setsRemoved,
    exercisesRemoved: removed.entries.length,
    exercises: out.filter(e => (e.sets || []).length).length,
  }
}

/**
 * Put back what a fit removed: whole exercises where they were, rows to their exercise (found by
 * key; an exercise that is gone since gets nothing back). Returns new entries.
 */
export function restoreSession(entries, removed) {
  const out = clone(Array.isArray(entries) ? entries : [])
  if (!removed) return out
  // Whole exercises first, back where they were (the last one taken out had the lowest index),
  // then the rows, some of which may belong to an exercise that was trimmed before it went.
  for (const { entry, at } of [...(removed.entries || [])].reverse()) out.splice(Math.min(at, out.length), 0, clone(entry))
  const byKey = new Map(out.map(e => [e.fk, e]))
  for (const { fk, row, at } of [...(removed.sets || [])].reverse()) {
    const entry = byKey.get(fk)
    if (!entry) continue
    entry.sets.splice(Math.min(at, entry.sets.length), 0, row)
  }
  for (const entry of out) {
    const target = entry.target
    if (!target) continue
    if (target.fitSets != null) { target.sets = target.fitSets; delete target.fitSets }
    if (Array.isArray(target.fitRowReps)) { target.rowReps = target.fitRowReps; delete target.fitRowReps }
  }
  return out
}

/**
 * Apply a budget to a running or about-to-run session in place: any earlier fit is undone first,
 * so 25 → 40 → Full always starts from the whole session. `budgetMin` null is Full.
 */
export function applyFit(active, budgetMin, opts) {
  if (!active || !Array.isArray(active.entries)) return null
  let entries = active.fit ? restoreSession(active.entries, active.fit.removed) : active.entries
  if (!(budgetMin > 0)) {
    active.entries = entries
    delete active.fit
    return { estSec: estimateSec(entries, opts), feasible: true, setsRemoved: 0, exercisesRemoved: 0, exercises: entries.length }
  }
  const result = fitSession(entries, { ...opts, budgetMin })
  active.entries = result.entries
  active.fit = { budget: budgetMin, removed: result.removed, at: Date.now() }
  return result
}

/** The one-line preview: "~27 min · 4 exercises · 3 sets fewer". Words come from `t`/`tn`. */
export function fitSummary(result, { t, tn }) {
  const parts = [`~${Math.max(1, Math.round(result.estSec / 60))} min`, tn('{0} exercise', '{0} exercises', result.exercises)]
  if (result.setsRemoved > 0) parts.push(t('{0} fewer', tn('{0} set', '{0} sets', result.setsRemoved)))
  return parts.join(' · ')
}
