import { describe, expect, it } from 'vitest'
import { matchingLastSet, setlineLastLine } from './setline-last.js'

const entry = { id: 'bench', sets: [{ phase: 'warmup', w: 40, r: 5 }, { w: 77.5, r: 8 }, { w: 77.5, r: 8 }, { w: 77.5, r: 8 }] }
const last = { sets: [{ phase: 'warmup', w: 40, r: 5, done: true }, { w: 75, r: 8, done: true }, { w: 75, r: 7, done: true }] }

describe('Last time line', () => {
  it('matches the same work set of the last session', () => {
    expect(matchingLastSet(entry, 1, last)).toMatchObject({ w: 75, r: 8 })
    expect(matchingLastSet(entry, 2, last)).toMatchObject({ w: 75, r: 7 })
  })
  it('falls back to the last work set when there were fewer', () => {
    expect(matchingLastSet(entry, 3, last)).toMatchObject({ w: 75, r: 7 })
  })
  it('says nothing for a warm-up or without history', () => {
    expect(setlineLastLine({ unit: 'kg' }, entry, 0, last, 'reps')).toBe('')
    expect(setlineLastLine({ unit: 'kg' }, entry, 1, null, 'reps')).toBe('')
  })
  it('reads as weight × reps in the profile unit', () => {
    expect(setlineLastLine({ unit: 'kg' }, entry, 1, last, 'reps')).toBe('Last time: 75 kg × 8')
  })
})
