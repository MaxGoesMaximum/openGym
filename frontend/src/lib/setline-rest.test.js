import { describe, expect, it } from 'vitest'
import { nextSetSuggestion } from './setline-rest.js'

const step = (w, dir) => w + dir * 2.5
const entry = (rows, target = { reps: 8, repsMin: 6 }) => ({ target, sets: rows })

describe('next set during rest', () => {
  it('suggests a step up after two or more extra reps, rated easy or unrated', () => {
    expect(nextSetSuggestion(entry([{ w: 80, r: 10, done: true }, { w: 80, r: 8 }]), 0, step)).toMatchObject({ idx: 1, w: 82.5 })
    expect(nextSetSuggestion(entry([{ w: 80, r: 10, rir: 3, done: true }, { w: 80, r: 8 }]), 0, step)?.w).toBe(82.5)
  })
  it('stays quiet when the extra reps were hard, or there were too few of them', () => {
    expect(nextSetSuggestion(entry([{ w: 80, r: 10, rir: 1, done: true }, { w: 80, r: 8 }]), 0, step)).toBeNull()
    expect(nextSetSuggestion(entry([{ w: 80, r: 9, done: true }, { w: 80, r: 8 }]), 0, step)).toBeNull()
  })
  it('suggests a step down two reps under the range', () => {
    expect(nextSetSuggestion(entry([{ w: 80, r: 4, done: true }, { w: 80, r: 8 }]), 0, step)).toMatchObject({ w: 77.5 })
  })
  it('skips warm-ups and finished rows, and needs a next work set', () => {
    expect(nextSetSuggestion(entry([{ w: 40, r: 12, phase: 'warmup', done: true }, { w: 80, r: 8 }]), 0, step)).toBeNull()
    expect(nextSetSuggestion(entry([{ w: 80, r: 12, done: true }]), 0, step)).toBeNull()
  })
})
