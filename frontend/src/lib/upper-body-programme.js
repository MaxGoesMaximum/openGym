import { weekOrder, weekStartOf } from './format.js'
import { exerciseMuscleSnapshot, loadOf, loadOfWorkouts } from './muscles.js'
import { nextPrescription, weightIncrement } from './progression.js'
import { programmePlan } from './session-start.js'
import { historyAs, dbLoadFor, currentDbLoad } from './dumbbells.js'
import { exView } from './ex-unit.js'
import { programmeStatus } from './programmes.js'
import { rirOf } from './effort.js'
import { isWarmupRow } from './workout-model.js'
import { metricRowsForEntry } from './history.js'
import { bestSetOf, formulaOf } from './onerm.js'
import { REST } from './rotation.js'

export function upperBodyWeek(S, programme, index) {
  const week = programme.weeks[index]
  if (!week) return { sessions: [], volume: {} }
  const slots = programme.sequence
    ? programme.sequence.filter(id => id !== REST).map(id => ({ id }))
    : weekOrder(weekStartOf(S)).flatMap(day => (programme.days?.[day] || []).map(id => ({ id, day })))
  const custom = new Map((S.customEx || []).map(exercise => [exercise.id, exercise]))
  const sessions = slots.flatMap(({ id, day }) => {
    const routine = (S.routines || []).find(item => item.id === id)
    if (!routine?.ex?.length) return []
    return [{ id, day, name: routine.name, exercises: routine.ex.map(cfg => {
      const own = week.t?.[`${id}:${cfg.id}`] || week.t?.[cfg.id] || {}
      return {
        id: cfg.id, sets: (!week.deload && own.sets) || cfg.sets || 1,
        reps: cfg.reps, repsMin: cfg.repsMin,
        rpe: own.rpe ?? week.rpe, pct: own.pct,
        ...(custom.has(cfg.id) ? { ex: exerciseMuscleSnapshot(custom.get(cfg.id)) } : {}),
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

export function captureUpperBodyWeek(S, day, ids) {
  const status = programmeStatus(S, day)
  if (!status?.current || !status.programme.upperBody || day < status.run.startedOn) return null
  const plan = upperBodyWeek(S, status.programme, status.week - 1)
  if (!plan.sessions.some(session => ids.includes(session.id))) return null
  return {
    id: status.programme.id, run: upperBodyRun(status.run), index: status.week - 1,
    deload: !!status.current.deload, ...plan,
  }
}

export const upperBodyRun = run => run.runId || `${run.id}:${run.startedOn}:${run.cycle || 1}`

export function upperBodyReview(S, programme, index, history) {
  const matches = history.filter(workout => workout.programmeWeek.index === index)
    .sort((a, b) => a.start - b.start)
  const captured = matches[0]?.programmeWeek
  const plan = captured || upperBodyWeek(S, programme, index)
  const plannedIds = new Set(plan.sessions.map(session => session.id))
  const workouts = matches.map(workout => ({
    ...workout, entries: workout.entries.filter(entry => plannedIds.has(entry.rid)),
  }))
  const counts = new Map()
  const effort = []
  let working = 0
  for (const workout of workouts) {
    for (const id of new Set(workout.entries.filter(entry => entry.sets.some(row => row.done && !isWarmupRow(row))).map(entry => entry.rid))) {
      counts.set(id, (counts.get(id) || 0) + 1)
    }
    for (const entry of workout.entries) {
      const rpe = entry.programmeGoal?.rpe
      for (const row of entry.sets) {
        if (!row.done || isWarmupRow(row) || rpe == null) continue
        working++
        const actual = rirOf(row)
        if (actual != null) effort.push({ actual, target: 10 - rpe })
      }
    }
  }
  const done = plan.sessions.reduce((sum, { id }) => {
    if (!counts.get(id)) return sum
    counts.set(id, counts.get(id) - 1)
    return sum + 1
  }, 0)
  return { plan, captured: !!captured, volume: loadOfWorkouts(workouts), done, working, effort }
}

export function upperBodyVolumeChange(S, programme, index, muscle, delta) {
  if (![-1, 1].includes(delta) || !programme.weeks[index] || programme.weeks[index].deload) return null
  const { sessions } = upperBodyWeek(S, programme, index)
  const candidates = sessions.flatMap(session => session.exercises.filter(exercise => session.exercises.filter(item => item.id === exercise.id).length === 1).map(exercise => ({
    routine: session.id, id: exercise.id, before: exercise.sets, after: exercise.sets + delta,
    share: loadOf([{ ...exercise, sets: 1 }])[muscle] || 0,
  }))).filter(item => item.share > 0 && item.after >= 1 && item.after <= 20)
  return candidates.sort((a, b) => b.share - a.share)[0] || null
}

export function upperBodyStrength(S, history, sessions, index) {
  return sessions.flatMap(session => {
    const id = session.exercises[0]?.id
    if (!id) return []
    const st = exView(S, id)
    const formula = formulaOf(st)
    const source = historyAs(st, id, currentDbLoad(st, id))
    const byId = new Map((source.workouts || []).map(workout => [workout.id, workout]))
    const weeks = new Map()
    for (const workout of history) {
      const week = workout.programmeWeek.index
      if (week > index) continue
      const entries = byId.get(workout.id)?.entries || []
      for (const entry of entries) {
        if (entry.id !== id || entry.rid !== session.id) continue
        const best = bestSetOf(entry, formula) || metricRowsForEntry(entry, 'reps')
          .filter(row => row.done && row.r > 0)
          .reduce((pick, row) => !pick || row.r > pick.r ? { w: row.w || 0, r: row.r } : pick, null)
        const prior = weeks.get(week)
        if (best && (!prior || (best.est != null ? best.est > (prior.est ?? 0) : prior.est == null && best.r > prior.r))) {
          weeks.set(week, best)
        }
      }
    }
    const points = [...weeks].sort(([a], [b]) => a - b)
    return [{ id, routine: session.id, unit: st.unit, points }]
  })
}
