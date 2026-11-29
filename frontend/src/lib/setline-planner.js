// Setline's planner (SETLINE.md): turns the training history into specific, explainable
// recommendations for the next workout and for the week. Deterministic and pure: the same profile
// always gives the same numbers, with no AI and no network. The server runs it after a workout is
// saved, corrected or deleted and once a week in the profile's timezone (api/planner); the app runs
// the very same code for a guest or offline.
//
// It decides nothing on its own: every recommendation is a proposal with what it would change,
// why (citing the sessions and sets behind it), and a fingerprint of the data it was computed from,
// so an approval of an outdated proposal is refused (applySetlineProposal).
//
// What it reuses:
//   - the next session's numbers: session-start.js buildPlannedEntry, i.e. openGym's own
//     progression rules, history per routine, gym inventory (plates, dumbbells, stacks) and units;
//   - RIR (or RPE) where it was logged, to hold an increase after sets at failure or to take one
//     after easy sets the progression would have held (never with fewer than two rated sets);
//   - the selected gym's equipment (equipment.js exAvailable);
//   - weekly sets per muscle (muscle-targets.js) for the two priority groups;
//   - sessionTargets (session-targets.js) as the way an approved next session reaches Start.
import { buildPlannedEntry } from './session-start.js'
import { isWarmupRow } from './workout-model.js'
import { modeOf, isPerSide } from './history.js'
import { EXIDX } from './exercises.js'
import { exAvailable, activeProfile } from './equipment.js'
import { musclesOf } from './muscles.js'
import { weightIncrement, addStep } from './progression.js'
import { weeklyMuscleSets } from './muscle-targets.js'
import { setlineOf, PRIORITY_GROUPS } from './setline-mode.js'
import { t } from './i18n-core.js'
import { fmtNum, exerciseNameText, weekKey, weekStartOf } from './format.js'

export const PLANNER_VERSION = 1
export const TARGET_BY = 'Setline'
const DAY = 86400000

// --- small helpers ------------------------------------------------------------------------------

const isoAdd = (iso, days) => new Date(Date.parse(iso + 'T12:00:00Z') + days * DAY).toISOString().slice(0, 10)
const nameOf = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : id)
const rirOf = s => (s?.rir != null && Number.isFinite(+s.rir) ? +s.rir : s?.rpe != null && Number.isFinite(+s.rpe) ? 10 - +s.rpe : null)
const workDone = entry => (entry?.sets || []).filter(s => s?.done && !isWarmupRow(s))
const kg = (S, w) => `${fmtNum(w)} ${S?.unit || 'kg'}`
const setText = (S, s) => `${fmtNum(s.w || 0)}×${s.r || 0}${rirOf(s) != null ? ` @${fmtNum(rirOf(s))}` : ''}`

/** A short, stable hash of anything JSON can hold (FNV-1a, 32 bit, base 36). */
export function fingerprint(value) {
  const s = JSON.stringify(value)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

const byStart = (a, b) => (a.start || Date.parse(a.d) || 0) - (b.start || Date.parse(b.d) || 0)
const routineOfWorkout = w => (Array.isArray(w?.routineIds) && w.routineIds.length ? w.routineIds : [w?.routineId]).filter(Boolean)
const entryRid = (w, e) => e?.rid || routineOfWorkout(w)[0] || null

/** The workouts that count, oldest first: done work only, not kept out of progression. */
function history(S) {
  return (S?.workouts || []).filter(w => w && Array.isArray(w.entries)).slice().sort(byStart)
}

/** A routine's hash: what an approval of a routine change is checked against. */
export const routineHash = r => fingerprint((r?.ex || []).map(e => [e.id, e.sets, e.reps, e.repsMin, e.sg || null]))

// --- the next session ---------------------------------------------------------------------------

/**
 * The next eligible session of the Push → Pull rotation: `{ rid, d }`. The routine after the last
 * one trained (Push first when neither was); today when nothing was trained today and no session
 * runs, else tomorrow. A session in progress is never planned over: its next one is.
 */
export function nextSession(S, today) {
  const c = setlineOf(S)
  if (c.mode !== 'upper' || !c.push || !c.pull) return null
  const pair = [c.push, c.pull]
  if (!pair.every(id => (S.routines || []).some(r => r.id === id))) return null
  const done = history(S).filter(w => routineOfWorkout(w).some(id => pair.includes(id)))
  const last = done.at(-1)
  const lastRid = last ? routineOfWorkout(last).find(id => pair.includes(id)) : null
  const running = S?.active && !S.active.editingWorkoutId ? (S.active.routineIds || []).find(id => pair.includes(id)) : null
  const after = running || lastRid
  const rid = after ? pair[(pair.indexOf(after) + 1) % 2] : pair[0]
  const busyToday = !!running || (last && last.d === today)
  return { rid, d: busyToday ? isoAdd(today, 1) : today }
}

/** The last session of this routine with logged work on `id`: { w, entry } or null. */
function lastComparable(S, rid, id) {
  const list = history(S)
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i]
    if (w.excludeFromProgression) continue
    const entry = w.entries.find(e => e?.id === id && entryRid(w, e) === rid && !e.noProg)
    if (entry && workDone(entry).length) return { w, entry }
  }
  return null
}

