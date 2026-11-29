// Setline under Progress (Stats): the next session's recommendation, the weekly review, the
// strength lift on its own, and the two priority groups' weekly sets. Every proposal shows what it
// would change and the sessions or sets behind it before anything is approved (lib/setline-client.js).
import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { fmtNum, fmtDate } from '../lib/format.js'
import { useSetlinePlan, decide, decidedOn, refreshPlan } from '../lib/setline-client.js'
import { setlineOf, priorityWeek, PRIORITY_GROUPS } from '../lib/setline-mode.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'
import { setlineSetupSheet } from './SetlineSetup.jsx'

const toast = m => useUI.getState().toast(m)
const rowsText = (rows, unit) => {
  const work = (rows || []).filter(r => !r.warmup)
  if (!work.length) return '–'
  const same = work.every(r => r.w === work[0].w && r.r === work[0].r)
  return same ? `${work.length} × ${fmtNum(work[0].w)} ${unit} × ${work[0].r}` : work.map(r => `${fmtNum(r.w)}×${r.r}`).join(', ')
}
const sayResult = r => {
  if (!r) return
  if (r.status === 'applied') toast(t('Applied. It syncs to your other devices.'))
  else if (r.status === 'already') toast(t('Already applied.'))
  else if (r.status === 'kept') toast(t('Kept the plan.'))
  else toast(t(r.reason || 'Could not apply that.'))
}

function Cites({ cites }) {
  if (!cites?.length) return null
  return <ul className="sl-cites" aria-label={t('Based on')}>
    {cites.map((c, i) => <li key={i}><span className="d">{fmtDate(c.d, true)}</span><span>{c.sets}</span></li>)}
  </ul>
}

export function NextSessionCard({ plan }) {
  const S = useStore(s => s.S)
  const [busy, setBusy] = useState(false)
  const p = plan?.next
  if (!p) return null
  const done = decidedOn(plan, p, null)
  const changed = p.items.filter(x => x.change !== 'same')
  const unavailable = p.items.filter(x => x.unavailable)
  const go = async decision => { setBusy(true); try { sayResult(await decide(p, null, decision)) } finally { setBusy(false) } }
  return <div className="card sl-plan" data-setline-next>
    <div className="sl-eyebrow">{t('Next session')}</div>
    <div className="sl-plan-title">{p.name} · {fmtDate(p.d, true)}</div>
    {p.keep ? <div className="sl-plan-sub">{t('Keep the plan: the progression already has the right numbers.')}</div>
      : <div className="sl-plan-sub">{t('{0} of {1} exercises would change. Nothing changes until you approve.', changed.length, p.items.length)}</div>}
    <div className="sl-diff">
      {(p.keep ? p.items.slice(0, 3) : changed).map(x => <div key={x.id + x.slot} className="sl-diff-row">
        <div className="n">{exerciseNameFor(exOr(x.id))}</div>
        {!p.keep && <div className="v"><s>{rowsText(x.current, S.unit)}</s> <Icon name="chevronRight" /> <b>{rowsText(x.proposed, S.unit)}</b></div>}
        {p.keep && <div className="v">{rowsText(x.current, S.unit)}</div>}
        <div className="why">{x.why}</div>
        <Cites cites={x.cites} />
      </div>)}
      {unavailable.map(x => <div key={'u' + x.id} className="sl-diff-row"><div className="n">{exerciseNameFor(exOr(x.id))}</div><div className="why">{x.why}</div></div>)}
    </div>
    {done ? <div className="sl-plan-sub"><Icon name="check" /> {t('Decided.')}</div>
      : p.keep ? <Button size="sm" variant="tinted" disabled={busy} onClick={() => go('kept')}>{t('OK, keep it')}</Button>
        : <div className="row" style={{ gap: 8 }}>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => go('approved')}>{t('Use for this session')}</Button>
          <Button size="sm" disabled={busy} onClick={() => go('kept')}>{t('Keep plan')}</Button>
        </div>}
  </div>
}

