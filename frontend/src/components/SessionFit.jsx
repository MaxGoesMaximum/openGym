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
import { fitSession, restoreSession, applyFit, fitSummary, estimateSec, BUDGETS } from '../lib/session-fit.js'
import { isWarmupRow } from '../lib/workout-model.js'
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
  const st = St()
  if (!st.active) return
  const curKey = st.active.entries[st.active.cur]?.fk || st.active.entries[st.active.cur]?.id
  const tm = ui().timer
  const restKey = tm?.forIdx != null ? (st.active.entries[tm.forIdx]?.fk || st.active.entries[tm.forIdx]?.id) : null
  ui().stopWork()
  useStore.getState().update(s => {
    if (prioKeys) s.active.entries.forEach((e, i) => { if (prioKeys.has(keyOf(e, i))) e.prio = true; else delete e.prio })
    applyFit(s.active, budget, fitOpts(s))
    const find = k => s.active.entries.findIndex(e => (e.fk || e.id) === k)
    const at = curKey != null ? find(curKey) : -1
    s.active.cur = at >= 0 ? at : Math.max(0, s.active.entries.findIndex(e => e.sets?.some(x => !x.done)))
    s.active.fitChecked = true
  }, true)
  if (tm && restKey != null) {
    const A = St().active
    const forIdx = A.entries.findIndex(e => (e.fk || e.id) === restKey)
    useUI.setState({ timer: forIdx >= 0 ? { ...tm, forIdx } : (({ forIdx: _f, forSet: _s, ...kept }) => kept)(tm) })
  }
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
    if (during) return new Set(base.map((e, i) => (e.prio ? keyOf(e, i) : null)).filter(Boolean))
    const saved = readPendingFit()
    if (saved && sameIds(saved.ids, ids)) return new Set(base.map((e, i) => (saved.prio?.includes(e.id) ? keyOf(e, i) : null)).filter(Boolean))
    // A first guess: the first exercise of the session, usually the main lift.
    return new Set(base.length ? [keyOf(base[0], 0)] : [])
  })
  // Each exercise carries its key into the fit, so the list below can tell what happened to it.
  const marked = useMemo(() => base.map((e, i) => ({ ...e, fk: keyOf(e, i), prio: prio.has(keyOf(e, i)) })), [base, prio])
  const opts = fitOpts(st)
  const full = estimateSec(marked, opts)
  const result = budget > 0 ? fitSession(marked, { ...opts, budgetMin: budget }) : null
  const after = result ? new Map(result.entries.map(e => [e.fk, e])) : null
  const toggle = k => setPrio(cur => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n })

  const apply = () => {
    close()
    if (during) { applyFitNow(budget, prio); return }
    writePendingFit({ ids: [].concat(ids || []), budget, prio: base.filter((e, i) => prio.has(keyOf(e, i))).map(e => e.id), d: todayISO() })
    startOrPreview(ids)
  }

  const summary = result ? fitSummary(result, { t, tn }) : `~${Math.max(1, Math.round(full / 60))} min · ${tn('{0} exercise', '{0} exercises', base.length)}`
  return <>
    <h3>{during ? t('Time left') : t('How much time do you have?')}</h3>
    <div className="sl-fit" role="group" aria-label={t('Session length')}>
      {BUDGETS.map(b => <button key={b} type="button" aria-pressed={budget === b} onClick={() => setBudget(b)}>{t('{0} min', b)}</button>)}
      <button type="button" aria-pressed={!(budget > 0)} onClick={() => setBudget(null)}>{t('Full')}</button>
    </div>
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
export const sessionFitSheet = ({ ids, during = false, budget } = {}) =>
  ui().openSheet(close => <FitSheet ids={[].concat(ids || [])} during={during} initial={budget} close={close} />)
