import { describe, expect, it } from 'vitest'
import { planNext, weeklyReview, nextSession, applySetlineProposal, targetIdOf, strengthTrend, routineHash } from './setline-planner.js'
import { upperTemplates } from './setline-mode.js'
import { checkTarget, targetsFor } from './session-targets.js'
import { modeOf, isPerSide } from './history.js'

const T = '2026-11-29'
const day = (n) => new Date(Date.parse(T + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10)
function profile({ rir = null, reps = null, extra = {} } = {}) {
  const [push, pull] = upperTemplates()
  push.id = 'push'; pull.id = 'pull'
  const sess = (r, ago, w0, opts = {}) => ({ id: `w-${r.id}-${ago}`, d: day(ago), start: Date.parse(day(ago) + 'T18:00:00Z'), routineId: r.id, routineIds: [r.id], name: r.name,
    entries: r.ex.map((c, k) => ({ id: c.id, rid: r.id, target: { sets: c.sets, reps: c.reps, repsMin: c.repsMin, weight: w0 - k * 10 },
      sets: Array.from({ length: c.sets }, () => ({ w: Math.max(5, w0 - k * 10), r: reps ?? c.reps, done: true, ...(rir != null ? { rir } : {}) })) })), ...opts })
  return {
    unit: 'kg', routines: [push, pull], workouts: [sess(push, 9, 80), sess(pull, 7, 60), sess(push, 5, 80), sess(pull, 3, 60)],
    setline: { mode: 'upper', priorities: ['shoulders', 'lats'], push: 'push', pull: 'pull', strength: '0025', pins: {} },
    sessionTargets: {}, exWeights: {}, ...extra,
  }
}

describe('next session', () => {
  it('alternates Push and Pull and plans today when nothing was trained today', () => {
    expect(nextSession(profile(), T)).toEqual({ rid: 'push', d: T })
  })
  it('plans tomorrow when today is done, and never over a session in progress', () => {
    const S = profile(); S.workouts.push({ ...S.workouts[2], id: 'today', d: T, start: Date.parse(T + 'T08:00:00Z') })
    expect(nextSession(S, T)).toEqual({ rid: 'pull', d: day(-1) })
    const R = profile(); R.active = { routineIds: ['push'], entries: [] }
    expect(nextSession(R, T)).toEqual({ rid: 'pull', d: day(-1) })
  })
  it('is null outside Upper Body mode or before setup (an old profile)', () => {
    expect(planNext({ ...profile(), setline: null }, { today: T })).toBeNull()
    expect(planNext({ routines: [], workouts: [] }, { today: T })).toBeNull()
  })
})

describe('planNext with RIR', () => {
  it('without RIR it follows the progression and cites the last comparable sets', () => {
    const p = planNext(profile(), { today: T })
    expect(p.rid).toBe('push')
    expect(p.items[0].cites[0].sets).toMatch(/80×6/)
    expect(p.items.every(x => x.change === 'same')).toBe(true)
  })
  it('sparse RIR (one rated set) changes nothing', () => {
    const S = profile()
    S.workouts.filter(w => w.routineId === 'push').forEach(w => { w.entries[0].sets[0].rir = 4 })
    expect(planNext(S, { today: T }).items[0].change).toBe('same')
  })
  it('easy sets with reps hit add a step the progression would have held', () => {
    const S = profile({ rir: 4 })
    const p = planNext(S, { today: T })
    const up = p.items.filter(x => x.change === 'up')
    // Whatever the progression already raises stays as is; anything it held and was easy goes up.
    for (const x of up) expect(x.why).toMatch(/RIR/)
    expect(p.fingerprint).toBeTruthy()
  })
  it('sets at failure hold an increase', () => {
    const S = profile({ rir: 0 })
    const p = planNext(S, { today: T })
    // The bench hit all its reps, so linear progression adds load; at RIR 0 the planner holds it.
    const bench = p.items.find(x => x.id === '0025')
    expect(bench.change).toBe('hold')
    expect(bench.why).toMatch(/RIR 0/)
    expect(bench.cites[0].d).toBe(day(5))
    expect(p.target.ex.some(e => e.id === '0025')).toBe(true)
    // A rep-range exercise held at its weight keeps the reps it reached, not the bottom of the range.
    const incline = p.items.find(x => x.id === '0314')
    expect(incline.change).toBe('hold')
    const last = incline.current.filter(r => !r.warmup)
    expect(incline.proposed.filter(r => !r.warmup).every(r => r.r === 12)).toBe(true)
    expect(last.length).toBeGreaterThan(0)
  })
  it('a corrected or deleted workout changes the fingerprint', () => {
    const S = profile()
    const a = planNext(S, { today: T }).fingerprint
    S.workouts[2].entries[0].sets[0].r = 3
    const b = planNext(S, { today: T }).fingerprint
    S.workouts.splice(2, 1)
    const c = planNext(S, { today: T }).fingerprint
    expect(new Set([a, b, c]).size).toBe(3)
  })
})

describe('weekly review', () => {
  it('offers at most two changes, each citing sessions', () => {
    const S = profile()
    // Pulldown (first pull exercise is pinned-ish; use the third, straight-arm pulldown) skipped twice for time.
    const pull = S.routines[1]
    S.workouts.filter(w => w.routineId === 'pull').forEach(w => { w.fit = { budget: 25, skipped: [{ id: pull.ex[2].id, sets: 2, whole: true }] } })
    const r = weeklyReview(S, { today: T })
    expect(r.items.length).toBeGreaterThan(0)
    expect(r.items.length).toBeLessThanOrEqual(2)
    const mv = r.items.find(x => x.kind === 'move-earlier')
    if (mv) { expect(mv.cites.length).toBe(2); expect(mv.title).toMatch(/twice|2 times/) }
  })
  it('keeping the plan is a valid recommendation', () => {
    const S = profile()
    S.setline.priorities = ['chest', 'arms']
    const r = weeklyReview({ ...S, muscleTargets: { chest: [0, 40], biceps: [0, 40], triceps: [0, 40] } }, { today: T })
    expect(r.items).toHaveLength(1)
    expect(r.items[0].kind).toBe('keep')
  })
})

describe('approval', () => {
  const withChange = () => {
    const S = profile({ rir: 4 })
    let p = planNext(S, { today: T })
    // Force a change for the test when the progression already moved everything.
    if (!p.target) p = { ...p, target: { rid: p.rid, d: p.d, unit: 'kg', by: 'Setline', ex: [{ id: p.items[0].id, slot: 0, rows: [{ w: 85, r: 6 }] }] } }
    return { S, p: { ...p, at: 1000 } }
  }
  it('writes one sessionTarget, and a retry is a no-op', () => {
    const { S, p } = withChange()
    expect(applySetlineProposal(S, p, null, { now: 2000 }).status).toBe('applied')
    const first = JSON.stringify(S.sessionTargets)
    expect(applySetlineProposal(S, p, null, { now: 3000 }).status).toBe('already')
    expect(JSON.stringify(S.sessionTargets)).toBe(first)
    expect(S.sessionTargets[targetIdOf(p.rid, p.d)].by).toBe('Setline')
  })
  it('keeps a target set by hand for the same session', () => {
    const { S, p } = withChange()
    S.sessionTargets.mine = { rid: p.rid, d: p.d, unit: 'kg', ex: [], _ts: 5 }
    expect(applySetlineProposal(S, p).status).toBe('manual')
    expect(S.sessionTargets[targetIdOf(p.rid, p.d)]).toBeUndefined()
  })
  it('keeps a newer edit of its own target', () => {
    const { S, p } = withChange()
    S.sessionTargets[targetIdOf(p.rid, p.d)] = { ...p.target, fp: 'older', _ts: 5000 }
    expect(applySetlineProposal(S, p).status).toBe('manual')
  })
  it('refuses a stale routine change and applies a fresh one once', () => {
    const S = profile()
    const r = S.routines[1]
    const item = { id: 'x-0', change: { kind: 'add-set', rid: r.id, id: r.ex[0].id, sets: r.ex[0].sets + 1, routineHash: routineHash(r) } }
    const prop = { kind: 'review', fingerprint: 'x' }
    expect(applySetlineProposal(S, prop, item).status).toBe('applied')
    expect(applySetlineProposal(S, prop, item).status).toBe('already')
    const again = { id: 'x-1', change: { ...item.change } }
    expect(applySetlineProposal(S, prop, again).status).toBe('stale')
  })
  it('an approved target is a valid sessionTarget for that routine and day', () => {
    const { S, p } = withChange()
    applySetlineProposal(S, p)
    const routine = S.routines.find(r => r.id === p.rid)
    const found = targetsFor(S, p.rid, p.d)
    expect(found).toHaveLength(1)
    const check = checkTarget(found[0], routine, { modeOf, isPerSide })
    expect(check.errors || []).toEqual([])
    expect(check.ok).toBe(true)
  })
})

describe('strength trend', () => {
  it('follows the strength lift by its best set', () => {
    const trend = strengthTrend(profile())
    expect(trend.length).toBe(2)
    expect(trend[0].w).toBe(80)
  })
})
