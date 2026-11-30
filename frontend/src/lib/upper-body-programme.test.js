import { describe, expect, it } from 'vitest'
import { isWarmupRow } from './workout-model.js'
import { EXIDX } from './exercises.js'
import { buildStarterProgramme } from './starter.js'
import { buildSessionEntries } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { importedProgramme, bundleProgramme, startProgramme, pauseProgramme, resumeProgramme } from './programmes.js'
import { captureUpperBodyWeek, upperBodyReview, upperBodyRun, upperBodyVolumeChange, upperBodyWeek } from './upper-body-programme.js'

const monday = '2026-11-02'

function fixture() {
  const { routines, programme } = buildStarterProgramme('upper-body-6', 'Upper body')
  const S = { routines, programmes: { [programme.id]: programme }, workouts: [], week: {}, unit: 'kg', weekStart: 1 }
  startProgramme(S, programme.id, monday)
  return { S, programme, routines }
}

describe('the upper-body block', () => {
  it('uses catalogue lifts, double progression and a deload on the sixth week', () => {
    const { S, programme, routines } = fixture()
    expect(Object.keys(programme.days)).toEqual(['1', '3', '5'])
    expect(programme.weeks.map(week => week.rpe)).toEqual([7, 7, 8, 8, 9, 6])
    expect(programme.weeks[5].deload).toBe(true)
    for (const exercise of routines.flatMap(routine => routine.ex)) {
      expect(EXIDX[exercise.id]).toBeDefined()
      expect(exercise.prog).toBe('double')
      expect(exercise.repsMin).toBeLessThan(exercise.reps)
    }
    const [opening] = buildSessionEntries({ ...S, active: { d: monday } }, routines[0])
    expect(opening.sets.find(row => row.r >= 5).r).toBe(5)
    expect(upperBodyWeek(S, programme, 0).volume.chest).toBeGreaterThan(0)
    const [deload] = buildSessionEntries({ ...S, active: { d: '2026-12-07' } }, routines[0])
    expect(deload.noProg).toBe(true)
  })

  it('captures targets before edits, counts work sets only and tracks multiple weeks in one run', () => {
    const { S, programme, routines: [routine] } = fixture()
    const week = captureUpperBodyWeek(S, monday, [routine.id])
    const [entry] = buildSessionEntries({ ...S, active: { d: monday } }, routine)
    entry.rid = routine.id
    const index = entry.sets.findIndex(row => !isWarmupRow(row))
    const r = entry.programmeGoal.targets[0].r
    Object.assign(entry.sets[index], { done: true, rir: 2, r: r + 1 })
    const workout = buildCompletedWorkout({
      id: 'W', start: 2000, d: monday, entries: [entry], programmeWeek: week, routineIds: [routine.id],
    })
    expect(workout.entries[0].programmeGoal.targets[0].r).toBe(r)
    const review = upperBodyReview(S, { ...programme, days: {} }, 0, [workout])
    expect(review.done).toBe(1)
    expect(review.plan.sessions).toHaveLength(3)
    expect(review.effort).toEqual([{ actual: 2, target: 3 }])
    const run = upperBodyRun(S.programme)
    pauseProgramme(S, '2026-11-03')
    resumeProgramme(S, '2026-11-10')
    expect(upperBodyRun(S.programme)).toBe(run)
  })

  it('applies and remaps a future set adjustment without changing the base routine or deload', () => {
    const { S, programme, routines: [routine] } = fixture()
    const change = upperBodyVolumeChange(S, programme, 1, 'chest', 1)
    const key = `${change.routine}:${change.id}`
    expect(change).toMatchObject({ routine: routine.id, id: '0025', before: 3, after: 4 })
    programme.priorities = ['chest']
    programme.weeks[1].t = { [key]: { sets: change.after } }
    const [first] = buildSessionEntries({ ...S, active: { d: monday } }, routine)
    const [second] = buildSessionEntries({ ...S, active: { d: '2026-11-09' } }, routine)
    expect(first.programmeGoal.targets.filter(Boolean)).toHaveLength(3)
    expect(second.programmeGoal.targets.filter(Boolean)).toHaveLength(4)
    expect(routine.ex[0].sets).toBe(3)
    expect(upperBodyVolumeChange(S, programme, 5, 'chest', -1)).toBeNull()
    const remapped = importedProgramme(bundleProgramme(programme), { [change.routine]: 'new' })
    expect(remapped).toMatchObject({ upperBody: true, priorities: ['chest'] })
    expect(remapped.weeks[1].t['new:0025']).toEqual({ sets: 4 })
  })
})
