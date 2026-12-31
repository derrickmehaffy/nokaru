/**
 * gym.md "Added lifts in `slots`", Edit sets on a finished session (#1201, PM decision 2026-12-30):
 * a PUT that sends `sets` without `slots` keeps the stored `slots` in step with an added or renamed
 * added lift. Plan-slot entries are never touched, and the PUT is never refused for it. Figures are
 * made up (kg, odd steps).
 */
import { TYPES } from '../helpers/fixtures';
import { seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;
const UID = 'api::workout-session.workout-session';

let A: McpUser;

beforeAll(async () => {
  await setupStrapi();
  A = await seedUser('Sol Slots');
});
afterAll(async () => {
  await teardownStrapi();
});

const set = (exerciseId: string, setIndex: number, weight: number, over: Record<string, unknown> = {}) => ({ exerciseId, swapId: null, setIndex, warmup: false, weight, unit: 'kg', reps: 9, done: true, doneAt: null, hr: null, ...over });
const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const PLAN_SETS = [set('chest-press', 0, 31.5), set('chest-press', 1, 31.5), set('lat-pulldown', 0, 27.5)];
const PLAN_SLOTS = [
  { exerciseId: 'chest-press', outcome: 'done', order: 1 },
  { exerciseId: 'lat-pulldown', outcome: 'done', order: 2 },
];
const ADDED = { exerciseId: 'face-pull', added: true, outcome: 'done', order: 3 };

async function create(sets: unknown[], slots: unknown[] | null, over: Record<string, unknown> = {}) {
  const res = await request()
    .post(PATH)
    .set(as(A.token))
    .send({ data: { ...session.input(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sets, ...(slots ? { slots } : {}), ...over } });
  expect(res.status).toBeLessThan(300);
  return res.body.data.documentId as string;
}
const put = (id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(A.token)).send({ data });
const slotsOf = async (documentId: string) => ((await getStrapi().db.query(UID).findOne({ where: { documentId }, select: ['slots'] })) as { slots: unknown }).slots;

describe('a finished session’s slots follow Edit sets', () => {
  it('an added lift gets its entry, done, at the next order', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    expect((await put(id, { sets: [...PLAN_SETS, set('face-pull', 0, 9.5)] })).status).toBe(200);
    expect(await slotsOf(id)).toEqual([...PLAN_SLOTS, ADDED]);
  });

  it('a renamed added lift’s entry moves to the new id and keeps its outcome and order', async () => {
    const id = await create([...PLAN_SETS, set('face-pull', 0, 9.5)], [...PLAN_SLOTS, ADDED]);
    expect((await put(id, { sets: [...PLAN_SETS, set('db-row', 0, 13)] })).status).toBe(200);
    expect(await slotsOf(id)).toEqual([...PLAN_SLOTS, { ...ADDED, exerciseId: 'db-row' }]);
  });

  it('a skipped added entry stays as it is, and the new lift is appended (QA 3 on #1202)', async () => {
    const skipped = { exerciseId: 'face-pull', added: true, outcome: 'skipped', reason: 'time' };
    const id = await create(PLAN_SETS, [...PLAN_SLOTS, skipped]);
    expect((await put(id, { sets: [...PLAN_SETS, set('db-row', 0, 13)] })).status).toBe(200);
    expect(await slotsOf(id)).toEqual([...PLAN_SLOTS, skipped, { exerciseId: 'db-row', added: true, outcome: 'done', order: 3 }]);
  });

  it('a lift that is another set’s swapId gets no entry', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    const sets = [...PLAN_SETS.map((s) => (s.exerciseId === 'chest-press' ? { ...s, swapId: 'db-bench' } : s)), set('db-bench', 0, 11.5)];
    expect((await put(id, { sets })).status).toBe(200);
    expect(await slotsOf(id)).toEqual(PLAN_SLOTS);
  });

  it('a plan-slot swap changes no entry', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    const swapped = PLAN_SETS.map((s) => (s.exerciseId === 'chest-press' ? { ...s, swapId: 'db-bench' } : s));
    expect((await put(id, { sets: swapped })).status).toBe(200);
    expect(await slotsOf(id)).toEqual(PLAN_SLOTS);
  });

  it('two new lifts with one vanished: both appended, the vanished entry stays', async () => {
    const id = await create([...PLAN_SETS, set('face-pull', 0, 9.5)], [...PLAN_SLOTS, ADDED]);
    expect((await put(id, { sets: [...PLAN_SETS, set('db-row', 0, 13), set('chest-dip', 0, 0)] })).status).toBe(200);
    expect(await slotsOf(id)).toEqual([...PLAN_SLOTS, ADDED, { exerciseId: 'db-row', added: true, outcome: 'done', order: 4 }, { exerciseId: 'chest-dip', added: true, outcome: 'done', order: 5 }]);
  });

  it('no entry for a plan slot id, a lift with no done working set, or a non-catalogue id', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    const sets = [...PLAN_SETS, set('leg-press', 0, 61), set('db-row', 0, 13, { done: false, reps: null }), set('face-pull', 0, 4.5, { warmup: true })];
    expect((await put(id, { sets })).status).toBe(200);
    expect(await slotsOf(id)).toEqual(PLAN_SLOTS);
  });

  it('a set exerciseId naming an Object.prototype member never becomes an entry (Security on #1202)', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    const sets = [...PLAN_SETS, set('__proto__', 0, 9.5), set('constructor', 0, 9.5), set('toString', 0, 9.5), set('hasOwnProperty', 0, 9.5)];
    expect((await put(id, { sets })).status).toBeLessThan(500);
    expect(await slotsOf(id)).toEqual(PLAN_SLOTS);
  });

  it('at 20 entries the stored slots are kept and the sets still save', async () => {
    const full = Array.from({ length: 20 }, (_, i) => ({ exerciseId: `lift-${String.fromCharCode(97 + i)}`, outcome: 'done', order: i + 1 }));
    const id = await create(PLAN_SETS, full);
    const res = await put(id, { sets: [...PLAN_SETS, set('face-pull', 0, 9.5)] });
    expect(res.status).toBe(200);
    expect(res.body.data.sets).toHaveLength(4);
    expect(await slotsOf(id)).toEqual(full);
  });

  it('a sent slots is stored as sent', async () => {
    const id = await create(PLAN_SETS, PLAN_SLOTS);
    const sent = [{ exerciseId: 'chest-press', outcome: 'done', order: 1 }];
    expect((await put(id, { sets: [...PLAN_SETS, set('face-pull', 0, 9.5)], slots: sent })).status).toBe(200);
    expect(await slotsOf(id)).toEqual(sent);
  });

  it('an unfinished session and one without slots are untouched', async () => {
    const open = await create(PLAN_SETS, PLAN_SLOTS);
    await getStrapi().db.query(UID).update({ where: { documentId: open }, data: { endedAt: null } });
    expect((await put(open, { sets: [...PLAN_SETS, set('face-pull', 0, 9.5)] })).status).toBe(200);
    expect(await slotsOf(open)).toEqual(PLAN_SLOTS);
    const none = await create(PLAN_SETS, null);
    expect((await put(none, { sets: [...PLAN_SETS, set('face-pull', 0, 9.5)] })).status).toBe(200);
    expect((await slotsOf(none)) ?? null).toBeNull();
  });
});
