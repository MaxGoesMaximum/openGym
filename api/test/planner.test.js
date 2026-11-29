// Setline's planner on the server (planner/index.js): per-profile storage, recompute after a
// workout is saved, corrected or deleted, the weekly review in the profile's timezone, and
// decisions that are safe to retry and refused when stale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPlanner } from '../planner/index.js';
import { upperTemplates } from '../../frontend/src/lib/setline-mode.js';

const T = '2026-11-29';  // a Sunday
const day = n => new Date(Date.parse(T + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
function profile({ rir = null, tz = 'Europe/Amsterdam' } = {}) {
  const [push, pull] = upperTemplates(); push.id = 'push'; pull.id = 'pull';
  const sess = (r, ago, w0) => ({ id: `w-${r.id}-${ago}`, d: day(ago), start: Date.parse(day(ago) + 'T18:00:00Z'), routineId: r.id, routineIds: [r.id], name: r.name,
    entries: r.ex.map((c, k) => ({ id: c.id, rid: r.id, target: { sets: c.sets, reps: c.reps, weight: w0 - k * 10 },
      sets: Array.from({ length: c.sets }, () => ({ w: Math.max(5, w0 - k * 10), r: c.reps, done: true, ...(rir != null ? { rir } : {}) })) })) });
  return { unit: 'kg', reminder: { tz }, routines: [push, pull], workouts: [sess(push, 9, 80), sess(pull, 7, 60), sess(push, 5, 80), sess(pull, 3, 60)],
    setline: { mode: 'upper', priorities: ['shoulders', 'lats'], push: 'push', pull: 'pull', strength: '0025', pins: {}, reviewDay: 0 }, sessionTargets: {} };
}
function setup(states, now = { date: T, hhmm: '19:00', weekday: 0 }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'setline-'));
  const planner = createPlanner({ dataDir, readState: uid => states[uid] ?? null, userNow: () => now, users: () => Object.keys(states).map(id => ({ id })) });
  return { planner, dataDir };
}

test('proposals are stored per profile and never inside the synced document', () => {
  const a = profile({ rir: 0 }), b = { ...profile(), setline: null };
  const before = JSON.stringify(a);
  const { planner, dataDir } = setup({ a, b });
  const ra = planner.current('a'), rb = planner.current('b');
  assert.ok(ra.next && ra.next.rid === 'push');
  assert.equal(rb.next, null, 'a profile outside Upper Body mode gets nothing');
  assert.equal(JSON.stringify(a), before, 'the profile is not written');
  assert.ok(fs.existsSync(path.join(dataDir, 'setline', 'a.json')));
  assert.throws(() => planner.compute('../x', { S: profile() }), /bad uid/, 'a uid never becomes a path outside the folder');
});

test('a decision is safe to retry, and a stale fingerprint is refused with the fresh proposal', () => {
  const S = profile({ rir: 0 });
  const { planner } = setup({ u: S });
  const p = planner.current('u').next;
  const ok = planner.decide('u', { kind: 'next', fingerprint: p.fingerprint, decision: 'approved' });
  assert.equal(ok.status, 200);
  const again = planner.decide('u', { kind: 'next', fingerprint: p.fingerprint, decision: 'approved' });
  assert.equal(again.status, 200);
  assert.equal(again.body.already, true);
  // A corrected workout (fewer reps on the last bench session) moves the data under the proposal.
  S.workouts[2].entries[0].sets[0].r = 2;
  const stale = planner.decide('u', { kind: 'next', fingerprint: 'not-current', decision: 'approved' });
  assert.equal(stale.status, 409);
  assert.ok(stale.body.current && stale.body.current.fingerprint !== p.fingerprint);
  assert.equal(planner.decide('u', { kind: 'nope', fingerprint: 'x', decision: 'approved' }).status, 400);
});

test('a saved, corrected or deleted workout recomputes in the background; an unrelated write does not', async () => {
  const S = profile();
  const { planner } = setup({ u: S });
  const first = planner.current('u');
  const prev = JSON.parse(JSON.stringify(S));
  S.workouts.pop();  // deleted
  planner.onStateWrite('u', prev, S);
  await new Promise(r => setImmediate(r));
  const after = planner.read('u');
  assert.notEqual(after.hash, first.hash);
  assert.equal(after.next.rid, 'pull', 'with the last Pull gone, Pull is next');
  const t0 = after.computedAt;
  const weighIn = { ...S, bodyweight: [{ d: T, w: 80 }] };
  planner.onStateWrite('u', S, weighIn);
  await new Promise(r => setImmediate(r));
  assert.equal(planner.read('u').computedAt, t0);
});

test('the weekly review runs on the review day after 18:00 in the profile’s timezone, once a week', () => {
  const S = profile();
  const early = setup({ u: S }, { date: T, hhmm: '17:59', weekday: 0 });
  early.planner.tick();
  assert.equal(early.planner.read('u').review ?? null, null);
  const { planner } = setup({ u: S }, { date: T, hhmm: '18:05', weekday: 0 });
  planner.tick();
  const r1 = planner.read('u').review;
  assert.ok(r1 && r1.items.length >= 1 && r1.items.length <= 2);
  assert.equal(r1.trigger, 'scheduled');
  const at = r1.at;
  planner.tick();
  assert.equal(planner.read('u').review.at, at, 'not again the same week');
});

test('a profile saved before Setline (no setline key) is left alone', () => {
  const old = { unit: 'kg', routines: [], workouts: [] };
  const { planner } = setup({ o: old });
  planner.tick();
  assert.equal(planner.current('o').next, null);
});
