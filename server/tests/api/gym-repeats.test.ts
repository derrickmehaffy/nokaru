/**
 * Repeats and routine sessions (docs/contracts/gym-repeats.md §7): the fields and their rules on
 * workout-sessions, omit-keeps, repeatOf stored without a lookup and resolved owner-scoped on read,
 * the connector's kind and labels, plan numbering, and the flag.
 */
import { TYPES, uuid } from '../helpers/fixtures';
import { callTool, issueGrant, okOf, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;
const UID = 'api::workout-session.workout-session';
const AREAS = { gym: 'read' };

let A: McpUser;
let B: McpUser;

beforeAll(async () => {
  await setupStrapi();
  A = await seedUser('Rory Sample');
  B = await seedUser('Sam Sample');
});
afterAll(async () => {
  await teardownStrapi();
});

const create = (data: Record<string, unknown> = {}, user = A) => request().post(PATH).set(as(user.token)).send({ data: { ...session.input(), ...data } });
const put = (id: string, data: Record<string, unknown>, user = A) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });
const stored = async (documentId: string) => (await getStrapi().db.query(UID).findOne({ where: { documentId } })) as Record<string, unknown>;
const ROUTINE = { routineId: uuid(), routineName: 'Push day' };

describe('the fields (§1)', () => {
  it('a repeat and a routine session are stored and returned; a plan session has none', async () => {
    const source = (await create()).body.data;
    const repeat = await create({ repeatOf: source.clientId });
    expect(repeat.status).toBe(201);
    expect(repeat.body.data).toMatchObject({ repeatOf: source.clientId });
    const routine = await create({ ...ROUTINE, routineName: '  Push day  ' });
    expect(routine.status).toBe(201);
    expect(routine.body.data).toMatchObject({ routineId: ROUTINE.routineId, routineName: 'Push day' });
    expect(source.repeatOf ?? null).toBeNull();
  });

  it.each([
    ['a routineName of 61 characters', { ...ROUTINE, routineName: 'x'.repeat(61) }],
    ['a routineName with a control character', { ...ROUTINE, routineName: 'Push\u0007day' }],
    ['a routineName with a bidi override', { ...ROUTINE, routineName: 'Push \u202Eyad' }],
    ['a repeatOf that isn’t a uuid', { repeatOf: 'session-12' }],
  ])('%s is 400, nothing stored', async (_n, data) => {
    const before = await getStrapi().db.query(UID).count({});
    expect((await create(data)).status).toBe(400);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });

  it.each([
    ['routineId without routineName', { routineId: uuid() }, 'routine_name_mismatch'],
    ['routineName without routineId', { routineName: 'Push day' }, 'routine_name_mismatch'],
    ['a repeat and a routine at once', { repeatOf: uuid(), ...ROUTINE }, 'repeat_and_routine'],
  ])('create with %s: 400 %s', async (_n, data, code) => {
    const res = await create(data);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe(code);
  });

  it('a session that repeats itself: 400 repeat_of_self, on create and on a PUT', async () => {
    const clientId = uuid();
    const res = await create({ clientId, repeatOf: clientId });
    expect(res.body.error.details.code).toBe('repeat_of_self');
    const row = (await create()).body.data;
    expect((await put(row.documentId, { repeatOf: row.clientId })).body.error.details.code).toBe('repeat_of_self');
  });

  it('a PUT is checked against the stored row: it can’t add a routine to a repeat or drop half a routine', async () => {
    const repeat = (await create({ repeatOf: uuid() })).body.data;
    expect((await put(repeat.documentId, ROUTINE)).body.error.details.code).toBe('repeat_and_routine');
    const routine = (await create(ROUTINE)).body.data;
    expect((await put(routine.documentId, { routineName: null })).body.error.details.code).toBe('routine_name_mismatch');
    expect((await stored(routine.documentId)).routineName).toBe('Push day');
    // Both cleared together is fine: it becomes a plan session
    expect((await put(routine.documentId, { routineId: null, routineName: null })).status).toBe(200);
  });
});

describe('omit keeps (§4)', () => {
  it('a PUT without the fields keeps them, including the arrays path an older app uses; null clears', async () => {
    const repeat = (await create({ repeatOf: uuid() })).body.data;
    const routine = (await create(ROUTINE)).body.data;
    expect((await put(repeat.documentId, { notes: 'Felt good' })).status).toBe(200);
    expect((await put(routine.documentId, { endedAt: '2026-11-29T18:30:00.000Z', sets: session.input().sets })).status).toBe(200);
    expect(await stored(repeat.documentId)).toMatchObject({ repeatOf: repeat.repeatOf, notes: 'Felt good' });
    expect(await stored(routine.documentId)).toMatchObject(ROUTINE);
    expect((await put(repeat.documentId, { repeatOf: null })).status).toBe(200);
    expect((await stored(repeat.documentId)).repeatOf).toBeNull();
  });
});

describe('repeatOf is never looked up on write (§3)', () => {
  it('an unknown clientId and another user’s session are both stored with 201, answering nothing about them', async () => {
    const theirs = (await create({}, B)).body.data;
    const unknown = await create({ repeatOf: uuid() });
    const crossUser = await create({ repeatOf: theirs.clientId });
    expect([unknown.status, crossUser.status]).toEqual([201, 201]);
    expect(Object.keys(unknown.body.data).sort()).toEqual(Object.keys(crossUser.body.data).sort());
  });
});