const rowsOf = sets => (sets || []).map(s => (isWarmupRow(s)
  ? { w: +s.w || 0, r: +s.r || 0, warmup: true }
  : { w: +s.w || 0, r: +s.r || 0, ...(s.restSec != null ? { rest: s.restSec } : {}) }))
const workRows = rows => rows.filter(r => !r.warmup)
const sameRows = (a, b) => JSON.stringify(workRows(a)) === JSON.stringify(workRows(b))

/** One exercise of the next session: what Start would do, what the planner proposes, and why. */
function planExercise(S, routine, cfg, slot) {
  const ex = EXIDX[cfg.id]
  const base = { id: cfg.id, slot, name: nameOf(cfg.id) }
  const mode = modeOf({ ...cfg })
  if (mode !== 'reps' || isPerSide(cfg)) return null
  if (ex && !exAvailable(S, ex)) {
    const gym = activeProfile(S)?.name || t('this gym')
    return { ...base, unavailable: true, change: 'same', current: [], proposed: [], why: t('Not in the equipment of {0}: swap it on the day, or pick another gym.', gym), cites: [] }
  }
  let built
  try { built = buildPlannedEntry(S, cfg, routine) } catch { return null }
  const current = rowsOf(built.sets)
  const plan = built.plan || {}
  const last = lastComparable(S, routine.id, cfg.id)
  const cites = last ? [{ wid: last.w.id, d: last.w.d, sets: workDone(last.entry).map(s => setText(S, s)).join(', ') }] : []
  const planWhy = Array.isArray(plan.why) ? t(...plan.why) : ''
  const item = { ...base, current, proposed: current, change: 'same', kind: plan.kind || null, why: planWhy || t('As planned.'), cites }
  if (!last) return { ...item, why: t('No comparable session yet: the plan stands.') }
  // RIR: only with at least two rated work sets, and only when most of the sets were rated.
  const done = workDone(last.entry)
  const rated = done.map(rirOf).filter(v => v != null)
  if (rated.length < 2 || rated.length * 2 < done.length) return item
  const avg = rated.reduce((a, b) => a + b, 0) / rated.length
  const goal = Number(cfg.reps) || Number(last.entry.target?.reps) || 0
  const top = Math.max(...done.map(s => +s.w || 0))
  const work = workRows(current)
  if (plan.kind === 'up' && avg <= 0.5 && top > 0) {
    // The progression would add load, but the last sets were at failure: hold the weight, and the
    // reps reached at it (a rep range would otherwise drop back to its bottom with the weight).
    const lastReps = Math.min(...done.filter(s => (+s.w || 0) === top).map(s => +s.r || 0))
    const capReps = Number(cfg.reps) || lastReps
    const proposed = current.map(r => (r.warmup ? r : r.w > top ? { ...r, w: top, r: Math.min(capReps, Math.max(r.r, lastReps)) } : r))
    if (!sameRows(proposed, current)) {
      return { ...item, proposed, change: 'hold', why: t('Last time every rated set was at RIR {0} or less. Hold {1} for one more session before adding load.', fmtNum(Math.round(avg * 10) / 10), kg(S, top)) }
    }
  }
  if ((plan.kind === 'hold' || plan.kind == null) && avg >= 3 && goal > 0 && done.every(s => (+s.r || 0) >= goal) && top > 0 && work.length) {
    // The progression would hold, but every set hit its reps with three or more in reserve: add a step.
    const inc = weightIncrement(cfg, S.unit || 'kg')
    const next = addStep(top, inc, inc)
    if (next > top) {
      const proposed = current.map(r => (r.warmup ? r : { ...r, w: Math.max(r.w, next) }))
      return { ...item, proposed, change: 'up', why: t('Last time every set reached {0} reps with RIR {1} on average. Add {2}.', goal, fmtNum(Math.round(avg * 10) / 10), kg(S, next - top)) }
    }
  }
  return item
}