export function WeeklyReviewCard({ plan }) {
  const [busy, setBusy] = useState(false)
  const r = plan?.review
  const go = async (item, decision) => { setBusy(true); try { sayResult(await decide(r, item, decision)) } finally { setBusy(false) } }
  const runNow = async () => { setBusy(true); try { await refreshPlan({ review: true }) } finally { setBusy(false) } }
  return <div className="card sl-plan" data-setline-review>
    <div className="row between"><div className="sl-eyebrow">{t('Weekly review')}</div>
      {plan?.source !== 'local' && <button type="button" className="sl-link" disabled={busy} onClick={runNow}>{t('Review now')}</button>}</div>
    {!r ? <div className="sl-plan-sub">{t('Your review is prepared every week on your review day after 18:00.')}</div> : <>
      <div className="sl-plan-sub">{t('Week of {0}', fmtDate(r.week, true))}</div>
      {r.items.map(item => {
        const done = decidedOn(plan, r, item)
        return <div key={item.id} className="sl-review-item">
          <div className="sl-plan-title small-t">{item.title}</div>
          <div className="why">{item.detail}</div>
          <Cites cites={item.cites} />
          {done ? <div className="sl-plan-sub"><Icon name="check" /> {t('Decided.')}</div>
            : item.kind === 'keep' ? <Button size="sm" variant="tinted" disabled={busy} onClick={() => go(item, 'kept')}>{t('OK, keep it')}</Button>
              : <div className="row" style={{ gap: 8 }}>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => go(item, 'approved')}>{t('Apply')}</Button>
                <Button size="sm" disabled={busy} onClick={() => go(item, 'kept')}>{t('Keep')}</Button>
              </div>}
        </div>
      })}
    </>}
  </div>
}

/** The strength lift on its own: its best set per session and the estimated 1RM line. */
export function StrengthCard({ plan }) {
  const S = useStore(s => s.S)
  const id = setlineOf(S).strength
  const rows = plan?.strength || []
  if (!id) return null
  const name = exerciseNameFor(exOr(id))
  const last = rows.at(-1), first = rows[0]
  const max = Math.max(1, ...rows.map(r => r.e1rm)), min = Math.min(...rows.map(r => r.e1rm), max)
  const pts = rows.map((r, i) => `${rows.length > 1 ? (i / (rows.length - 1)) * 100 : 50},${30 - ((r.e1rm - min) / Math.max(1, max - min)) * 26 - 2}`).join(' ')
  return <div className="card sl-plan" data-setline-strength>
    <div className="sl-eyebrow">{t('Strength')} · {name}</div>
    {last ? <>
      <div className="sl-plan-title">{fmtNum(last.w)} {S.unit} × {last.r}</div>
      <div className="sl-plan-sub">{t('Estimated 1RM {0} {1}', fmtNum(last.e1rm), S.unit)}{first && first !== last ? ' · ' + t('{0} since {1}', (last.e1rm >= first.e1rm ? '+' : '') + fmtNum(Math.round((last.e1rm - first.e1rm) * 10) / 10) + ' ' + S.unit, fmtDate(first.d, true)) : ''}</div>
      {rows.length > 1 && <svg className="sl-spark" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={t('Estimated 1RM over your last {0} sessions', rows.length)}><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>}
    </> : <div className="sl-plan-sub">{t('No sessions of it yet.')}</div>}
  </div>
}

/** The two priority groups' working sets per week, last four weeks, against their range. */
export function PriorityVolumeCard() {
  const S = useStore(s => s.S)
  const today = new Date()
  const weeks = [3, 2, 1, 0].map(k => { const d = new Date(today); d.setDate(d.getDate() - 7 * k); return d.toISOString().slice(0, 10) })
  const rows = priorityWeek(S)
  if (!rows.length) return null
  return <div className="card sl-plan" data-setline-volume>
    <div className="sl-eyebrow">{t('Priority muscles · sets per week')}</div>
    {rows.map(r => {
      const hist = weeks.map(d => priorityWeek(S, d).find(x => x.key === r.key)?.sets || 0)
      const top = Math.max(r.hi, ...hist, 1)
      return <div key={r.key} className="sl-vol">
        <div className="row between"><span>{t(PRIORITY_GROUPS[r.key].label)}</span><span className="dim">{fmtNum(r.sets)} / {r.lo}–{r.hi}</span></div>
        <div className="sl-vol-bars" role="img" aria-label={t('{0}: {1} sets in the last four weeks', t(PRIORITY_GROUPS[r.key].label), hist.map(fmtNum).join(', '))}>
          {hist.map((v, i) => <span key={i} style={{ height: `${Math.max(4, (v / top) * 100)}%` }} className={v >= r.lo ? 'in' : ''} />)}
          <i style={{ bottom: `${(r.lo / top) * 100}%` }} />
        </div>
      </div>
    })}
  </div>
}

export default function SetlineProgress() {
  const plan = useSetlinePlan()
  const S = useStore(s => s.S)
  const c = setlineOf(S)
  return <>
    <div className="row between sl-setup-line">
      <span className="small dim">{t('Upper Body')} · {c.priorities.map(k => t(PRIORITY_GROUPS[k].label)).join(' + ')}</span>
      <button type="button" className="sl-link" onClick={setlineSetupSheet}>{t('Edit')}</button>
    </div>
    <NextSessionCard plan={plan} />
    <WeeklyReviewCard plan={plan} />
    <StrengthCard plan={plan} />
    <PriorityVolumeCard />
    {plan.source === 'cache' && <div className="small dim" style={{ textAlign: 'center', margin: '-4px 0 12px' }}>{t('Offline: showing the last plan from your server.')}</div>}
  </>
}
