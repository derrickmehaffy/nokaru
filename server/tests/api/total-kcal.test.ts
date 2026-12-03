/**
 * totalKcal on ActivityEnrichment (docs/contracts/activity.md §2, §6; Research #496): total energy
 * over a workout's window, including resting, only when there's no activeKcal. Security on #511:
 * never with activeKcal (400, on full writes and cardioEnrichment patches alike), and null on every
 * connector read without health_connect.
 */
import { ActivityEnrichment } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { WRITE_ALL, callTool, issueGrant, listTools, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const activity = TYPES.find((t) => t.name === 'activity-session')!;
const session = TYPES.find((t) => t.name === 'workout-session')!;
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const NEW = 'draft-B-areas-2026-12-01';
const READ_ALL = { ...WRITE_ALL, meals: 'read', weights: 'read', days_off: 'read' };
const READ_AT = '2026-11-28T15:10:00.000Z';
const TOTAL = { avgHr: 118, maxHr: 151, activeKcal: null, totalKcal: 418.5, distanceM: null, from: ['com.huami.watch.hmwatchmanager'], readAt: READ_AT };
const BOTH = { ...TOTAL, activeKcal: 212.5 };

type User = { token: string; documentId: string };
let A: User;
let u: McpUser;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  u = await seedUser('Total kcal reader');
  const base = { owner: u.id, localDate: '2026-11-28', movingSeconds: 1800, pauses: [] };
  await q('api::activity-session.activity-session').create({ data: { ...base, clientId: uuid(), type: 'walk', startedAt: '2026-11-28T14:00:00.000Z', endedAt: '2026-11-28T14:35:00.000Z', source: 'nokaru', enrichment: TOTAL } });
  await q('api::workout-session.workout-session').create({
    data: {
      owner: u.id,
      clientId: uuid(),
      localDate: '2026-11-28',
      startedAt: '2026-11-28T08:00:00.000Z',
      endedAt: '2026-11-28T09:00:00.000Z',
      sequenceNo: 1,
      planWeek: 1,
      enrichment: TOTAL,
      sets: [],
      cardio: [{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null, enrichment: TOTAL }],
    },
  });
});
afterAll(async () => {
  await teardownStrapi();
});

describe('the shared schema', () => {
  it('takes totalKcal alone, with the same bounds as activeKcal', () => {
    expect(ActivityEnrichment.parse(TOTAL).totalKcal).toBe(418.5);
    expect(ActivityEnrichment.parse({ readAt: READ_AT }).totalKcal).toBeUndefined();
    for (const bad of [-1, 10_000.1, 12.34]) expect(ActivityEnrichment.safeParse({ ...TOTAL, totalKcal: bad }).success).toBe(false);
  });

  it('never with activeKcal: refused on totalKcal, and the message names no value', () => {
    const res = ActivityEnrichment.safeParse(BOTH);
    expect(res.success).toBe(false);
    expect(res.error!.issues.map((i) => i.path.join('.'))).toEqual(['totalKcal']);
    expect(JSON.stringify(res.error!.issues)).not.toMatch(/418|212/);
  });
});

describe('writes', () => {
  const block = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, minutes: 10, inclinePct: null, speed: null, ...extra });
  const newSession = async () => {
    const res = await request()
      .post(session.path)
      .set(as(A.token))
      .send({ data: { ...session.input(), cardio: [block('warmup')] } });
    expect(res.status).toBe(201);
    return res.body.data.documentId as string;
  };
  const put = (id: string, data: Record<string, unknown>) => request().put(`${session.path}/${id}`).set(as(A.token)).send({ data });

  it('an activity session stores totalKcal and answers it', async () => {
    const res = await request().post(activity.path).set(as(A.token)).send({ data: { ...activity.input(), enrichment: TOTAL } });
    expect(res.status).toBe(201);
    expect(res.body.data.enrichment).toEqual(TOTAL);
  });

  it.each([
    ['an activity session', async () => request().post(activity.path).set(as(A.token)).send({ data: { ...activity.input(), enrichment: BOTH } })],
    ['a gym session’s own enrichment', async () => request().post(session.path).set(as(A.token)).send({ data: { ...session.input(), enrichment: BOTH } })],
    ['a cardio block in a full write', async () => put(await newSession(), { cardio: [block('warmup', { enrichment: BOTH })] })],
    ['a cardioEnrichment patch', async () => put(await newSession(), { cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: BOTH }] })],
  ])('both together on %s: 400', async (_n, send) => {
    const res = await send();
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/418\.5|212\.5/);
  });

  it('a cardioEnrichment patch with totalKcal alone applies', async () => {
    const id = await newSession();
    const res = await put(id, { cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: TOTAL }] });
    expect(res.status).toBe(200);
    expect(res.body.data.cardio[0].enrichment).toEqual(TOTAL);
  });
});

