/**
 * Per-week reps and lighter-week weights on the server (docs/contracts/plan-week-values.md §1–§4,
 * #1003): the plan's new fields stored and checked, omit-keeps and revision, and the connector's
 * week reps and lighter flag. Synthetic plans.
 */
import { randomUUID } from 'node:crypto';

import { PRESETS } from '../../src/shared/gym';
import { TYPES } from '../helpers/fixtures';
import { BOTH, callTool, issueGrant, okOf, q, seedUser } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const PLAN = 'api::training-plan.training-plan';
const GYM = 'api::gym.gym';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const lift = (key: string, exerciseId: string, over: Record<string, unknown> = {}) => ({ key, exerciseId, sets: 3, optionalSets: 0, repMin: 3, repMax: 5, restSec: 120, warmup: false, progression: 'double', startWeight: null, note: null, ...over });
const BLOCKS = [{ fromWeek: 1, repMin: 5, repMax: 8 }, { fromWeek: 5, repMin: 4, repMax: 6 }];
const DAYS = [{ key: 'a', name: 'Strength day', lifts: [lift('a-1', 'leg-press', { repsByWeek: BLOCKS, lighterLoadPct: 85 }), lift('a-2', 'seated-row', { repMin: 8, repMax: 10 })], warmupMin: 5, finisherMin: 0 }];
const input = (over: Record<string, unknown> = {}) => ({ clientId: randomUUID(), name: 'Block plan', source: 'scratch', templateId: null, weeks: 8, days: DAYS, weekdays: null, lighterWeeks: [4, 8], weekSets: [], lighterLoadPct: 90, active: false, ...over });

describe('the plan fields (§1–§3)', () => {
  it('a create stores them; a bad one is a 400 at its path', async () => {
    const u = await seedUser('Bea Blocks');
    const res = await request().post('/api/training-plans').set(as(u.token)).send({ data: input() });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ lighterLoadPct: 90, revision: 1 });
    expect(res.body.data.days[0].lifts[0]).toMatchObject({ repsByWeek: BLOCKS, lighterLoadPct: 85 });
    const bad = await request().post('/api/training-plans').set(as(u.token)).send({ data: input({ lighterLoadPct: 99 }) });
    expect(bad.status).toBe(400);
    const past = await request().post('/api/training-plans').set(as(u.token)).send({ data: input({ weeks: 4, lighterWeeks: [4] }) });
    expect(past.status).toBe(400);
    expect((past.body.error.details.issues as Array<{ path: Array<string | number> }>).map((i) => i.path.join('.'))).toContain('days.0.lifts.0.repsByWeek.1.fromWeek');
  });

  it('a PUT that leaves lighterLoadPct out keeps it; changing it bumps the revision; null clears it', async () => {
    const u = await seedUser('Rex Revision');
    const { body } = await request().post('/api/training-plans').set(as(u.token)).send({ data: input() });
    const id = body.data.documentId;
    const renamed = await request().put(`/api/training-plans/${id}`).set(as(u.token)).send({ data: { name: 'Renamed' } });
    expect(renamed.body.data).toMatchObject({ lighterLoadPct: 90, revision: 1 });
    const changed = await request().put(`/api/training-plans/${id}`).set(as(u.token)).send({ data: { lighterLoadPct: 85 } });
    expect(changed.body.data).toMatchObject({ lighterLoadPct: 85, revision: 2 });
    const cleared = await request().put(`/api/training-plans/${id}`).set(as(u.token)).send({ data: { lighterLoadPct: null } });
    expect(cleared.body.data).toMatchObject({ lighterLoadPct: null, revision: 3 });
  });
});

describe('the connector (§4)', () => {
  async function withPlan(name: string, over: Record<string, unknown> = {}) {
    const u = await seedUser(name);
    await q(PLAN).create({ data: { owner: u.id, ...input(over), active: true, revision: 1 } });
    await q(GYM).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Gym', isDefault: true, preset: 'big-box', equipment: PRESETS['big-box'] } });
    return { u, g: await issueGrant(u, { gym: 'read' }, BOTH) };
  }

  it('get_gym reports the week’s reps: the first block in week 1', async () => {
    const { g } = await withPlan('Wren Weekone');
    const lifts = okOf(await callTool(g.raw, 'get_gym', {})).activePlan.nextDay.lifts as Array<{ exercise: string; repMin: number; repMax: number }>;
    expect(lifts.map((l) => [l.exercise, l.repMin, l.repMax])).toEqual([
      ['leg-press', 5, 8],
      ['seated-row', 8, 10],
    ]);
  });

  it('get_next_session marks a scheduled lighter week, and only then', async () => {
    // A one-week plan whose only week is lighter: the next session is in it
    const { g } = await withPlan('Lena Lighter', { weeks: 1, lighterWeeks: [1], days: [{ ...DAYS[0], lifts: [lift('a-1', 'leg-press', { lighterLoadPct: 85 })] }] });
    const next = okOf(await callTool(g.raw, 'get_next_session', {}));
    expect(next.exercises[0]).toMatchObject({ exercise: 'leg-press', lighter: true });
    const { g: g2 } = await withPlan('Nils Normal', { weeks: 1, lighterWeeks: [], days: [{ ...DAYS[0], lifts: [lift('a-1', 'leg-press')] }] });
    expect(okOf(await callTool(g2.raw, 'get_next_session', {})).exercises[0].lighter).toBeUndefined();
  });

  it('a lighter week never takes a barbell lift below the empty bar (§2, #1155)', async () => {
    const session = TYPES.find((t) => t.name === 'workout-session')!;
    // A one-week lighter plan, 70%: a barbell deadlift and a dumbbell RDL (no bar), lb, inc 5
    const lifts = [lift('a-1', 'barbell-deadlift', { lighterLoadPct: 70 }), lift('a-2', 'db-rdl', { lighterLoadPct: 70 })];
    const hintsAt = async (name: string, W: number) => {
      const { u, g } = await withPlan(name, { weeks: 1, lighterWeeks: [1], days: [{ ...DAYS[0], lifts }] });
      // 4 reps in a 3–5 range: today's hint holds W
      const sets = ['barbell-deadlift', 'db-rdl'].flatMap((exerciseId) => [0, 1].map((setIndex) => ({ exerciseId, swapId: null, setIndex, warmup: false, weight: W, unit: 'lb', reps: 4, done: true })));
      const posted = await request().post(session.path).set(as(u.token)).send({ data: { ...session.input(), localDate: '2026-08-03', startedAt: '2026-08-03T17:00:00.000Z', sequenceNo: 1, planWeek: 1, sets, cardio: [] } });
      expect(posted.status).toBe(201);
      const next = okOf(await callTool(g.raw, 'get_next_session', {})) as { exercises: Array<{ exercise: string; hint: Record<string, unknown> | null }> };
      return Object.fromEntries(next.exercises.map((e) => [e.exercise, e.hint]));
    };
    // W 55: 35 by the steps, raised to the 45 lb bar; the dumbbell lift has no bar
    const at55 = await hintsAt('Dara Deadlift', 55);
    expect(at55['barbell-deadlift']).toMatchObject({ type: 'lighter', nextWeight: 45, unit: 'lb' });
    expect(at55['db-rdl']).toMatchObject({ type: 'lighter', nextWeight: 35, unit: 'lb' });
    // W 45, the bar itself: no drop, the weight held
    const at45 = await hintsAt('Ezra Emptybar', 45);
    expect(at45['barbell-deadlift']).toMatchObject({ type: 'hold', nextWeight: 45, unit: 'lb' });
  });
});
