// Setline's planner on the server (SETLINE.md). Deterministic: no AI, no credentials, no network.
//
//   - After a workout is saved, corrected or deleted (any PUT /api/data that changes what the plan
//     reads), the next eligible session's recommendation is recalculated in the background.
//   - Once a week, on the profile's review day after 18:00 in the profile's own timezone (the
//     reminder's `tz`, as the Coach's scheduled reviews use), the weekly review is prepared.
//   - Proposals are stored per profile, under DATA_DIR/setline/<uid>.json, never inside the synced
//     profile: the planner proposes, the app applies (frontend lib/setline-planner.js
//     applySetlineProposal), the way the Coach's proposals are applied on the client.
//   - A decision names the fingerprint it was shown. A fingerprint that is no longer current (the
//     data moved since) is refused with the fresh proposal; the same decision twice is answered as
//     already made. Workouts in progress and completed logs are never written by this module.
//
// The numbers come from frontend/src/lib/setline-planner.js, the same file the app runs, which
// reuses openGym's progression rules, muscle targets and gym inventory. The Docker image carries
// frontend/src for that (api/Dockerfile).
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../durable.js';
import { planNext, weeklyReview, fingerprint, strengthTrend } from '../../frontend/src/lib/setline-planner.js';
import { setlineOf } from '../../frontend/src/lib/setline-mode.js';

const TICK_MS = 60000;
const REVIEW_AFTER = '18:00';
const SAFE_UID = /^[A-Za-z0-9_-]{1,80}$/;

// What the plan reads. A write that changes none of it (a weigh-in, a setting) recomputes nothing.
const RELEVANT = ['workouts', 'routines', 'setline', 'unit', 'activeEquipId', 'equipProfiles', 'plates', 'dumbbells', 'stackWeights', 'muscleTargets', 'exWeights', 'weekStart', 'startFrom'];
export const dataHash = S => fingerprint(RELEVANT.map(k => S?.[k] ?? null));

const weekStartOf = iso => {
  const d = new Date(Date.parse(iso + 'T12:00:00Z'));
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
};