/**
 * The recommendation for the next eligible session: `{ kind: 'next', rid, name, d, items, changes,
 * keep, target, fingerprint }`, or null outside Upper Body mode. `target` is the sessionTargets
 * entry an approval writes (only the exercises that change); `keep` when nothing does.
 */
export function planNext(S, { today }) {
  const next = nextSession(S, today)
  if (!next) return null
  const routine = S.routines.find(r => r.id === next.rid)
  const items = (routine.ex || []).map((cfg, slot) => planExercise(S, routine, cfg, slot)).filter(Boolean)
  const changed = items.filter(x => x.change !== 'same' && !sameRows(x.proposed, x.current))
  const target = changed.length ? {
    rid: routine.id, d: next.d, unit: S.unit || 'kg', by: TARGET_BY,
    ex: changed.map(x => ({ id: x.id, slot: x.slot, rows: x.proposed.map(r => ({ ...r })) })),
  } : null
  const fp = fingerprint({ v: PLANNER_VERSION, next, routine: routineHash(routine), items: items.map(x => [x.id, x.current, x.proposed, x.cites]), gym: S.activeEquipId || null, unit: S.unit })
  return { kind: 'next', rid: routine.id, name: routine.name, d: next.d, items, changes: changed.length, keep: !changed.length, target, fingerprint: fp }
}

// --- the weekly review --------------------------------------------------------------------------

const groupSlugs = key => PRIORITY_GROUPS[key]?.slugs || []
/** How much an exercise trains a priority group: the sum of its muscle weights on the group's slugs. */
function trains(id, key) {
  const m = musclesOf(EXIDX[id] || { id })
  return groupSlugs(key).reduce((n, slug) => n + (m[slug] || 0), 0)
}

/**
 * At most two specific changes for the priority muscles, each citing the sessions or sets behind
 * it, or one "keep the plan" with the numbers that say so:
 * `{ kind: 'review', week, items: [{ id, kind, rid, ex, title, detail, cites, change }], keep, fingerprint }`.
 * Change kinds: 'move-earlier' { rid, id, to }, 'add-set' { rid, id, sets }, 'keep'.
 * Sets skipped for time (w.fit) are counted apart from sets that were planned and missed.
 */
