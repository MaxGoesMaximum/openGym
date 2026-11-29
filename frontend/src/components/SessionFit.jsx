// Setline: "25 min · 40 min · Full" (lib/session-fit.js). The same sheet before a session (from
// Today, with Start at its foot) and during one (the time line on the workout screen, or Today
// while it runs). It shows the shorter version first ("~27 min · 4 exercises · 3 sets fewer"),
// lets you pin exercises as a priority, and only then changes anything. Before a session nothing
// is stored on the profile: the choice waits on this device until the session starts
// (applyPendingFit), and then lives on the session itself, so a reload keeps it.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { todayISO } from '../lib/format.js'
import { buildCombinedEntries } from '../lib/session-merge.js'
import { fitSession, restoreSession, applyFit, fitSummary, estimateSec, BUDGETS, ensureOccurrenceIds, curAfterFit } from '../lib/session-fit.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { setlineOf, pinsFor, clampMinutes } from '../lib/setline-mode.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { startOrPreview } from './StartSheets.jsx'

const PENDING_KEY = 'setline_fit_pending'
const ui = () => useUI.getState()
const St = () => useStore.getState().S

export const fitOpts = st => ({ restSec: st?.restSec ?? 90, warmupRestSec: st?.warmupRestSec ?? null })

/** The choice made on Today for a session not started yet: { ids, budget, prio, d } or null. */
export function readPendingFit() {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null')
    return v && v.d === todayISO() ? v : null
  } catch { return null }
}
export function writePendingFit(v) {
  try { v ? localStorage.setItem(PENDING_KEY, JSON.stringify(v)) : localStorage.removeItem(PENDING_KEY) } catch { /* private mode: the choice lasts this screen only */ }
}

const sameIds = (a, b) => [].concat(a || []).join('|') === [].concat(b || []).join('|')

/**
 * A session that just started from Today with a time chosen: mark its priorities and fit it.
 * Once per session, and only before anything is logged. Returns true when it changed the session.
 */
export function applyPendingFit() {
  const st = St()
  const A = st.active
  const p = readPendingFit()
  if (!A || !p || A.fit || A.fitChecked || A.editingWorkoutId) return false
  if (!sameIds(p.ids, A.routineIds) || A.entries.some(e => e.sets?.some(s => s.done))) {
    writePendingFit(null)
    return false
  }
  useStore.getState().update(s => {
    const prio = new Set(p.prio || [])
    s.active.entries.forEach(e => { if (prio.has(e.id)) e.prio = true; else delete e.prio })
    if (p.budget > 0) applyFit(s.active, p.budget, fitOpts(s))
    s.active.fitChecked = true
    s.active.cur = 0
  }, true)
  writePendingFit(null)
  return true
}

/** Apply a budget to the running session, keeping the marker and the rest on their exercise. */
export function applyFitNow(budget, prioKeys) {
  ensureActiveOids()
  const st = St()
  if (!st.active) return
  // Identity, not position or exercise id: the occurrence the marker and the rest belong to.
  const before = st.active.entries.map(e => e.fk)
  const curKey = st.active.entries[st.active.cur]?.fk ?? null
  const tm = ui().timer
  const restKey = tm?.forIdx != null ? st.active.entries[tm.forIdx]?.fk ?? null : null
  ui().stopWork()
  useStore.getState().update(s => {
    if (prioKeys) s.active.entries.forEach((e, i) => { if (prioKeys.has(keyOf(e, i))) e.prio = true; else delete e.prio })
    applyFit(s.active, budget, fitOpts(s))
    s.active.cur = curAfterFit(s.active.entries, before, curKey)
    s.active.fitChecked = true
  }, true)
  if (tm && restKey != null) {
    const A = St().active
    const forIdx = A.entries.findIndex(e => e.fk === restKey)
    // The rest keeps running either way; it only loses its exercise when that exercise went.
    useUI.setState({ timer: forIdx >= 0 ? { ...tm, forIdx } : (({ forIdx: _f, forSet: _s, ...kept }) => kept)(tm) })
  }
}

/** Give the running session's exercises their occurrence ids (lib/session-fit.js), once. */
export function ensureActiveOids() {
  const A = St().active
  if (!A || !A.entries.some(e => !e.fk)) return
  useStore.getState().update(s => { ensureOccurrenceIds(s.active.entries) }, true)
}

const keyOf = (e, i) => e.fk || `${e.id}#${i}`
const workCount = e => (e.sets || []).filter(s => !isWarmupRow(s)).length

/** The remaining time of the running session, in minutes, or null with nothing left. */
export function minutesLeft(st) {
  const A = st?.active
  if (!A) return null
  const sec = estimateSec(A.entries, fitOpts(st))
  return sec > 0 ? Math.max(1, Math.round(sec / 60)) : null
}

