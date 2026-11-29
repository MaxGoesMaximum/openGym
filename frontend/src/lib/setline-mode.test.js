import { describe, expect, it } from 'vitest'
import { setlineOf, isUpper, pinsFor, clampMinutes, upperTemplates, fitRecord, priorityWeek, BENCH } from './setline-mode.js'
import { applyFit } from './session-fit.js'
import { buildCompletedWorkout } from './finish-workout.js'

describe('Upper Body settings', () => {
  it('a profile saved before Setline reads as not set up, with safe defaults', () => {
    for (const S of [{}, { setline: null }, { setline: 'odd' }, { setline: { priorities: 'x', pins: [] } }]) {
      const c = setlineOf(S)
      expect(c.mode).toBeNull()
      expect(c.priorities).toEqual([])
      expect(c.pins).toEqual({})
      expect(isUpper(S)).toBe(false)
    }
  })
  it('keeps two known priorities, pins per routine, and a sane custom length', () => {
    const S = { setline: { mode: 'upper', priorities: ['lats', 'nope', 'shoulders', 'arms'], pins: { r1: ['a', 3], r2: ['b'] }, customMin: 35 } }
    expect(setlineOf(S).priorities).toEqual(['lats', 'shoulders'])
    expect(pinsFor(S, ['r1', 'r2'])).toEqual(['a', 'b'])
    expect(setlineOf(S).customMin).toBe(35)
    expect(clampMinutes(3)).toBe(10)
    expect(clampMinutes(500)).toBe(120)
  })
  it('templates start Push with the bench and use double progression for the rest', () => {
    const [push, pull] = upperTemplates()
    expect(push.ex[0].id).toBe(BENCH)
    expect(pull.ex.every(e => e.prog === 'double')).toBe(true)
  })
})

describe('time skips are recorded on the saved workout', () => {
  const ex = (id, n) => ({ id, target: { sets: n, reps: 8 }, sets: Array.from({ length: n }, () => ({ w: 50, r: 8, done: false })) })
  it('lists whole exercises and single sets left out for time, nothing when not shortened', () => {
    const active = { id: 'w', d: '2026-11-29', start: 1, entries: [{ ...ex('bench', 4), prio: true }, ex('ohp', 4), ex('fly', 3), ex('curl', 3)] }
    applyFit(active, 15)
    const rec = fitRecord(active)
    expect(rec.budget).toBe(15)
    expect(rec.skipped.length).toBeGreaterThan(0)
    expect(rec.skipped.every(x => x.sets > 0)).toBe(true)
    active.entries[0].sets.forEach(s => { s.done = true })
    const w = buildCompletedWorkout(active, { end: 2 })
    expect(w.fit).toEqual(rec)
    const plain = buildCompletedWorkout({ ...active, fit: undefined }, { end: 2 })
    expect('fit' in plain).toBe(false)
  })
})

describe('priority week', () => {
  it('adds up a group’s muscles against the sum of their ranges', () => {
    const S = { setline: { mode: 'upper', priorities: ['arms', 'chest'] }, workouts: [] }
    const rows = priorityWeek(S, '2026-11-29')
    expect(rows.map(r => r.key)).toEqual(['arms', 'chest'])
    expect(rows[0].lo).toBeGreaterThan(0)
    expect(rows[0].sets).toBe(0)
  })
})
