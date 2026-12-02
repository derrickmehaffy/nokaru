/**
 * Activity sessions (v1.4.0, docs/contracts/activity.md): walks, runs, rides… outside the gym plan.
 * The per-user rules (owner, 409 on clientId, tombstones, keyset pull, export and deletion) run for
 * every type in helpers/fixtures.ts TYPES, which lists activity-session, and the hcRecordId live key
 * runs in live-key-unique.test.ts; this file covers the fields, the rules across them, the per-day
 * cap, and the cardio `enrichment` an older app's PUT keeps.
 */
import { ActivitySession, MAX_ACTIVITY_SESSIONS_PER_DAY, WorkoutSession } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const activity = TYPES.find((t) => t.name === 'activity-session')!;
const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = activity.path;
const ACTIVITY = 'api::activity-session.activity-session';

type User = { token: string; documentId: string };
let A: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const create = (data: Record<string, unknown> = {}, user = A) => request().post(PATH).set(as(user.token)).send({ data: { ...activity.input(), ...data } });
const put = (id: string, data: Record<string, unknown>, user = A, path = PATH) => request().put(`${path}/${id}`).set(as(user.token)).send({ data });
const count = () => getStrapi().db.query(ACTIVITY).count({});

const ENRICHMENT = { avgHr: 118, maxHr: 151, activeKcal: 212.5, distanceM: 3150.2, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-28T15:10:00.000Z' };

describe('fields', () => {
  it('stored, returned and parsed by the shared schema; the optional ones read back null', async () => {
    const res = await create({ distanceM: 3200.5, feel: 'ok', notes: '  Loop around the lake  ', enrichment: ENRICHMENT, timeZone: 'America/Chicago' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ type: 'walk', movingSeconds: 2280, distanceM: 3200.5, feel: 'ok', notes: 'Loop around the lake', source: 'nokaru', enrichment: ENRICHMENT, timeZone: 'America/Chicago' });
    expect(ActivitySession.parse(res.body.data)).toMatchObject({ type: 'walk' });
    const bare = (await create()).body.data;
    expect(bare).toMatchObject({ distanceM: null, feel: null, notes: null, hcRecordId: null, hcOrigin: null, enrichment: null });
  });

  it('an import carries its Health Connect record and origin', async () => {
    const res = await create({ source: 'health_connect', hcRecordId: `hc-${uuid()}`, hcOrigin: 'com.sec.android.app.shealth', type: 'ride' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'health_connect', hcOrigin: 'com.sec.android.app.shealth', type: 'ride' });
  });

  it.each([
    ['an unknown type', { type: 'skydive' }],
    ['endedAt before startedAt', { endedAt: '2026-11-28T13:59:00.000Z' }],
    ['endedAt equal to startedAt', { endedAt: '2026-11-28T14:00:00.000Z', movingSeconds: 0, pauses: [] }],
    ['over 24 hours', { endedAt: '2026-11-29T14:00:01.000Z' }],
    ['movingSeconds above the span', { movingSeconds: 2401 }],
    ['a pause outside the window', { pauses: [{ from: '2026-11-28T13:50:00.000Z', to: '2026-11-28T14:05:00.000Z' }] }],
    ['a pause that ends before it starts', { pauses: [{ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:10:00.000Z' }] }],
    ['101 pauses', { pauses: Array.from({ length: 101 }, () => ({ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:21:00.000Z' })) }],
    ['an import with no hcRecordId', { source: 'health_connect' }],
    ['a localDate two days from startedAt', { localDate: '2026-11-30' }],
    ['a startedAt two days ahead', { localDate: '2099-01-01', startedAt: '2099-01-01T10:00:00.000Z', endedAt: '2099-01-01T10:30:00.000Z', movingSeconds: 600, pauses: [] }],
    ['a startedAt before 2010', { localDate: '2009-06-01', startedAt: '2009-06-01T10:00:00.000Z', endedAt: '2009-06-01T10:30:00.000Z', movingSeconds: 600, pauses: [] }],
    ['a distance of 0', { distanceM: 0 }],
    ['two decimals of distance', { distanceM: 10.25 }],
    ['a bad feel', { feel: 'great' }],
    ['notes over 500', { notes: 'x'.repeat(501) }],
    ['an hcOrigin that isn’t a package name', { hcOrigin: 'Zepp app' }],
    ['a heart rate over 250', { enrichment: { ...ENRICHMENT, maxHr: 251 } }],
    ['maxHr below avgHr', { enrichment: { ...ENRICHMENT, avgHr: 150, maxHr: 140 } }],
    ['a from entry that isn’t a package name', { enrichment: { ...ENRICHMENT, from: ['../../etc'] } }],
    ['11 from entries', { enrichment: { ...ENRICHMENT, from: Array.from({ length: 11 }, (_, i) => `com.app.n${i}`) } }],
    ['enrichment with no readAt', { enrichment: { avgHr: 100 } }],
  ])('%s is 400, nothing stored', async (_n, data) => {
    const before = await count();
    const res = await create(data);
    expect(res.status).toBe(400);
    expect(res.body.error.name).toBe('ValidationError');
    expect(await count()).toBe(before);
  });

  it('the edges are accepted: exactly 24 hours, movingSeconds equal to the span, a localDate a day before startedAt', async () => {
    expect((await create({ localDate: '2026-11-27', endedAt: '2026-11-29T14:00:00.000Z', movingSeconds: 86_400, pauses: [] })).status).toBe(201);
    expect((await create({ movingSeconds: 2400, pauses: [] })).status).toBe(201);
  });

  it('a 400 never echoes what was sent: heart rate, kcal, notes or package names (security, #334)', async () => {
    const res = await create({ notes: 'secret-note-'.repeat(50), hcOrigin: 'not a package 777', enrichment: { ...ENRICHMENT, avgHr: 251, activeKcal: 98765.4, from: ['bad pkg 4242'] } });
    expect(res.status).toBe(400);
    const text = JSON.stringify(res.body);
    for (const value of ['secret-note', 'not a package 777', '251', '98765', 'bad pkg 4242']) expect(text).not.toContain(value);
    expect(text).not.toContain('received');
  });

  it('an update is checked against the stored row: a later startedAt past the stored endedAt is 400; a valid edit is 200', async () => {
    const row = (await create()).body.data;
    expect((await put(row.documentId, { startedAt: '2026-11-28T15:00:00.000Z' })).status).toBe(400);
    expect((await put(row.documentId, { movingSeconds: 2401 })).status).toBe(400);
    const ok = await put(row.documentId, { endedAt: '2026-11-28T14:50:00.000Z', movingSeconds: 2900, feel: 'hard' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ movingSeconds: 2900, feel: 'hard' });
  });

  it('a re-read replaces enrichment whole; null clears it', async () => {
    const row = (await create({ enrichment: ENRICHMENT })).body.data;
    const again = await put(row.documentId, { enrichment: { avgHr: 120, readAt: '2026-11-28T18:00:00.000Z' } });
    expect(again.body.data.enrichment).toEqual({ avgHr: 120, from: [], readAt: '2026-11-28T18:00:00.000Z' });
    expect((await put(row.documentId, { enrichment: null })).body.data.enrichment).toBeNull();
  });
});

describe(`at most ${MAX_ACTIVITY_SESSIONS_PER_DAY} live sessions per owner and localDate`, () => {
  const fill = async (user: User, day: string, n: number) => {
    for (let i = 0; i < n; i++) {
      await getStrapi()
        .documents(ACTIVITY as never)
        .create({ data: { ...activity.input(), localDate: day, owner: user.documentId } } as never);
    }
  };

  it('the 51st on a day is 400 too_many_activity_sessions; another day, another owner and a tombstone free a place', async () => {
    const user = await createUser({ role: 'Member' });
    const other = await createUser({ role: 'Member' });
    await fill(user, '2026-11-28', MAX_ACTIVITY_SESSIONS_PER_DAY);
    const over = await create({}, user);
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_activity_sessions');
    expect((await create({ localDate: '2026-11-27' }, user)).status).toBe(201);
    expect((await create({}, other)).status).toBe(201);
    const [first] = (await getStrapi().db.query(ACTIVITY).findMany({ where: { owner: { documentId: user.documentId }, localDate: '2026-11-28' }, limit: 1 })) as Array<{ documentId: string }>;
    expect((await put(first.documentId, { deletedAt: new Date().toISOString() }, user)).status).toBe(200);
    expect((await create({}, user)).status).toBe(201);
    const restore = await put(first.documentId, { deletedAt: null }, user);
    expect(restore.status).toBe(400);
    expect(restore.body.error.details.code).toBe('too_many_activity_sessions');
  });
});

describe('atomic limits under concurrent writes (activity.md §1)', () => {
  it('concurrent creates of one hcRecordId: exactly one 201, the rest 409 naming the caller’s own row', async () => {
    const user = await createUser({ role: 'Member' });
    const hcRecordId = `hc-${uuid()}`;
    const results = await Promise.all(Array.from({ length: 6 }, () => create({ source: 'health_connect', hcRecordId, clientId: uuid() }, user)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    const winner = results.find((r) => r.status === 201)!.body.data;
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.details).toEqual({ code: 'already_exists', field: 'hcRecordId', documentId: winner.documentId, clientId: winner.clientId });
  });

  it(`concurrent creates at ${MAX_ACTIVITY_SESSIONS_PER_DAY - 1}: exactly one more is stored`, async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < MAX_ACTIVITY_SESSIONS_PER_DAY - 1; i++) {
      await getStrapi()
        .documents(ACTIVITY as never)
        .create({ data: { ...activity.input(), localDate: '2026-11-26', startedAt: '2026-11-26T14:00:00.000Z', endedAt: '2026-11-26T14:40:00.000Z', pauses: [], owner: user.documentId } } as never);
    }
    const results = await Promise.all(Array.from({ length: 6 }, () => create({ localDate: '2026-11-26', startedAt: '2026-11-26T14:00:00.000Z', endedAt: '2026-11-26T14:40:00.000Z', pauses: [], clientId: uuid() }, user)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
    expect(await getStrapi().db.query(ACTIVITY).count({ where: { owner: { documentId: user.documentId }, localDate: '2026-11-26', deletedAt: null } })).toBe(MAX_ACTIVITY_SESSIONS_PER_DAY);
  });

  it('a create with both a live hcRecordId clash and a full day never deadlocks', async () => {
    const user = await createUser({ role: 'Member' });
    const hcRecordId = `hc-${uuid()}`;
    const results = await Promise.all([create({ source: 'health_connect', hcRecordId }, user), create({ source: 'health_connect', hcRecordId, clientId: uuid() }, user), create({}, user)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
  });
});

describe('cardio enrichment on gym sessions (activity.md §2)', () => {
  const block = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, minutes: 10, inclinePct: null, speed: null, ...extra });
  const newSession = async (cardio: unknown[]) => {
    const res = await request().post(session.path).set(as(A.token)).send({ data: { ...session.input(), cardio } });
    expect(res.status).toBe(201);
    return res.body.data as { documentId: string };
  };
  const cardioOf = async (id: string) => (await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } })).cardio as Array<Record<string, unknown>>;

  it('is stored and parsed by the shared schema', async () => {
    const s = await newSession([block('finisher', { enrichment: ENRICHMENT })]);
    expect((await cardioOf(s.documentId))[0].enrichment).toEqual(ENRICHMENT);
    const read = await request().get(`${session.path}/${s.documentId}`).set(as(A.token));
    expect(WorkoutSession.parse(read.body.data).cardio[0].enrichment).toEqual(ENRICHMENT);
  });

  it('a PUT that omits it (a 1.3.0 app) keeps the stored one, at the same index with the same kind', async () => {
    const s = await newSession([block('warmup', { enrichment: { ...ENRICHMENT, avgHr: 100 } }), block('finisher', { enrichment: ENRICHMENT })]);
    const res = await put(s.documentId, { cardio: [block('warmup', { minutes: 12 }), block('finisher', { minutes: 15 })] }, A, session.path);
    expect(res.status).toBe(200);
    const after = await cardioOf(s.documentId);
    expect(after[0]).toMatchObject({ minutes: 12, enrichment: { ...ENRICHMENT, avgHr: 100 } });
    expect(after[1]).toMatchObject({ minutes: 15, enrichment: ENRICHMENT });
  });

  it('null clears it; a changed kind or a block past the stored count gets none', async () => {
    const s = await newSession([block('finisher', { enrichment: ENRICHMENT }), block('warmup', { enrichment: ENRICHMENT })]);
    await put(s.documentId, { cardio: [block('finisher', { enrichment: null }), block('incline_walk'), block('finisher')] }, A, session.path);
    const after = await cardioOf(s.documentId);
    expect(after.map((b) => b.enrichment ?? null)).toEqual([null, null, null]);
  });

  it('cardio startedAt is kept the same way; null clears it', async () => {
    const s = await newSession([block('finisher', { startedAt: '2026-11-29T17:50:00.000Z' })]);
    await put(s.documentId, { cardio: [block('finisher', { minutes: 12 })] }, A, session.path);
    expect((await cardioOf(s.documentId))[0]).toMatchObject({ minutes: 12, startedAt: '2026-11-29T17:50:00.000Z' });
    await put(s.documentId, { cardio: [block('finisher', { startedAt: null })] }, A, session.path);
    expect((await cardioOf(s.documentId))[0].startedAt ?? null).toBeNull();
  });

  it('a set’s doneAt is kept by exerciseId and setIndex while still done; an un-tick or null drops it', async () => {
    const set = (setIndex: number, extra: Record<string, unknown> = {}) => ({ exerciseId: 'goblet-squat', setIndex, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true, ...extra });
    const res = await request().post(session.path).set(as(A.token)).send({ data: { ...session.input(), sets: [set(0, { doneAt: '2026-11-29T17:05:00-06:00' }), set(1, { doneAt: '2026-11-29T17:08:00-06:00' }), set(2, { doneAt: '2026-11-29T17:11:00-06:00' })] } });
    expect(res.status).toBe(201);
    const id = res.body.data.documentId as string;
    // A 1.3.0 PUT: no doneAt anywhere, reordered, set 1 un-ticked, set 2's reps edited
    await put(id, { sets: [set(2, { reps: 12 }), set(0), set(1, { done: false })] }, A, session.path);
    const sets = (await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } })).sets as Array<Record<string, unknown>>;
    expect(sets.map((x) => [x.setIndex, x.doneAt ?? null])).toEqual([
      [2, '2026-11-29T17:11:00-06:00'],
      [0, '2026-11-29T17:05:00-06:00'],
      [1, null],
    ]);
    await put(id, { sets: [set(2, { doneAt: null })] }, A, session.path);
    const after = (await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } })).sets as Array<Record<string, unknown>>;
    expect(after[0].doneAt ?? null).toBeNull();
  });

  it('a set’s hr is kept like doneAt; the session’s own enrichment stays when a PUT leaves it out', async () => {
    const set = (setIndex: number, extra: Record<string, unknown> = {}) => ({ exerciseId: 'goblet-squat', setIndex, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true, ...extra });
    const res = await request()
      .post(session.path)
      .set(as(A.token))
      .send({ data: { ...session.input(), enrichment: ENRICHMENT, sets: [set(0, { hr: { avg: 120, max: 141, recoveryDrop: 22 } }), set(1, { hr: { avg: 131, max: 150 } })] } });
    expect(res.status).toBe(201);
    const id = res.body.data.documentId as string;
    // A 1.3.0 PUT: sets without hr, set 1 un-ticked; no enrichment key at all
    await put(id, { sets: [set(0, { reps: 11 }), set(1, { done: false })], notes: 'Edited on an old phone' }, A, session.path);
    const row = await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } });
    expect((row.sets as Array<Record<string, unknown>>).map((x) => x.hr ?? null)).toEqual([{ avg: 120, max: 141, recoveryDrop: 22 }, null]);
    expect(row.enrichment).toEqual(ENRICHMENT);
    await put(id, { enrichment: null, sets: [set(0, { hr: null })] }, A, session.path);
    const cleared = await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } });
    expect(cleared.enrichment).toBeNull();
    expect((cleared.sets as Array<Record<string, unknown>>)[0].hr ?? null).toBeNull();
  });

  it('only from the caller’s own stored session: another user’s id is 404 and copies nothing', async () => {
    const s = await newSession([block('finisher', { enrichment: ENRICHMENT })]);
    const B = await createUser({ role: 'Member' });
    expect((await put(s.documentId, { cardio: [block('finisher')] }, B, session.path)).status).toBe(404);
    expect((await cardioOf(s.documentId))[0].enrichment).toEqual(ENRICHMENT);
  });
});

