import { describe, expect, it } from 'vitest'
import { estimateSec, fitSession, restoreSession, applyFit, fitSummary, WORK_SEC, SETUP_SEC } from './session-fit.js'
import { moveUnitToEnd, canDoLater } from './equipment-busy.js'
import { readSession } from './progression.js'

const rows = (n, extra = {}) => Array.from({ length: n }, () => ({ w: 60, r: 8, done: false, ...extra }))
const ex = (id, n, more = {}) => ({ id, target: { sets: n, reps: 8, restSec: 120 }, sets: rows(n), ...more })
const push = () => [
  { ...ex('bench', 4), prio: true, sets: [{ w: 40, r: 5, phase: 'warmup', done: false }, ...rows(4)] },
  ex('ohp', 3),
  ex('incline_db', 3),
  ex('lateral_raise', 3, { sg: 'a' }),
  ex('triceps_pushdown', 3, { sg: 'a' }),
]
const t = (s, ...a) => s.replace(/\{(\d)\}/g, (_, i) => a[i])
const tn = (one, many, n) => t(n === 1 ? one : many, n)

describe('estimateSec', () => {
  it('counts work, rest between sets and setup, no rest after the last set', () => {
    const one = [ex('bench', 3)]
    expect(estimateSec(one, { restSec: 90 })).toBe(SETUP_SEC + 3 * WORK_SEC + 2 * 120)
  })
  it('counts only what is still to do', () => {
    const one = [ex('bench', 3)]
    one[0].sets[0].done = true
    expect(estimateSec(one)).toBe(2 * WORK_SEC + 120)
  })
})

describe('fitSession', () => {
  it('keeps a priority exercise whole, warm-up and all', () => {
    const r = fitSession(push(), { budgetMin: 25 })
    const bench = r.entries.find(e => e.id === 'bench')
    expect(bench.sets).toHaveLength(5)
    expect(bench.sets[0].phase).toBe('warmup')
    expect(r.estSec).toBeLessThanOrEqual(25 * 60)
    expect(r.feasible).toBe(true)
    expect(r.setsRemoved).toBeGreaterThan(0)
  })
  it('takes extra sets before whole exercises', () => {
    const full = estimateSec(push())
    const r = fitSession(push(), { budgetMin: Math.ceil((full - 200) / 60) })
    expect(r.exercisesRemoved).toBe(0)
    expect(r.entries.every(e => e.sets.filter(s => !s.phase).length >= 2)).toBe(true)
  })
  it('lowers target.sets for a trimmed exercise and keeps the original', () => {
    const r = fitSession(push(), { budgetMin: 30 })
    const ohp = r.entries.find(e => e.id === 'ohp')
    expect(ohp.target.sets).toBe(ohp.sets.length)
    expect(ohp.target.fitSets).toBe(3)
  })
  it('never removes logged work', () => {
    const list = push()
    list[1].sets[0].done = true
    const r = fitSession(list, { budgetMin: 5 })
    const ohp = r.entries.find(e => e.id === 'ohp')
    expect(ohp).toBeTruthy()
    expect(ohp.sets.filter(s => s.done)).toHaveLength(1)
  })
  it('returns the shortest version that keeps the priorities when the budget cannot be met', () => {
    const r = fitSession(push(), { budgetMin: 3 })
    expect(r.feasible).toBe(false)
    expect(r.entries.map(e => e.id)).toEqual(['bench'])
    expect(r.entries[0].sets).toHaveLength(5)
  })
  it('does not change its input', () => {
    const list = push()
    const before = JSON.stringify(list)
    fitSession(list, { budgetMin: 10 })
    expect(JSON.stringify(list)).toBe(before)
  })
  it('a trimmed exercise whose kept sets hit their reps reads as a good session, not a miss', () => {
    const r = fitSession(push(), { budgetMin: 30 })
    const ohp = r.entries.find(e => e.id === 'ohp')
    ohp.sets.forEach(s => { s.done = true })
    expect(readSession(ohp).ok).toBe(true)
    // The same short session without the fit would have read as short of the plan.
    expect(readSession({ ...ohp, target: { ...ohp.target, sets: 3 } }).ok).toBe(false)
  })
  it('summarises in one line', () => {
    const r = fitSession(push(), { budgetMin: 25 })
    expect(fitSummary(r, { t, tn })).toMatch(/^~\d+ min · \d+ exercises?( · \d+ sets? fewer)?$/)
  })
})

describe('restore and re-fit', () => {
  it('Full puts back everything a fit took out, in place', () => {
    const active = { entries: push(), cur: 0 }
    applyFit(active, 25)
    expect(active.fit.budget).toBe(25)
    applyFit(active, null)
    expect(active.fit).toBeUndefined()
    expect(active.entries.map(e => [e.id, e.sets.length, e.target.sets])).toEqual(push().map(e => [e.id, e.sets.length, e.target.sets]))
  })
  it('a new budget starts from the whole session, also after a reload (JSON round trip)', () => {
    let active = { entries: push(), cur: 0 }
    applyFit(active, 25)
    active = JSON.parse(JSON.stringify(active))
    const r = applyFit(active, 40)
    expect(active.fit.budget).toBe(40)
    expect(r.estSec).toBeLessThanOrEqual(40 * 60)
    expect(active.entries.length).toBeGreaterThanOrEqual(3)
  })
  it('keeps sets logged after the fit when restoring', () => {
    const active = { entries: push(), cur: 0 }
    applyFit(active, 25)
    active.entries[0].sets[1].done = true
    applyFit(active, null)
    expect(active.entries[0].sets[1].done).toBe(true)
  })
  it('restoreSession with nothing removed is a copy', () => {
    expect(restoreSession(push(), null).map(e => e.id)).toEqual(push().map(e => e.id))
  })
})

describe('equipment busy: later', () => {
  it('moves the exercise to the end and points at what took its place', () => {
    const active = { entries: push(), cur: 1 }
    const moved = moveUnitToEnd(active, 1)
    expect(active.entries.map(e => e.id)).toEqual(['bench', 'incline_db', 'lateral_raise', 'triceps_pushdown', 'ohp'])
    expect(moved.indices).toEqual([0, 2, 3, 4, 1])
    expect(active.entries[active.cur].id).toBe('incline_db')
  })
  it('moves a whole superset together, logged sets included', () => {
    const list = [...push(), ex('face_pull', 3)]
    list[3].sets[0].done = true
    const active = { entries: list, cur: 3 }
    moveUnitToEnd(active, 4)
    expect(active.entries.slice(-2).map(e => e.id)).toEqual(['lateral_raise', 'triceps_pushdown'])
    expect(active.entries.at(-2).sets[0].done).toBe(true)
    expect(active.entries[active.cur].id).toBe('face_pull')
  })
  it('does nothing for the last unit', () => {
    const active = { entries: push(), cur: 3 }
    expect(canDoLater(active, 4)).toBe(false)
    expect(moveUnitToEnd(active, 4)).toBeNull()
  })
})