export function weeklyReview(S, { today }) {
  const c = setlineOf(S)
  if (c.mode !== 'upper' || c.priorities.length < 2) return null
  const routines = [c.push, c.pull].map(id => (S.routines || []).find(r => r.id === id)).filter(Boolean)
  if (routines.length < 2) return null
  const since = isoAdd(today, -13)
  const recent = history(S).filter(w => w.d >= since && w.d <= today)
  const items = []

  // 1. A priority exercise left out of shorter sessions twice or more: move it earlier.
  const skips = new Map()
  for (const w of recent) {
    for (const x of w.fit?.skipped || []) {
      const rid = routineOfWorkout(w).find(id => routines.some(r => r.id === id))
      if (!rid || !c.priorities.some(k => trains(x.id, k) >= 0.5)) continue
      const key = rid + '|' + x.id
      const cur = skips.get(key) || { rid, id: x.id, cites: [] }
      cur.cites.push({ wid: w.id, d: w.d, sets: t('{0} sets skipped, {1} min session', x.sets, w.fit.budget) })
      skips.set(key, cur)
    }
  }
  for (const s of [...skips.values()].sort((a, b) => b.cites.length - a.cites.length)) {
    if (s.cites.length < 2 || items.length >= 2) continue
    const r = routines.find(x => x.id === s.rid)
    const at = r.ex.findIndex(e => e.id === s.id)
    if (at <= 1) continue
    items.push({ kind: 'move-earlier', rid: r.id, ex: s.id,
      title: t('You skipped {0} {1} times in shorter {2} sessions. Move it earlier?', nameOf(s.id), s.cites.length, r.name),
      detail: t('Second in {0}, so a short day reaches it.', r.name),
      cites: s.cites, change: { kind: 'move-earlier', rid: r.id, id: s.id, from: at, to: 1, routineHash: routineHash(r) } })
  }

  // 2. A priority group under its weekly range last week: one more set of its main exercise.
  const lastWeekDay = isoAdd(today, -7)
  const rows = weeklyMuscleSets(S, lastWeekDay)
  const bySlug = Object.fromEntries(rows.map(r => [r.slug, r]))
  for (const key of c.priorities) {
    if (items.length >= 2) break
    const parts = groupSlugs(key).map(s => bySlug[s]).filter(Boolean)
    const sets = Math.round(parts.reduce((n, r) => n + r.sets, 0) * 10) / 10
    const lo = parts.reduce((n, r) => n + r.lo, 0), hi = parts.reduce((n, r) => n + r.hi, 0)
    if (sets >= lo) continue
    // The exercise in Push or Pull that trains this group most, with room for a set.
    let best = null
    for (const r of routines) r.ex.forEach(e => { const k = trains(e.id, key); if (k >= 0.5 && (e.sets || 0) < 6 && (!best || k > best.k)) best = { r, e, k } })
    if (!best) continue
    // Last week's sessions of it, and the sets that were skipped for time, as evidence.
    // The same calendar week the sets were counted in (the profile's week start).
    const ws = weekStartOf(S), key0 = weekKey(lastWeekDay, ws)
    const wk = history(S).filter(w => weekKey(w.d, ws) === key0)
    const cites = wk.map(w => {
      const e = w.entries.find(x => x.id === best.e.id)
      const skipped = (w.fit?.skipped || []).find(x => x.id === best.e.id)
      if (!e && !skipped) return null
      return { wid: w.id, d: w.d, sets: [e ? t('{0} sets done', workDone(e).length) : '', skipped ? t('{0} skipped for time', skipped.sets) : ''].filter(Boolean).join(', ') }
    }).filter(Boolean)
    items.push({ kind: 'add-set', rid: best.r.id, ex: best.e.id,
      title: t('{0} got {1} sets last week, under {2}. Add a set of {3} in {4}?', t(PRIORITY_GROUPS[key].label), fmtNum(sets), lo, nameOf(best.e.id), best.r.name),
      detail: t('{0} to {1} sets. Range {2}–{3} a week.', best.e.sets, best.e.sets + 1, lo, hi),
      cites, change: { kind: 'add-set', rid: best.r.id, id: best.e.id, sets: (best.e.sets || 0) + 1, from: best.e.sets || 0, routineHash: routineHash(best.r) } })
  }

  const prio = c.priorities.map(key => {
    const parts = groupSlugs(key).map(s => bySlug[s]).filter(Boolean)
    return { key, sets: Math.round(parts.reduce((n, r) => n + r.sets, 0) * 10) / 10, lo: parts.reduce((n, r) => n + r.lo, 0), hi: parts.reduce((n, r) => n + r.hi, 0) }
  })
  const keep = !items.length
  if (keep) {
    items.push({ kind: 'keep', title: t('Keep the plan'),
      detail: prio.map(p => t('{0}: {1} sets last week (range {2}–{3})', t(PRIORITY_GROUPS[p.key].label), fmtNum(p.sets), p.lo, p.hi)).join(' · '),
      cites: recent.slice(-4).map(w => ({ wid: w.id, d: w.d, sets: w.name || '' })), change: { kind: 'keep' } })
  }
  const fp = fingerprint({ v: PLANNER_VERSION, today: weekOf(today), recent: recent.map(w => [w.id, w.d, (w.entries || []).map(e => [e.id, workDone(e).length]), w.fit || null]), routines: routines.map(routineHash), prio: c.priorities, targets: S.muscleTargets || null })
  items.forEach((x, i) => { x.id = `${fp}-${i}` })
  return { kind: 'review', week: weekOf(today), items, prio, keep, fingerprint: fp }
}
const weekOf = iso => { const d = new Date(Date.parse(iso + 'T12:00:00Z')); const dow = (d.getUTCDay() + 6) % 7; return isoAdd(iso, -dow) }

// --- the strength lift --------------------------------------------------------------------------