describe('heart-rate patches (activity.md §2, after #352)', () => {
  const set = (exerciseId: string, setIndex: number, extra: Record<string, unknown> = {}) => ({ exerciseId, warmup: false, setIndex, weight: 35, unit: 'lb', reps: 10, done: true, ...extra });
  const block = (kind: string, extra: Record<string, unknown> = {}) => ({ kind, minutes: 10, inclinePct: null, speed: null, ...extra });
  const stored = async (id: string) => getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: id } });
  const newSession = async (user = A) => {
    const res = await request()
      .post(session.path)
      .set(as(user.token))
      .send({ data: { ...session.input(), sets: [set('goblet-squat', 0, { hr: { avg: 110 } }), set('goblet-squat', 1), set('goblet-squat', 2, { done: false })], cardio: [block('warmup'), block('finisher', { enrichment: ENRICHMENT })] } });
    expect(res.status).toBe(201);
    return res.body.data.documentId as string;
  };
  const patch = (id: string, data: Record<string, unknown>, user = A) => request().put(`${session.path}/${id}`).set(as(user.token)).send({ data });

  it('sets hr on the stored done sets and enrichment on matching blocks; the rest of the session is untouched; the answer is the full session', async () => {
    const id = await newSession();
    const res = await patch(id, {
      setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 1, hr: { avg: 131, max: 150, recoveryDrop: 20 } }, { exerciseId: 'goblet-squat', setIndex: 0, hr: null }],
      cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: { avgHr: 99, readAt: '2026-11-29T18:00:00.000Z' } }],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.sets).toHaveLength(3);
    const row = await stored(id);
    const sets = row.sets as Array<Record<string, unknown>>;
    expect(sets[0].hr ?? null).toBeNull();
    expect(sets[1].hr).toEqual({ avg: 131, max: 150, recoveryDrop: 20 });
    expect(sets.map((x) => x.reps)).toEqual([10, 10, 10]);
    const cardio = row.cardio as Array<Record<string, unknown>>;
    expect(cardio[0].enrichment).toEqual({ avgHr: 99, from: [], readAt: '2026-11-29T18:00:00.000Z' });
    expect(cardio[1].enrichment).toEqual(ENRICHMENT);
  });

  it('skips what doesn’t match: a set not done, an unknown set, a block whose kind changed, an index past the end', async () => {
    const id = await newSession();
    const res = await patch(id, {
      setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 2, hr: { avg: 140 } }, { exerciseId: 'bench-press', setIndex: 0, hr: { avg: 140 } }],
      cardioEnrichment: [{ index: 1, kind: 'warmup', enrichment: null }, { index: 3, kind: 'finisher', enrichment: null }],
    });
    expect(res.status).toBe(200);
    const row = await stored(id);
    expect((row.sets as Array<Record<string, unknown>>)[2].hr ?? null).toBeNull();
    expect((row.cardio as Array<Record<string, unknown>>)[1].enrichment).toEqual(ENRICHMENT);
  });

  it.each([
    ['with sets', { sets: [set('goblet-squat', 0)], setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 0, hr: null }] }],
    ['with cardio', { cardio: [block('warmup')], cardioEnrichment: [{ index: 0, kind: 'warmup', enrichment: null }] }],
  ])('sent %s: 400 heart_rate_patch_with_arrays, nothing changed', async (_n, data) => {
    const id = await newSession();
    const before = await stored(id);
    const res = await patch(id, data);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('heart_rate_patch_with_arrays');
    expect((await stored(id)).sets).toEqual(before.sets);
  });

  it.each([
    ['61 set patches', { setHeartRates: Array.from({ length: 61 }, (_, i) => ({ exerciseId: 'goblet-squat', setIndex: i % 60, hr: null })) }],
    ['a heart rate over 250', { setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 0, hr: { max: 251 } }] }],
    ['an index past 3', { cardioEnrichment: [{ index: 4, kind: 'warmup', enrichment: null }] }],
    ['an unknown kind', { cardioEnrichment: [{ index: 0, kind: 'sprint', enrichment: null }] }],
  ])('%s is 400', async (_n, data) => {
    const id = await newSession();
    expect((await patch(id, data)).status).toBe(400);
  });

  it('another user’s session: 404, and nothing is applied', async () => {
    const id = await newSession();
    const B = await createUser({ role: 'Member' });
    expect((await patch(id, { setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 1, hr: { avg: 99 } }] }, B)).status).toBe(404);
    expect((await stored(id)).sets[1].hr ?? null).toBeNull();
  });

  it('a patch and another phone’s full PUT at once: both survive, whichever lands first', async () => {
    for (let round = 0; round < 5; round++) {
      const id = await newSession();
      // The other phone (an old app) raises set 1's reps and sends sets without hr; this phone patches set 1's hr
      const full = patch(id, { sets: [set('goblet-squat', 0), set('goblet-squat', 1, { reps: 12 }), set('goblet-squat', 2, { done: false })] });
      const hr = patch(id, { setHeartRates: [{ exerciseId: 'goblet-squat', setIndex: 1, hr: { avg: 133 } }] });
      const [a, b] = await Promise.all([full, hr]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const sets = (await stored(id)).sets as Array<Record<string, unknown>>;
      expect(sets[1]).toMatchObject({ reps: 12, hr: { avg: 133 } });
      // set 0's hr from the create, omitted by the old app, is kept too
      expect(sets[0].hr).toEqual({ avg: 110 });
    }
  });
});