describe('the connector (§5)', () => {
  const day = (n: number) => `2026-08-${String(n).padStart(2, '0')}`;

  it('list_workouts: kind and labels; a repeat resolves only to the user’s own live session', async () => {
    const u = await seedUser('Tess Sample');
    const other = (await create({ localDate: day(1), sequenceNo: 40 }, B)).body.data;
    const source = (await create({ localDate: day(2), sequenceNo: 7, planWeek: 3 }, u)).body.data;
    const gone = (await create({ localDate: day(2), sequenceNo: 6, planWeek: 2 }, u)).body.data;
    expect((await put(gone.documentId, { deletedAt: new Date().toISOString() }, u)).status).toBe(200);
    await create({ localDate: day(3), sequenceNo: 7, planWeek: 3, repeatOf: source.clientId }, u);
    await create({ localDate: day(4), sequenceNo: 7, planWeek: 3, repeatOf: other.clientId }, u);
    await create({ localDate: day(5), sequenceNo: 7, planWeek: 3, repeatOf: gone.clientId }, u);
    // Written past the API (which refuses it): the connector still strips unsafe characters
    await getStrapi().db.query(UID).create({ data: { owner: u.id, clientId: uuid(), localDate: day(6), startedAt: new Date(`${day(6)}T17:00:00Z`), sequenceNo: 7, planWeek: 3, sets: [], cardio: [], routineId: uuid(), routineName: 'Legs \u200Bday' } });
    const { raw } = await issueGrant(u, AREAS, 'nokaru.read');
    const out = okOf(await callTool(raw, 'list_workouts', { from: day(1), to: day(10) })) as { sessions: Array<{ date: string; kind: string; repeatOfSession: number | null; routineName: string | null }> };
    const byDate = Object.fromEntries(out.sessions.map((s) => [s.date, s]));
    expect(byDate[day(2)]).toMatchObject({ kind: 'plan', repeatOfSession: null, routineName: null });
    expect(byDate[day(3)]).toMatchObject({ kind: 'repeat', repeatOfSession: 7 });
    // Another user's session and a tombstoned source of the user's own: plain "Repeat"
    expect(byDate[day(4)]).toMatchObject({ kind: 'repeat', repeatOfSession: null });
    expect(byDate[day(5)]).toMatchObject({ kind: 'repeat', repeatOfSession: null });
    // User text: unsafe characters stripped
    expect(byDate[day(6)]).toMatchObject({ kind: 'routine', routineName: 'Legs day', repeatOfSession: null });
    expect(JSON.stringify(out)).not.toContain(other.clientId);
  });

  it('a repeat resolves to its own source, not to whichever of the user’s sessions comes first (the clientId filter, QA 3 on #486)', async () => {
    const u = await seedUser('Wren Sample');
    // An older session first, so a read without the clientId filter would find it instead
    await create({ localDate: day(1), sequenceNo: 1, planWeek: 1 }, u);
    const source = (await create({ localDate: day(2), sequenceNo: 2, planWeek: 1 }, u)).body.data;
    await create({ localDate: day(3), sequenceNo: 2, planWeek: 1, repeatOf: source.clientId }, u);
    const { raw } = await issueGrant(u, AREAS, 'nokaru.read');
    const out = okOf(await callTool(raw, 'list_workouts', { from: day(1), to: day(10) })) as { sessions: Array<{ date: string; kind: string; repeatOfSession: number | null }> };
    expect(out.sessions.find((s) => s.date === day(3))).toMatchObject({ kind: 'repeat', repeatOfSession: 2 });
  });

  it('get_next_session counts plan sessions only: a repeat or routine never moves it; a plan session does', async () => {
    const u = await seedUser('Uma Sample');
    const { raw } = await issueGrant(u, AREAS, 'nokaru.read');
    const next = async () => (okOf(await callTool(raw, 'get_next_session', {})) as { sequenceNo: number }).sequenceNo;
    expect(await next()).toBe(1);
    const first = (await create({ localDate: day(1), sequenceNo: 1, planWeek: 1 }, u)).body.data;
    await create({ localDate: day(2), sequenceNo: 1, planWeek: 1, repeatOf: first.clientId }, u);
    expect(await next()).toBe(2);
    // An off-plan row with a higher number (a future bug) still doesn't advance the plan
    await create({ localDate: day(3), sequenceNo: 5, planWeek: 2, ...ROUTINE }, u);
    expect(await next()).toBe(2);
    await create({ localDate: day(4), sequenceNo: 2, planWeek: 1 }, u);
    expect(await next()).toBe(3);
  });

  it('get_today: today’s repeat carries its kind and label', async () => {
    const u = await seedUser('Vic Sample');
    const today = new Date().toISOString().slice(0, 10);
    const source = (await create({ localDate: today, sequenceNo: 3, planWeek: 1, startedAt: new Date(Date.now() - 7200_000).toISOString() }, u)).body.data;
    await create({ localDate: today, sequenceNo: 3, planWeek: 1, startedAt: new Date().toISOString(), repeatOf: source.clientId }, u);
    const { raw } = await issueGrant(u, AREAS, 'nokaru.read');
    const out = okOf(await callTool(raw, 'get_today', {})) as { gymSession: { kind: string; repeatOfSession: number | null } };
    expect(out.gymSession).toMatchObject({ kind: 'repeat', repeatOfSession: 3 });
  });
});

describe('the flag (§6)', () => {
  it('gymRepeats: true', async () => {
    expect((await request().get('/api/app-config')).body.gymRepeats).toBe(true);
  });
});