/** The strength lift's sessions, oldest first: [{ d, w, r, e1rm }] by its heaviest work set. */
export function strengthTrend(S, limit = 12) {
  const id = setlineOf(S).strength
  if (!id) return []
  const out = []
  for (const w of history(S)) {
    const e = (w.entries || []).find(x => x.id === id && !x.noProg)
    if (!e) continue
    const done = workDone(e)
    if (!done.length) continue
    const top = done.reduce((m, s) => ((+s.w || 0) * (1 + (+s.r || 0) / 30) > (+m.w || 0) * (1 + (+m.r || 0) / 30) ? s : m))
    out.push({ wid: w.id, d: w.d, w: +top.w || 0, r: +top.r || 0, e1rm: Math.round((+top.w || 0) * (1 + (+top.r || 0) / 30) * 10) / 10 })
  }
  return out.slice(-limit)
}

// --- approval (client side) ---------------------------------------------------------------------

/** The sessionTargets id an approved next-session proposal is written under: one per routine and day. */
export const targetIdOf = (rid, d) => `setline-${rid}-${d}`

/**
 * Apply an approved proposal to the profile `s` (a draft from the store's update), in place.
 * Safe to retry: a proposal already applied is a no-op. Refuses ('stale') when the data it was
 * computed from has moved, and keeps ('manual') targets you set yourself or edited since.
 * Returns { ok, status: 'applied' | 'already' | 'stale' | 'manual' | 'kept', reason? }.
 */
export function applySetlineProposal(s, proposal, item = null, { now = Date.now() } = {}) {
  s.setline = s.setline && typeof s.setline === 'object' ? s.setline : {}
  const applied = s.setline.applied && typeof s.setline.applied === 'object' ? s.setline.applied : {}
  const key = item ? item.id : proposal.fingerprint
  if (applied[key]) return { ok: true, status: 'already' }
  if (proposal.kind === 'next') {
    if (!proposal.target) { s.setline = { ...s.setline, applied: { ...applied, [key]: now } }; return { ok: true, status: 'kept' } }
    const tg = proposal.target
    s.sessionTargets = s.sessionTargets && typeof s.sessionTargets === 'object' ? s.sessionTargets : {}
    // A target for this routine and day that someone else set (a coach, you by hand) is kept.
    const other = Object.entries(s.sessionTargets).find(([id, v]) => v && !v.off && !v.used && v.rid === tg.rid && v.d === tg.d && id !== targetIdOf(tg.rid, tg.d))
    if (other) return { ok: false, status: 'manual', reason: t('This session already has targets you or your coach set. They stay.') }
    const own = s.sessionTargets[targetIdOf(tg.rid, tg.d)]
    // Our own entry edited since this proposal was made (by hand, on another device): the newer edit wins.
    if (own && !own.off && own.fp !== proposal.fingerprint && (own._ts || 0) > (proposal.at || 0)) return { ok: false, status: 'manual', reason: t('These targets were edited after this proposal. The edit stays.') }
    s.sessionTargets[targetIdOf(tg.rid, tg.d)] = { ...JSON.parse(JSON.stringify(tg)), fp: proposal.fingerprint, _ts: now }
    s.setline = { ...s.setline, applied: { ...applied, [key]: now } }
    return { ok: true, status: 'applied' }
  }
  if (proposal.kind === 'review' && item) {
    const ch = item.change || {}
    if (ch.kind === 'keep') { s.setline = { ...s.setline, applied: { ...applied, [key]: now } }; return { ok: true, status: 'kept' } }
    const r = (s.routines || []).find(x => x.id === ch.rid)
    if (!r || routineHash(r) !== ch.routineHash) return { ok: false, status: 'stale', reason: t('The routine changed since this review. Refresh it.') }
    const at = r.ex.findIndex(e => e.id === ch.id)
    if (at < 0) return { ok: false, status: 'stale', reason: t('That exercise is no longer in the routine.') }
    if (ch.kind === 'move-earlier') {
      const [e] = r.ex.splice(at, 1)
      // A superset tag would now sit apart from its partner: the moved exercise goes alone.
      if (e.sg) delete e.sg
      r.ex.splice(Math.min(ch.to, r.ex.length), 0, e)
    } else if (ch.kind === 'add-set') {
      r.ex[at] = { ...r.ex[at], sets: Math.min(10, ch.sets) }
    } else return { ok: false, status: 'stale', reason: t('Unknown change.') }
    r._ts = now
    s.setline = { ...s.setline, applied: { ...applied, [key]: now } }
    return { ok: true, status: 'applied' }
  }
  return { ok: false, status: 'stale', reason: t('Unknown proposal.') }
}