describe('distanceSource (activity.md §1a)', () => {
  const stored = async (id: string) => getStrapi().db.query(ACTIVITY).findOne({ where: { documentId: id } });

  it('stored and returned with a distance; without one it is 400 distance_source_without_distance', async () => {
    const res = await create({ distanceM: 1200, distanceSource: 'gps' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ distanceM: 1200, distanceSource: 'gps' });
    const bad = await create({ distanceM: null, distanceSource: 'typed' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.code).toBe('distance_source_without_distance');
    expect((await create({ distanceM: 1200, distanceSource: 'strava' })).status).toBe(400);
  });

  it('never required: a 1.5 session with a distance and no source saves, and reads null', async () => {
    const res = await create({ distanceM: 1200 });
    expect(res.status).toBe(201);
    expect((await stored(res.body.data.documentId)).distanceSource).toBeNull();
  });

  it('a PUT changing distanceM without a source resets it; the same distance, or no distance, keeps it', async () => {
    const id = (await create({ distanceM: 1200, distanceSource: 'gps' })).body.data.documentId as string;
    expect((await put(id, { notes: 'Windy' })).body.data.distanceSource).toBe('gps');
    expect((await put(id, { distanceM: 1200 })).body.data.distanceSource).toBe('gps');
    const edited = await put(id, { distanceM: 1500 });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ distanceM: 1500, distanceSource: null });
    expect((await put(id, { distanceM: 1600, distanceSource: 'typed' })).body.data).toMatchObject({ distanceM: 1600, distanceSource: 'typed' });
  });

  it('distanceM: null clears both; a source on a session without a distance is 400', async () => {
    const id = (await create({ distanceM: 1200, distanceSource: 'gps' })).body.data.documentId as string;
    expect((await put(id, { distanceM: null })).body.data).toMatchObject({ distanceM: null, distanceSource: null });
    const bad = await put(id, { distanceSource: 'typed' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.code).toBe('distance_source_without_distance');
    expect((await put(id, { distanceM: null, distanceSource: 'gps' })).status).toBe(400);
  });

  it('a source alone is checked against the stored row: 200 onto a distance, 400 onto none (QA 3 on #403)', async () => {
    const withDistance = (await create({ distanceM: 1200 })).body.data.documentId as string;
    expect((await put(withDistance, { distanceSource: 'gps' })).body.data).toMatchObject({ distanceM: 1200, distanceSource: 'gps' });
    const none = (await create({ distanceM: null })).body.data.documentId as string;
    const bad = await put(none, { distanceSource: 'gps' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.code).toBe('distance_source_without_distance');
    expect((await stored(none)).distanceSource).toBeNull();
  });

  it('another user’s session: 404, unchanged', async () => {
    const id = (await create({ distanceM: 1200, distanceSource: 'gps' })).body.data.documentId as string;
    const B = await createUser({ role: 'Member' });
    expect((await put(id, { distanceM: 9000 }, B)).status).toBe(404);
    expect(await stored(id)).toMatchObject({ distanceSource: 'gps' });
  });

  it('an older app’s edit and a newer one at once never leave a source on a distance it doesn’t describe', async () => {
    for (let round = 0; round < 5; round++) {
      const id = (await create({ distanceM: 1200, distanceSource: 'typed' })).body.data.documentId as string;
      // 1.6 sets a GPS distance while 1.5 resends the old number: whichever is last, the row is honest
      await Promise.all([put(id, { distanceM: 1500, distanceSource: 'gps' }), put(id, { distanceM: 1200 })]);
      const row = await stored(id);
      expect(['1500 gps', '1200 null']).toContain(`${Number(row.distanceM)} ${row.distanceSource}`);
    }
  });
});

describe('effort before the server has it (shared schemas first, session-effort.md)', () => {
  it('an activity or gym session sent with effort is saved as before, without it; a PUT with it changes nothing else', async () => {
    const res = await create({ effort: 7 });
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('effort');
    const edit = await put(res.body.data.documentId, { effort: 5, notes: 'Windy' });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ notes: 'Windy' });
    expect(edit.body.data).not.toHaveProperty('effort');
    const gym = await request().post(session.path).set(as(A.token)).send({ data: { ...session.input(), effort: 8 } });
    expect(gym.status).toBe(201);
    expect(gym.body.data).not.toHaveProperty('effort');
    // A gym session's PUT drops it too (QA 3 on #436)
    const gymEdit = await put(gym.body.data.documentId, { effort: 6, notes: 'Leg day' }, A, session.path);
    expect(gymEdit.status).toBe(200);
    expect(gymEdit.body.data).toMatchObject({ notes: 'Leg day' });
    expect(gymEdit.body.data).not.toHaveProperty('effort');
    expect(await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId: gym.body.data.documentId } })).not.toHaveProperty('effort');
  });

  it('an out-of-range effort is still 400, as the shared schema says', async () => {
    expect((await create({ effort: 11 })).status).toBe(400);
  });
});
