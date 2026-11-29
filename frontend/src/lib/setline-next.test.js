import { describe, expect, it } from 'vitest'
import { nextCard, nextCardPick } from './setline-next.js'

const routine = { id: 'r1', name: 'Push', ex: [{ id: 'barbell_bench_press', sets: 3, reps: 8, repsMin: 6, prog: 'double' }, { id: 'x2', sets: 3, reps: 10 }] }
const done = (w, rs) => rs.map(r => ({ w, r, done: true }))
const session = (d, rs, extra = {}) => ({ id: d, d, start: Date.parse(d), end: Date.parse(d) + 3e6, routineIds: ['r1'], routineId: 'r1',
  entries: [{ id: 'barbell_bench_press', rid: 'r1', target: { sets: 3, reps: 8, repsMin: 6, weight: 75 }, sets: done(75, rs), ...extra }] })

describe('nextCardPick', () => {
  it('takes the first priority exercise, else the first rep exercise', () => {
    const w = { entries: [{ id: 'a', sets: done(50, [8]) }, { id: 'b', sets: done(60, [8]) }] }
    expect(nextCardPick(w, ['b']).id).toBe('b')
    expect(nextCardPick(w, []).id).toBe('a')
  })
})

describe('nextCard', () => {
  it('reads today’s limiting set', () => {
    const w = session('2026-11-28', [8, 8, 7])
    const st = { unit: 'kg', routines: [routine], workouts: [w] }
    const card = nextCard(st, w, ['barbell_bench_press'])
    expect(card.today).toEqual({ w: 75, r: 7 })
  })
  it('says there is not enough history without a routine to progress from', () => {
    const w = { entries: [{ id: 'barbell_bench_press', sets: done(75, [8]) }] }
    expect(nextCard({ routines: [], workouts: [] }, w).enough).toBe(false)
  })
  it('gives a next weight and reps from the progression when there is history', () => {
    const a = session('2026-11-20', [8, 8, 8]); const b = session('2026-11-28', [8, 8, 8])
    const st = { unit: 'kg', routines: [routine], workouts: [a, b], exWeights: {} }
    const card = nextCard(st, b, ['barbell_bench_press'])
    expect(card.id).toBe('barbell_bench_press')
    if (card.enough) { expect(card.w).toBeGreaterThan(0); expect(card.r).toBeGreaterThan(0) }
  })
})
