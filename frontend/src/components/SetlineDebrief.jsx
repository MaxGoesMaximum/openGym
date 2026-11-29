// Coach advice on the finish screen. After a workout is saved, Setline asks the AI Coach set up on
// the server (ChatGPT plan, an OpenAI key or any other provider, docs/AI_COACH.md) for a debrief
// of that session: the same `debrief` job as "Review my last workout" in the Coach chat. The card
// shows the score, the summary and the first "next time" point; the full card is in the Coach.
//
// It asks once per workout, only when the Coach is available, the person agreed to it, and no
// other proposal (a plan, suggestions) is waiting: a debrief must never replace one of those.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { useCoachGate } from '../lib/use-coach-gate.js'
import { coachStatus, requestDebrief, useCoachStatus, jobErrorText, isDeclined, settleAwaited } from '../lib/coach-api.js'
import { setlineOf } from '../lib/setline-mode.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

const ASKED_KEY = 'setline_debrief_asked'
const askedIds = () => { try { return JSON.parse(localStorage.getItem(ASKED_KEY) || '[]') } catch { return [] } }
const markAsked = id => { try { localStorage.setItem(ASKED_KEY, JSON.stringify([...askedIds().filter(x => x !== id), id].slice(-30))) } catch { /* private mode */ } }

/** What the finish screen should do: 'auto' asks now, 'manual' offers a button, null shows nothing. */
export function debriefMode(st, w, gateOk, asked) {
  if (!gateOk || !w?.id) return null
  if (!setlineOf(st).debrief) return 'manual'
  return asked.includes(w.id) ? 'manual' : 'auto'
}

export default function SetlineDebriefCard({ st, w, onOpen }) {
  const gate = useCoachGate()
  const [phase, setPhase] = useState('idle')   // idle · asking · thinking · ready · failed · waiting · hidden
  const [jobId, setJobId] = useState(null)
  const [error, setError] = useState('')
  const status = useCoachStatus(phase === 'thinking')
  const mode = debriefMode(st, w, gate.ok, askedIds())

  const ask = async () => {
    setPhase('asking'); setError('')
    try {
      const s = await coachStatus()
      if (s?.job) { setPhase('waiting'); return }
      if (s?.pending && s.pending.kind !== 'debrief') { setPhase('waiting'); return }
      markAsked(w.id)
      // The server reads the workout from the synced profile: send it first.
      const store = useStore.getState()
      if (store.user) await store.pushState?.()
      const r = await requestDebrief(w.id)
      setJobId(r?.job?.id || null)
      setPhase(r?.job?.id ? 'thinking' : 'failed')
    } catch (e) {
      if (isDeclined(e)) { setPhase('hidden'); return }
      setError(e?.message || t('Could not reach the Coach.'))
      setPhase('failed')
    }
  }

  useEffect(() => {
    if (mode === 'auto' && phase === 'idle') ask()
  }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== 'thinking' || !jobId) return
    if (status.pending?.id === jobId) { settleAwaited(jobId); setPhase('ready'); return }
    const last = status.last
    if (last?.id === jobId && !status.job) {
      settleAwaited(jobId)
      if (last.outcome === 'failed') { setError(jobErrorText(last.errorClass, null, last.message)); setPhase('failed') }
      else if (last.outcome === 'nochange') setPhase('hidden')
    }
  }, [phase, jobId, status.pending, status.last, status.job])

  if (!mode || phase === 'hidden') return null
  const p = phase === 'ready' ? status.pending : null
  const score = Number.isFinite(p?.score) ? Math.max(1, Math.min(10, p.score)) : null
  const next = p?.nextTime?.[0]

  return <div className="card sl-plan sl-debrief" data-setline-debrief style={{ textAlign: 'start' }}>
    <div className="row between">
      <div className="sl-eyebrow">{t('Coach')}</div>
      {score != null && <div className="sl-debrief-score">{score}<small>/10</small></div>}
    </div>
    {phase === 'idle' && <>
      <div className="sl-plan-sub">{t('Get advice on this session from your AI Coach.')}</div>
      <Button size="sm" variant="tinted" icon="sparkles" onClick={ask}>{t('Ask the Coach')}</Button>
    </>}
    {(phase === 'asking' || phase === 'thinking') && <div className="sl-plan-sub sl-debrief-wait" role="status">{t('Reading this session…')}</div>}
    {phase === 'waiting' && <>
      <div className="sl-plan-sub">{t('The Coach has something else open for you first.')}</div>
      <Button size="sm" variant="tinted" onClick={onOpen}>{t('Open the Coach')}</Button>
    </>}
    {phase === 'failed' && <>
      <div className="sl-plan-sub">{error || t('Could not reach the Coach.')}</div>
      <Button size="sm" onClick={ask}>{t('Try again')}</Button>
    </>}
    {p && <>
      {!!p.summary && <div className="sl-debrief-sum">{p.summary}</div>}
      {next && <div className="sl-debrief-next"><Icon name="arrowUp" /><span><b>{t('Next time')}:</b> {next}</span></div>}
      <Button size="sm" variant="tinted" onClick={onOpen}>{t('Read the full debrief')}</Button>
    </>}
  </div>
}