export function createPlanner({ dataDir, readState, userNow, users = () => [] }) {
  const dir = path.join(dataDir, 'setline');
  const fileOf = uid => {
    if (!SAFE_UID.test(String(uid))) throw new Error('bad uid');
    return path.join(dir, uid + '.json');
  };
  const read = uid => {
    try { return JSON.parse(fs.readFileSync(fileOf(uid), 'utf8')); } catch { return { next: null, review: null, decisions: {}, hash: null }; }
  };
  const write = (uid, rec) => {
    fs.mkdirSync(dir, { recursive: true });
    atomicWrite(fileOf(uid), JSON.stringify(rec), 0o600);
  };
  const todayOf = S => userNow(S?.reminder?.tz || 'UTC')?.date || new Date().toISOString().slice(0, 10);

  /**
   * Recompute what the profile's data supports now. A proposal whose fingerprint did not change
   * keeps its `at` (so a newer edit of its target can be told apart); one that did is replaced, and
   * the old fingerprint can no longer be approved. A review is refreshed when its data moved.
   */
  function compute(uid, { review = false, S = readState(uid) } = {}) {
    const rec = read(uid);
    if (!S || setlineOf(S).mode !== 'upper') {
      const out = { ...rec, next: null, hash: S ? dataHash(S) : null, computedAt: Date.now() };
      write(uid, out);
      return out;
    }
    const today = todayOf(S);
    const next = planNext(S, { today });
    const keepAt = rec.next && next && rec.next.fingerprint === next.fingerprint ? rec.next.at : Date.now();
    let rv = rec.review;
    if (review || (rv && rv.week === weekStartOf(today))) {
      const fresh = weeklyReview(S, { today });
      rv = fresh ? { ...fresh, at: rv && rv.fingerprint === fresh.fingerprint ? rv.at : Date.now(), trigger: review ? review : rv?.trigger || 'refresh' } : null;
    }
    const out = {
      ...rec,
      next: next ? { ...next, at: keepAt } : null,
      review: rv || null,
      strength: strengthTrend(S),
      hash: dataHash(S),
      computedAt: Date.now(),
    };
    write(uid, out);
    return out;
  }

  /** Current: recomputed first when the profile changed since the stored one. */
  function current(uid) {
    const S = readState(uid);
    const rec = read(uid);
    if (!S) return rec;
    return rec.hash === dataHash(S) ? rec : compute(uid, { S });
  }

  // After every successful write of a profile (server.js commitState): only when what the plan
  // reads changed, and never inside the request.
  const pending = new Set();
  function onStateWrite(uid, prev, next) {
    try {
      if (!next || setlineOf(next).mode !== 'upper') return;
      if (prev && dataHash(prev) === dataHash(next)) return;
      if (pending.has(uid)) return;
      pending.add(uid);
      setImmediate(() => {
        pending.delete(uid);
        try { compute(uid); } catch (e) { console.error('setline planner', uid, e.message); }
      });
    } catch (e) { console.error('setline planner onStateWrite', e.message); }
  }

  /** Record a decision on a proposal. Fresh only: a stale fingerprint gets the current proposal back. */
  function decide(uid, { kind, fingerprint: fp, item, decision }) {
    if (!['next', 'review'].includes(kind) || typeof fp !== 'string' || !['approved', 'kept', 'dismissed'].includes(decision)) {
      return { status: 400, body: { error: 'invalid decision' } };
    }
    const rec = current(uid);
    const prop = rec[kind];
    const key = kind + ':' + fp + (item ? ':' + item : '');
    if (rec.decisions?.[key]) return { status: 200, body: { ok: true, already: true, decision: rec.decisions[key].decision } };
    if (!prop || prop.fingerprint !== fp) return { status: 409, body: { error: 'stale', current: prop || null } };
    if (kind === 'review' && item && !prop.items.some(x => x.id === item)) return { status: 409, body: { error: 'stale', current: prop } };
    const decisions = { ...(rec.decisions || {}), [key]: { decision, at: Date.now() } };
    // Old decisions go once there are many: their proposals are long gone.
    const keys = Object.keys(decisions);
    if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete decisions[k];
    write(uid, { ...rec, decisions });
    return { status: 200, body: { ok: true, decision } };
  }

  // The weekly review, on the review day after 18:00 in the profile's timezone, once per week.
  function tick() {
    for (const user of users()) {
      try {
        const S = readState(user.id);
        if (!S || setlineOf(S).mode !== 'upper') continue;
        const now = userNow(S.reminder?.tz || 'UTC');
        if (!now || now.weekday !== setlineOf(S).reviewDay || now.hhmm < REVIEW_AFTER) continue;
        const rec = read(user.id);
        if (rec.review?.week === weekStartOf(now.date)) continue;
        compute(user.id, { review: 'scheduled', S });
        console.log('setline: weekly review prepared for', user.id);
      } catch (e) { console.error('setline review tick', user.id, e.message); }
    }
  }
  function start() {
    const timer = setInterval(tick, TICK_MS);
    timer.unref?.();
    return timer;
  }

  function routes({ json, readBody, readSession }) {
    const who = req => { const u = readSession(req); return u && SAFE_UID.test(String(u.id)) ? u : null; };
    return {
      'GET /api/setline/plan': async (req, res) => {
        const user = who(req);
        if (!user) return json(res, 401, { error: 'not signed in' });
        const rec = current(user.id);
        json(res, 200, { next: rec.next || null, review: rec.review || null, strength: rec.strength || [], decisions: rec.decisions || {}, computedAt: rec.computedAt || null });
      },
      'POST /api/setline/review': async (req, res) => {
        const user = who(req);
        if (!user) return json(res, 401, { error: 'not signed in' });
        const rec = compute(user.id, { review: 'manual' });
        json(res, 200, { review: rec.review || null });
      },
      'POST /api/setline/decide': async (req, res) => {
        const user = who(req);
        if (!user) return json(res, 401, { error: 'not signed in' });
        const body = await readBody(req);
        const out = decide(user.id, body || {});
        json(res, out.status, out.body);
      },
    };
  }

  return { compute, current, decide, onStateWrite, tick, start, routes, read };
}
