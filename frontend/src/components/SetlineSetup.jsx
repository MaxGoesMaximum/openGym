// Setline's Upper Body setup (lib/setline-mode.js): the mode, two priority muscle groups, an
// optional strength lift, which routines are Push and Pull, and the exercises pinned in each.
// Saving writes `S.setline` and, in Upper Body mode, the Push → Pull rotation (lib/rotation.js).
// "Other training" leaves the plan and the rotation as they are: openGym as usual.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import { exOr, EXIDX } from '../lib/exercises.js'
import { modeOf } from '../lib/history.js'
import { saveRotation, rotationIds } from '../lib/rotation.js'
import { setlineOf, PRIORITY_GROUPS, PRIORITY_KEYS, DEFAULT_PRIORITIES, BENCH, upperTemplates } from '../lib/setline-mode.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

const ui = () => useUI.getState()

function Setup({ close }) {
  const S = useStore(s => s.S)
  const cur = setlineOf(S)
  const [mode, setMode] = useState(cur.mode || 'upper')
  const [prios, setPrios] = useState(cur.priorities.length ? cur.priorities : DEFAULT_PRIORITIES)
  const guess = name => (S.routines || []).find(r => new RegExp(name, 'i').test(r.name))?.id || null
  const [push, setPush] = useState(cur.push || guess('push'))
  const [pull, setPull] = useState(cur.pull || guess('pull'))
  const [strength, setStrength] = useState(cur.strength ?? ((S.routines || []).some(r => r.ex?.some(e => e.id === BENCH)) ? BENCH : null))
  const [pins, setPins] = useState(cur.pins)
  const [debrief, setDebrief] = useState(cur.debrief)
  const routines = S.routines || []
  const byId = id => routines.find(r => r.id === id)
  const lifts = useMemo(() => {
    const ids = [...new Set([push, pull].map(byId).filter(Boolean).flatMap(r => r.ex.map(e => e.id)))]
    return ids.filter(id => modeOf({ id }) === 'reps').slice(0, 6)
  }, [push, pull, routines]) // eslint-disable-line react-hooks/exhaustive-deps

  const togglePrio = k => setPrios(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k].slice(-2))
  const togglePin = (rid, id) => setPins(p => {
    const list = p[rid] || []
    return { ...p, [rid]: list.includes(id) ? list.filter(x => x !== id) : [...list, id] }
  })
  const makeTemplates = () => {
    const [p, q] = upperTemplates(id => !!EXIDX[id])
    useStore.getState().update(s => { s.routines = [...(s.routines || []), p, q] })
    setPush(p.id); setPull(q.id)
    // The bench and the first pull pinned, so a short day keeps the lifts that matter most.
    setPins(cur0 => ({ ...cur0, [p.id]: [BENCH], [q.id]: [q.ex[0]?.id].filter(Boolean) }))
    setStrength(BENCH)
  }
  const ready = mode !== 'upper' || (prios.length === 2 && push && pull && push !== pull)
  const save = () => {
    if (!ready) return
    useStore.getState().update(s => {
      const next = { ...(s.setline || {}), mode: mode === 'upper' ? 'upper' : null, priorities: prios, strength, push, pull, pins, debrief }
      s.setline = next
      if (mode === 'upper') {
        const seq = [push, pull]
        if (rotationIds(s).join('|') !== seq.join('|')) saveRotation(s, seq, 'Push → Pull')
        s.scheduleMode = 'rotation'
      }
    })
    close()
    ui().toast(mode === 'upper' ? t('Upper Body is set up: Push → Pull') : t('Back to openGym as usual'))
  }

  return <>
    <h3>{t('Training goal')}</h3>
    <div className="sl-fit sl-two" role="radiogroup" aria-label={t('Mode')}>
      <button type="button" role="radio" aria-checked={mode === 'upper'} aria-pressed={mode === 'upper'} onClick={() => setMode('upper')}>{t('Upper Body')}</button>
      <button type="button" role="radio" aria-checked={mode !== 'upper'} aria-pressed={mode !== 'upper'} onClick={() => setMode(null)}>{t('Other training')}</button>
    </div>
    <div className="small dim" style={{ margin: '8px 0 14px' }}>{mode === 'upper'
      ? t('Look bigger: shoulders, lats, chest and arms, on a Push → Pull rotation.')
      : t('Every openGym plan and style, as usual. Your Upper Body choices are kept for later.')}</div>
    {mode === 'upper' && <>
      <h4 className="sec">{t('Prioritise two')}</h4>
      <div className="sl-chips" role="group" aria-label={t('Priority muscles')}>
        {PRIORITY_KEYS.map(k => <button key={k} type="button" aria-pressed={prios.includes(k)} onClick={() => togglePrio(k)}>
          {prios.includes(k) && <Icon name="check" />}{t(PRIORITY_GROUPS[k].label)}</button>)}
      </div>
      <h4 className="sec">{t('Push and Pull')}</h4>
      {routines.length < 2 || !push || !pull ? <Button icon="plus" onClick={makeTemplates}>{t('Create Push and Pull for me')}</Button> : null}
      {routines.length >= 1 && <div className="sl-pair">
        {[['Push', push, setPush], ['Pull', pull, setPull]].map(([label, val, set]) => <label key={label}>
          <span>{t(label)}</span>
          <select value={val || ''} onChange={e => set(e.target.value || null)} aria-label={t(label)}>
            <option value="">{t('Choose a routine')}</option>
            {routines.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>)}
      </div>}
      {lifts.length > 0 && <>
        <h4 className="sec">{t('Strength lift (optional)')}</h4>
        <div className="sl-chips" role="radiogroup" aria-label={t('Strength lift')}>
          <button type="button" aria-pressed={!strength} onClick={() => setStrength(null)}>{t('None')}</button>
          {lifts.map(id => <button key={id} type="button" aria-pressed={strength === id} onClick={() => setStrength(id)}>{exerciseNameFor(exOr(id))}</button>)}
        </div>
      </>}
      {[push, pull].map(byId).filter(Boolean).map(r => <div key={r.id}>
        <h4 className="sec">{t('Pinned in {0}', r.name)}</h4>
        <div className="list sl-fit-list">
          {r.ex.map((e, i) => {
            const on = (pins[r.id] || []).includes(e.id)
            const name = exerciseNameFor(exOr(e.id))
            return <div key={e.id + i} className="lrow">
              <button type="button" className="sl-pin" aria-pressed={on} aria-label={on ? t('Pinned: {0}', name) : t('Pin {0}', name)} onClick={() => togglePin(r.id, e.id)}><Icon name="pin" /></button>
              <span className="lrow-m"><span className="lrow-t">{name}</span><span className="lrow-s">{on ? t('Kept whole when you shorten a session') : t('May be shortened')}</span></span>
            </div>
          })}
        </div>
      </div>)}
    </>}
    <h4 className="sec">{t('After every workout')}</h4>
    <div className="sl-fit sl-two" role="radiogroup" aria-label={t('Coach advice after every workout')}>
      <button type="button" role="radio" aria-checked={debrief} aria-pressed={debrief} onClick={() => setDebrief(true)}>{t('Coach advice')}</button>
      <button type="button" role="radio" aria-checked={!debrief} aria-pressed={!debrief} onClick={() => setDebrief(false)}>{t('Off')}</button>
    </div>
    <div className="small dim" style={{ margin: '8px 0 0' }}>{t('Your finished session goes to the AI Coach set up on your server (for example ChatGPT), and its advice shows on the finish screen.')}</div>
    <div style={{ height: 12 }} />
    <Button variant="primary" disabled={!ready} onClick={save}>{t('Save')}</Button>
    {mode === 'upper' && !ready && <div className="small dim" style={{ marginTop: 8, textAlign: 'center' }}>{t('Pick two muscle groups and a Push and a Pull routine.')}</div>}
  </>
}

export const setlineSetupSheet = () => ui().openSheet(close => <Setup close={close} />)
