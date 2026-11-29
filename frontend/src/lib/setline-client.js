// Setline's planner in the app (lib/setline-planner.js, api/planner). Signed in, the server's
// proposals are read (GET /api/setline/plan) and a decision is recorded there first
// (POST /api/setline/decide), so an outdated one is refused; then the change is applied to the
// profile here and syncs like any edit. A guest, or a phone that cannot reach its server, runs the
// same planner locally: the numbers are the same code either way. The last server answer is kept
// on this device so the review stays readable offline.
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { api } from './api.js'
import { planNext, weeklyReview, strengthTrend, applySetlineProposal } from './setline-planner.js'
import { isUpper } from './setline-mode.js'
import { todayISO } from './format.js'

const CACHE = 'setline_plan_cache'
const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE) || 'null') } catch { return null } }
const writeCache = v => { try { localStorage.setItem(CACHE, JSON.stringify(v)) } catch { /* private mode */ } }

let listeners = new Set()
let shared = { data: readCache(), source: null, loading: false, error: null }
const emit = () => listeners.forEach(fn => fn(shared))

/** The planner as computed on this device from the profile (a guest, or offline). */
export function localPlan(S, today = todayISO()) {
  if (!isUpper(S)) return { next: null, review: null, strength: [], decisions: {} }
  const next = planNext(S, { today })
  const review = weeklyReview(S, { today })
  return { next: next && { ...next, at: 0 }, review, strength: strengthTrend(S), decisions: {} }
}

/** Fetch the server's proposals; resolves to the data or null when there is no server to ask. */
export async function refreshPlan({ review = false } = {}) {
  const user = useStore.getState().user
  if (!user) { shared = { ...shared, source: 'local', error: null }; emit(); return null }
  shared = { ...shared, loading: true }; emit()
  try {
    if (review) await api('/api/setline/review', { method: 'POST', body: '{}' })
    const data = await api('/api/setline/plan')
    shared = { data, source: 'server', loading: false, error: null }
    writeCache(data)
  } catch (e) {
    shared = { ...shared, source: shared.data ? 'cache' : 'local', loading: false, error: e?.message || 'offline' }
  }
  emit()
  return shared.data
}

/**
 * `{ next, review, strength, decisions, source, loading, error }` for the screens. Signed in, the
 * server's (or its cached copy when offline, else the local result); a guest gets the local result.
 */
export function useSetlinePlan() {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const [st, setSt] = useState(shared)
  useEffect(() => {
    const fn = v => setSt({ ...v })
    listeners.add(fn)
    if (user && isUpper(S)) refreshPlan()
    return () => { listeners.delete(fn) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Refetch after the profile synced a change the planner reads (the server recomputes then).
  useEffect(() => {
    if (!user || !isUpper(S)) return
    const id = setTimeout(() => refreshPlan(), 1500)
    return () => clearTimeout(id)
  }, [user?.id, S.workouts?.length, S.routines, S.setline]) // eslint-disable-line react-hooks/exhaustive-deps
  const local = useMemo(() => (!user || !st.data ? localPlan(S) : null), [user, st.data, S])
  const data = user && st.data ? st.data : local
  return { ...(data || {}), source: user && st.data ? (st.source || 'cache') : 'local', loading: st.loading, error: st.error }
}

/**
 * Decide on a proposal. Approve: recorded on the server first (a stale fingerprint is refused there
 * and the fresh proposal comes back), then applied here (lib/setline-planner.js
 * applySetlineProposal), which is itself safe to repeat. Keep or dismiss: recorded, nothing applied.
 * Returns { ok, status, reason? } where status is 'applied' | 'already' | 'kept' | 'stale' | 'manual' | 'offline'.
 */
export async function decide(proposal, item, decision) {
  const user = useStore.getState().user
  const body = { kind: proposal.kind, fingerprint: proposal.fingerprint, ...(item ? { item: item.id } : {}), decision }
  if (user) {
    try {
      await api('/api/setline/decide', { method: 'POST', body: JSON.stringify(body) })
    } catch (e) {
      if (e?.status === 409) { await refreshPlan(); return { ok: false, status: 'stale', reason: 'The data behind this changed. Here is the fresh one.' } }
      if (!e?.status) return { ok: false, status: 'offline', reason: 'Approvals need the server. Try again when you are online.' }
      return { ok: false, status: 'stale', reason: e.message }
    }
  }
  if (decision !== 'approved') {
    let out = { ok: true, status: 'kept' }
    useStore.getState().update(s => { s.setline = { ...(s.setline || {}), applied: { ...((s.setline || {}).applied || {}), [item ? item.id : proposal.fingerprint]: Date.now() } } })
    if (user) refreshPlan()
    return out
  }
  let out = null
  useStore.getState().update(s => { out = applySetlineProposal(s, proposal, item) })
  if (user) refreshPlan()
  return out
}

/** Whether this proposal (or review item) was already decided here or on the server. */
export function decidedOn(plan, proposal, item) {
  const key = item ? item.id : proposal?.fingerprint
  const applied = useStore.getState().S?.setline?.applied || {}
  if (applied[key]) return true
  const d = plan?.decisions || {}
  return !!d[`${proposal?.kind}:${proposal?.fingerprint}${item ? ':' + item.id : ''}`]
}
