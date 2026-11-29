// @vitest-environment happy-dom
// Coach advice on the finish screen: asked once per workout, never over a waiting proposal, and
// the answer (score, summary, next time) shown when the job is done.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const m = vi.hoisted(() => ({ gate: true, status: {}, poll: {}, requested: [], pushed: 0, declined: false }))
vi.mock('../lib/use-coach-gate.js', () => ({ useCoachGate: () => ({ known: true, ok: m.gate }) }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => ({ user: { id: 'u1' }, pushState: async () => { m.pushed++ } }) } }))
vi.mock('../lib/coach-api.js', () => ({
  coachStatus: async () => m.status,
  requestDebrief: async id => {
    if (m.declined) throw Object.assign(new Error('no'), { code: 'declined' })
    m.requested.push(id); return { job: { id: 'job1' } }
  },
  useCoachStatus: () => m.poll,
  jobErrorText: cls => `error:${cls}`,
  isDeclined: e => e?.code === 'declined',
  settleAwaited: () => {},
}))

const { default: SetlineDebriefCard, debriefMode } = await import('./SetlineDebrief.jsx')

let host, root
const W = { id: 'w1', name: 'Push' }
const mount = async (st = { setline: { mode: 'upper' } }) => {
  await act(async () => { root.render(<SetlineDebriefCard st={st} w={W} onOpen={() => {}} />) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
beforeEach(() => {
  localStorage.clear()
  Object.assign(m, { gate: true, status: {}, poll: {}, requested: [], pushed: 0, declined: false })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('debriefMode', () => {
  it('asks on its own once per workout, then offers a button', () => {
    expect(debriefMode({}, W, true, [])).toBe('auto')
    expect(debriefMode({}, W, true, ['w1'])).toBe('manual')
    expect(debriefMode({ setline: { debrief: false } }, W, true, [])).toBe('manual')
    expect(debriefMode({}, W, false, [])).toBe(null)
  })
})

describe('the card', () => {
  it('syncs the workout, asks for a debrief, and shows the answer', async () => {
    await mount()
    expect(m.pushed).toBe(1)
    expect(m.requested).toEqual(['w1'])
    expect(host.textContent).toContain('Reading this session')
    m.poll = { pending: { id: 'job1', kind: 'debrief', score: 8, summary: 'Strong pressing day.', nextTime: ['Add 2.5 kg to the bench.'] } }
    await mount()
    expect(host.textContent).toContain('8/10')
    expect(host.textContent).toContain('Strong pressing day.')
    expect(host.textContent).toContain('Add 2.5 kg to the bench.')
  })

  it('does not ask again for the same workout', async () => {
    await mount()
    act(() => root.unmount()); root = createRoot(host)
    await mount()
    expect(m.requested).toEqual(['w1'])
    expect(host.textContent).toContain('Ask the Coach')
  })

  it('never replaces a waiting plan or suggestions', async () => {
    m.status = { pending: { id: 'p1', kind: 'review' } }
    await mount()
    expect(m.requested).toEqual([])
    expect(host.textContent).toContain('Open the Coach')
  })

  it('shows a failed job in plain words', async () => {
    await mount()
    m.poll = { job: null, last: { id: 'job1', outcome: 'failed', errorClass: 'cap' } }
    await mount()
    expect(host.textContent).toContain('error:cap')
    expect(host.textContent).toContain('Try again')
  })

  it('says nothing when the person declines sharing, or there is no Coach', async () => {
    m.declined = true
    await mount()
    expect(host.textContent).toBe('')
    act(() => root.unmount()); root = createRoot(host); localStorage.clear()
    m.gate = false
    await mount()
    expect(host.textContent).toBe('')
  })
})