function FitSheet({ ids, during, initial, close }) {
  const st = useStore(s => s.S)
  const [budget, setBudget] = useState(initial === undefined ? (during ? st.active?.fit?.budget ?? null : readPendingFit()?.budget ?? 40) : initial)
  // The whole session to fit: before, as Start will build it; during, as it stands with any
  // earlier fit undone, so 40 after 25 starts from everything again.
  const base = useMemo(() => {
    if (during) return st.active ? restoreSession(st.active.entries, st.active.fit?.removed) : []
    return buildCombinedEntries(st, ids).entries
  }, [during, ids, st.active, st.routines]) // eslint-disable-line react-hooks/exhaustive-deps
  const [prio, setPrio] = useState(() => {
    if (during) {
      const flagged = base.map((e, i) => (e.prio ? keyOf(e, i) : null)).filter(Boolean)
      if (flagged.length || st.active?.fitChecked) return new Set(flagged)
      const pinned = pinsFor(st, st.active?.routineIds)
      return new Set(base.map((e, i) => (pinned.includes(e.id) ? keyOf(e, i) : null)).filter(Boolean))
    }
    const saved = readPendingFit()
    if (saved && sameIds(saved.ids, ids)) return new Set(base.map((e, i) => (saved.prio?.includes(e.id) ? keyOf(e, i) : null)).filter(Boolean))
    // The exercises pinned in these routines (Upper Body setup), else a first guess: the first
    // exercise of the session, usually the main lift.
    const pinned = pinsFor(st, ids)
    if (pinned.length) return new Set(base.map((e, i) => (pinned.includes(e.id) ? keyOf(e, i) : null)).filter(Boolean))
    return new Set(base.length ? [keyOf(base[0], 0)] : [])
  })
  // A length of your own (10 to 120 min), remembered on the profile for next time.
  const [custom, setCustom] = useState(() => setlineOf(st).customMin || 30)
  const isCustom = budget > 0 && !BUDGETS.includes(budget)
  // Each exercise carries its key into the fit, so the list below can tell what happened to it.
  const marked = useMemo(() => base.map((e, i) => ({ ...e, fk: keyOf(e, i), prio: prio.has(keyOf(e, i)) })), [base, prio])
  const opts = fitOpts(st)
  const full = estimateSec(marked, opts)
  const result = budget > 0 ? fitSession(marked, { ...opts, budgetMin: budget }) : null
  const after = result ? new Map(result.entries.map(e => [e.fk, e])) : null
  const toggle = k => setPrio(cur => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n })

  const apply = () => {
    close()
    if (isCustom && setlineOf(st).customMin !== budget) useStore.getState().update(s => { s.setline = { ...(s.setline || {}), customMin: budget } })
    if (during) { applyFitNow(budget, prio); return }
    writePendingFit({ ids: [].concat(ids || []), budget, prio: base.filter((e, i) => prio.has(keyOf(e, i))).map(e => e.id), d: todayISO() })
    startOrPreview(ids)
  }

  const summary = result ? fitSummary(result, { t, tn }) : `~${Math.max(1, Math.round(full / 60))} min · ${tn('{0} exercise', '{0} exercises', base.length)}`
  return <>
    <h3>{during ? t('Time left') : t('How much time do you have?')}</h3>
    <div className="sl-fit" role="group" aria-label={t('Session length')}>
      {BUDGETS.map(b => <button key={b} type="button" aria-pressed={budget === b} onClick={() => setBudget(b)}>{t('{0} min', b)}</button>)}
      <button type="button" aria-pressed={isCustom} onClick={() => setBudget(custom)}>{isCustom ? t('{0} min', budget) : t('Custom')}</button>
      <button type="button" aria-pressed={!(budget > 0)} onClick={() => setBudget(null)}>{t('Full')}</button>
    </div>
    {isCustom && <div className="sl-custom" role="group" aria-label={t('Custom length')}>
      <button type="button" aria-label={t('5 minutes less')} onClick={() => { const v = clampMinutes(budget - 5); setCustom(v); setBudget(v) }}><Icon name="minus" /></button>
      <span>{t('{0} min', budget)}</span>
      <button type="button" aria-label={t('5 minutes more')} onClick={() => { const v = clampMinutes(budget + 5); setCustom(v); setBudget(v) }}><Icon name="plus" /></button>
    </div>}
    <div className="sl-fit-preview" role="status" style={{ marginTop: 12 }}>
      <div className="big">{summary}</div>
      {result && !result.feasible && <div className="note">{t('{0} min is not enough for your priorities. This is the shortest version that keeps them.', budget)}</div>}
      {!result && <div className="note">{t('The whole session, as planned.')}</div>}
    </div>
    <h4 className="sec">{t('Priority exercises keep every set, warm-up and rest')}</h4>
    <div className="list sl-fit-list">
      {base.map((e, i) => {
        const k = keyOf(e, i)
        const ex = exOr(e.id)
        const on = prio.has(k)
        const now = after ? after.get(k) : null
        const gone = !!result && !now
        const fewer = now ? workCount(e) - workCount(now) : 0
        const note = gone ? t('Left out') : fewer > 0 ? t('{0} fewer', tn('{0} set', '{0} sets', fewer)) : on ? t('Priority') : ''
        return <div key={k} className="lrow">
          <button type="button" className="sl-pin" aria-pressed={on} aria-label={on ? t('Priority: {0}', exerciseNameFor(ex)) : t('Mark {0} as priority', exerciseNameFor(ex))} onClick={() => toggle(k)}><Icon name="pin" /></button>
          <span className="lrow-m">
            <span className={'lrow-t ' + exerciseNameClass(ex)} style={gone ? { color: 'var(--label-2)', textDecoration: 'line-through' } : undefined}>{exerciseNameFor(ex)}</span>
            <span className="lrow-s">{tn('{0} set', '{0} sets', workCount(e))}{note ? ' · ' + note : ''}</span>
          </span>
        </div>
      })}
    </div>
    <div style={{ height: 12 }} />
    <Button variant="primary" icon={during ? 'check' : 'play'} onClick={apply}>{during ? t('Apply to this session') : t('Start · {0}', summary.split(' · ')[0])}</Button>
    <div className="small dim" style={{ marginTop: 8, textAlign: 'center' }}>{t('Only this session changes. Your routine and history stay as they are.')}</div>
  </>
}

/** `ids`: the routines Start would begin; `during`: fit the running session instead. */
export const sessionFitSheet = ({ ids, during = false, budget } = {}) => {
  if (during) ensureActiveOids()
  return ui().openSheet(close => <FitSheet ids={[].concat(ids || [])} during={during} initial={budget} close={close} />)
}