describe('an object without the totalKcal key keeps the stored total (1.4–1.6 re-reads, QA 3 on #511)', () => {
  /** What a 1.6 re-read sends: a whole new object, without the key it doesn't know. */
  const OLD_READ = { avgHr: 121, maxHr: 149, activeKcal: null, distanceM: null, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-29T09:00:00.000Z' };
  const block = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, minutes: 10, inclinePct: null, speed: null, ...extra });
  const put = (path: string, id: string, data: Record<string, unknown>) => request().put(`${path}/${id}`).set(as(A.token)).send({ data });
  const newActivity = async () => {
    const res = await request().post(activity.path).set(as(A.token)).send({ data: { ...activity.input(), enrichment: TOTAL } });
    expect(res.status).toBe(201);
    return res.body.data.documentId as string;
  };
  const newSession = async () => {
    const res = await request()
      .post(session.path)
      .set(as(A.token))
      .send({ data: { ...session.input(), enrichment: TOTAL, cardio: [block('warmup', { enrichment: TOTAL })] } });
    expect(res.status).toBe(201);
    return res.body.data.documentId as string;
  };

  it('an activity session: kept, cleared by null, and not kept when activeKcal comes', async () => {
    const id = await newActivity();
    const kept = await put(activity.path, id, { enrichment: OLD_READ });
    expect(kept.status).toBe(200);
    expect(kept.body.data.enrichment).toEqual({ ...OLD_READ, totalKcal: 418.5 });
    const cleared = await put(activity.path, id, { enrichment: { ...OLD_READ, totalKcal: null } });
    expect(cleared.body.data.enrichment.totalKcal).toBeNull();

    const id2 = await newActivity();
    const active = await put(activity.path, id2, { enrichment: { ...OLD_READ, activeKcal: 150 } });
    expect(active.status).toBe(200);
    expect(active.body.data.enrichment.totalKcal ?? null).toBeNull();
    expect(active.body.data.enrichment.activeKcal).toBe(150);
  });

  it('a gym session’s own enrichment', async () => {
    const id = await newSession();
    const res = await put(session.path, id, { enrichment: OLD_READ });
    expect(res.status).toBe(200);
    expect(res.body.data.enrichment).toEqual({ ...OLD_READ, totalKcal: 418.5 });
  });

  it('a cardio block sent whole, matched by index and kind', async () => {
    const id = await newSession();
    const res = await put(session.path, id, { cardio: [block('warmup', { enrichment: OLD_READ })] });
    expect(res.status).toBe(200);
    expect(res.body.data.cardio[0].enrichment).toEqual({ ...OLD_READ, totalKcal: 418.5 });
    // A block whose kind changed takes nothing from the stored one
    const other = await put(session.path, id, { cardio: [block('finisher', { enrichment: OLD_READ })] });
    expect(other.body.data.cardio[0].enrichment.totalKcal ?? null).toBeNull();
  });

  it('never copied from another user’s row or another session’s row', async () => {
    const mine = await newActivity();
    const B = await createUser({ role: 'Member' });
    // Another user's id: not theirs, so nothing is read from it and nothing changes
    const other = await request().put(`${activity.path}/${mine}`).set(as(B.token)).send({ data: { enrichment: OLD_READ } });
    expect([403, 404]).toContain(other.status);
    // B's own row without a stored total takes none, though A's row has one
    const theirs = (await request().post(activity.path).set(as(B.token)).send({ data: { ...activity.input(), enrichment: OLD_READ } })).body.data.documentId as string;
    const res = await request().put(`${activity.path}/${theirs}`).set(as(B.token)).send({ data: { enrichment: OLD_READ } });
    expect(res.status).toBe(200);
    expect(res.body.data.enrichment.totalKcal ?? null).toBeNull();
    // Another of A's own sessions with no total takes none from the first
    const second = (await request().post(activity.path).set(as(A.token)).send({ data: { ...activity.input(), enrichment: OLD_READ } })).body.data.documentId as string;
    expect((await put(activity.path, second, { enrichment: OLD_READ })).body.data.enrichment.totalKcal ?? null).toBeNull();
    // A's own row still has its total
    expect((await put(activity.path, mine, { enrichment: OLD_READ })).body.data.enrichment.totalKcal).toBe(418.5);
  });

  it('a 1.6 re-read of a block that finds active calories replaces the total: 200, never 400 (QA 3 on #541)', async () => {
    const id = await newSession();
    const res = await put(session.path, id, { cardio: [block('warmup', { enrichment: { ...OLD_READ, activeKcal: 150 } })] });
    expect(res.status).toBe(200);
    expect(res.body.data.cardio[0].enrichment.activeKcal).toBe(150);
    expect(res.body.data.cardio[0].enrichment.totalKcal ?? null).toBeNull();
  });

  it('a block sent whole with its startedAt (as 1.4–1.6 do) still keeps the total', async () => {
    const id = await newSession();
    const startedAt = '2026-11-28T08:05:00.000Z';
    const res = await put(session.path, id, { cardio: [block('warmup', { startedAt, enrichment: OLD_READ })] });
    expect(res.status).toBe(200);
    expect(res.body.data.cardio[0]).toMatchObject({ startedAt, enrichment: { ...OLD_READ, totalKcal: 418.5 } });
  });

  it('a cardioEnrichment patch', async () => {
    const id = await newSession();
    const res = await put(session.path, id, { cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: OLD_READ }] });
    expect(res.status).toBe(200);
    expect(res.body.data.cardio[0].enrichment).toEqual({ ...OLD_READ, totalKcal: 418.5 });
    const cleared = await put(session.path, id, { cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: { ...OLD_READ, totalKcal: null } }] });
    expect(cleared.body.data.cardio[0].enrichment.totalKcal).toBeNull();
  });
});

