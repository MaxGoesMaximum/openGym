import { weekOrder, weekStartOf } from './format.js'
import { loadOf } from './muscles.js'
import { nextPrescription, weightIncrement } from './progression.js'
import { programmePlan } from './session-start.js'
import { historyAs, dbLoadFor } from './dumbbells.js'
import { exView } from './ex-unit.js'
import { REST } from './rotation.js'

export function upperBodyWeek(S, programme, index) {
  const week = programme.weeks[index]
  if (!week) return { sessions: [], volume: {} }
  const slots = programme.sequence
    ? programme.sequence.filter(id => id !== REST).map(id => ({ id }))
    : weekOrder(weekStartOf(S)).flatMap(day => (programme.days?.[day] || []).map(id => ({ id, day })))
  const sessions = slots.flatMap(({ id, day }) => {
    const routine = (S.routines || []).find(item => item.id === id)
    if (!routine?.ex?.length) return []
    return [{ id, day, name: routine.name, exercises: routine.ex.map(cfg => {
      const own = week.t?.[`${id}:${cfg.id}`] || week.t?.[cfg.id] || {}
      return {
        id: cfg.id, sets: (!week.deload && own.sets) || cfg.sets || 1,
        reps: cfg.reps, repsMin: cfg.repsMin,
        rpe: own.rpe ?? week.rpe, pct: own.pct,
      }
    }) }]
  })
  return { sessions, volume: loadOf(sessions.flatMap(session => session.exercises)) }
}

// Preview the current prescription once. Future weeks still depend on the workouts you log.
export function previewExerciseWeight(S, routine, exercise, week, index) {
  const { id } = exercise
  const st = exView(S, id)
  const source = st.routines.find(item => item.id === routine)
  const cfg = source?.ex.find(ex => ex.id === id)
  if (!cfg) return null
  const history = historyAs(st, id, dbLoadFor(st, cfg))
  const plan = nextPrescription(history, cfg, source)
  const target = programmePlan(history, cfg, plan, {
    upperBody: true, pct: exercise.pct, rpe: exercise.rpe, deload: week.deload, week: index + 1,
  }, weightIncrement(cfg, st.unit))
  const weight = target.weight ?? cfg.weight
  return weight > 0 ? { weight, unit: st.unit } : null
}
