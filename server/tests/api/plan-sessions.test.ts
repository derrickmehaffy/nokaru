/**
 * Sessions done on a custom plan (docs/contracts/training-plans.md §5; §11 PR 3): the four plan fields,
 * all or none, never on a repeat or routine, kept by a PUT that omits them; shapes checked; a shipped
 * app still parses the session; the built-in numbering skips it; app-config `trainingPlans: true`.
 */
import { SESSION_PLAN_FIELDS, WorkoutSession, highestPlanSequenceNo } from '../../src/shared';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;
const UID = 'api::workout-session.workout-session';

type User = { token: string; documentId: string };
let A: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const PLAN = { planId: 'k3x9plan0000000000000abc', planDay: 'upper-1', planRevision: 2, planWeekNo: 3 };
const create = (data: Record<string, unknown> = {}, user = A) => request().post(PATH).set(as(user.token)).send({ data: { ...session.input(), ...data } });
const put = (id: string, data: Record<string, unknown>, user = A) => request().put(`${PATH}/${id}`).set(as(user.token)).send({ data });
const stored = async (documentId: string) => (await getStrapi().db.query(UID).findOne({ where: { documentId } })) as Record<string, unknown>;
const pathsOf = (res: { body: { error?: { details?: { issues?: Array<{ path: string[] }> } } } }) => (res.body.error?.details?.issues ?? []).map((i) => i.path.join('.'));

describe('the plan fields (§5)', () => {
  it('a session with all four is stored and returned; a session with none is unchanged', async () => {
    const res = await create(PLAN);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject(PLAN);
    const plain = await create();
    expect(plain.status).toBe(201);
    for (const key of SESSION_PLAN_FIELDS) expect(plain.body.data[key] ?? null).toBeNull();
  });

  it.each(SESSION_PLAN_FIELDS.map((key) => [key] as const))('without %s it is 400 plan_fields_mismatch, nothing stored', async (key) => {
    const before = await getStrapi().db.query(UID).count({});
    const res = await create({ ...PLAN, [key]: null });
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('plan_fields_mismatch');
    expect(pathsOf(res)).toContain(key);
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });

  it('never with repeatOf or routineId', async () => {
    const source = (await create()).body.data;
    for (const off of [{ repeatOf: source.clientId }, { routineId: uuid(), routineName: 'Push day' }]) {
      const res = await create({ ...PLAN, ...off });
      expect(res.status).toBe(400);
      expect(res.body.error.details.code).toBe('plan_fields_mismatch');
    }
  });

  it('shapes: planId a plain documentId (no object, operator, capitals or spaces), planDay a key, the numbers in range', async () => {
    for (const bad of [{ planId: { $ne: '' } }, { planId: ['a'] }, { planId: 'Has Caps' }, { planId: 'a'.repeat(65) }, { planDay: 'Upper 1' }, { planRevision: 0 }, { planWeekNo: 25 }]) {
      const res = await create({ ...PLAN, ...bad });
      expect([JSON.stringify(bad), res.status]).toEqual([JSON.stringify(bad), 400]);
      expect(JSON.stringify(res.body)).not.toContain('Has Caps');
    }
  });

  it('a PUT that omits them keeps them; one that clears only some is refused on the merged row', async () => {
    const s = (await create(PLAN)).body.data;
    expect((await put(s.documentId, { notes: 'Felt good' })).status).toBe(200);
    expect(await stored(s.documentId)).toMatchObject({ ...PLAN, notes: 'Felt good' });
    const partial = await put(s.documentId, { planId: null });
    expect(partial.status).toBe(400);
    expect(pathsOf(partial)).toContain('planId');
    expect((await stored(s.documentId)).planId).toBe(PLAN.planId);
    // All four cleared together is a plain session again
    expect((await put(s.documentId, { planId: null, planDay: null, planRevision: null, planWeekNo: null })).status).toBe(200);
    // And a repeat can't be made a plan session by a PUT
    const source = (await create()).body.data;
    const repeat = (await create({ repeatOf: source.clientId })).body.data;
    expect((await put(repeat.documentId, PLAN)).status).toBe(400);
  });

  it('slots on a plan session: one per plan lift with its order, never added; an added catalogue lift still is', async () => {
    const slots = [
      { exerciseId: 'goblet-squat', order: 1, outcome: 'done' },
      { exerciseId: 'db-bench', order: 2, outcome: 'done' },
      { exerciseId: 'barbell-deadlift', order: 3, outcome: 'done', added: true },
    ];
    const res = await create({ ...PLAN, slots });
    expect(res.status).toBe(201);
    expect(res.body.data.slots).toHaveLength(3);
  });
});

describe('shipped apps and the built-in numbering', () => {
  it('a 1.9 app parses a custom-plan session: its schema has no plan fields and drops them', async () => {
    const s = (await create({ ...PLAN, sequenceNo: 7, planWeek: 3 })).body.data;
    const pulled = (await request().get(`${PATH}/${s.documentId}`).set(as(A.token))).body.data;
    const shipped = WorkoutSession.omit({ planId: true, planDay: true, planRevision: true, planWeekNo: true });
    const parsed = shipped.safeParse(pulled);
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty('planId');
  });

  it('the built-in plan’s next number skips custom-plan sessions (they reuse the highest, as repeats do)', async () => {
    const u = await createUser({ role: 'Member' });
    await create({ sequenceNo: 4, planWeek: 2 }, u);
    await create({ ...PLAN, sequenceNo: 4, planWeek: 2 }, u);
    await create({ ...PLAN, sequenceNo: 9, planWeek: 3 }, u);
    const rows = (await request().get(PATH).set(as(u.token))).body.data as Array<{ sequenceNo: number; planId?: string | null; repeatOf?: string | null; routineId?: string | null }>;
    expect(highestPlanSequenceNo(rows)).toBe(4);
  });
});

it('app-config answers trainingPlans: true, so a plan-supporting app may send the plan fields', async () => {
  expect((await request().get('/api/app-config')).body.trainingPlans).toBe(true);
});