describe('the connector', () => {
  const listAs = async (healthConnect: boolean) => {
    const areas = healthConnect ? { ...READ_ALL, health_connect: 'read' } : READ_ALL;
    const g = await issueGrant(u, areas, 'nokaru.read');
    await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion: NEW, includeHealthConnect: healthConnect } });
    return okOf(await callTool(g.raw, 'list_workouts', { from: '2026-11-27', to: '2026-11-29' }));
  };

  it('without health_connect: null on the activity, the session and the cardio block', async () => {
    const out = await listAs(false);
    expect(out.activities[0].enrichment).toBeNull();
    expect(out.sessions[0].enrichment).toBeNull();
    expect(out.sessions[0].cardio[0].enrichment).toBeNull();
  });

  it('with health_connect: totalKcal on all three, activeKcal null', async () => {
    const out = await listAs(true);
    const summary = { avgHr: 118, maxHr: 151, activeKcal: null, totalKcal: 418.5, distanceKm: null };
    expect(out.activities[0].enrichment).toEqual(summary);
    expect(out.sessions[0].enrichment).toEqual(summary);
    expect(out.sessions[0].cardio[0].enrichment).toEqual(summary);
  });

  it('the description says totalKcal includes resting energy', async () => {
    const g = await issueGrant(u, READ_ALL, 'nokaru.read');
    const list = ((await listTools(g.raw)) as unknown as Array<{ name: string; description: string; outputSchema?: unknown }>).find((t) => t.name === 'list_workouts')!;
    expect(list.description).toMatch(/totalKcal[^.]*includes resting energy/);
    expect(JSON.stringify(list.outputSchema)).toContain('including resting energy');
  });
});
