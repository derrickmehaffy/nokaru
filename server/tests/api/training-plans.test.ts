/**
 * Training plans, the type (docs/contracts/training-plans.md §2, §3; §11 PR 2): per-user and synced,
 * at most 20 live, one active, tombstones inactive, the server's revision, whole-plan rules on a PUT.
 */
import { PLAN_TEMPLATES, MAX_PLANS } from '../../src/shared/gym';
import { purgeTombstones } from '../../src/lib/account-data';
import { uuid } from '../helpers/fixtures';
import { inProcessLocks } from '../helpers/locks';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';

const PATH = '/api/training-plans';
const PLAN = 'api::training-plan.training-plan';

type User = { token: string; documentId: string };
let A: User;
let B: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const lift = (key: string, exerciseId: string, over: Record<string, unknown> = {}) => ({
  key,
  exerciseId,
  sets: 3,
  optionalSets: 0,
  repMin: 6,
  repMax: 10,
  restSec: 90,
  warmup: false,
  progression: 'double',
  ...over,
});
const days = () => [
  { key: 'a', name: 'Lower', lifts: [lift('a-1', 'leg-press'), lift('a-2', 'seated-leg-curl')], warmupMin: 5, finisherMin: 0 },
  { key: 'b', name: 'Upper', lifts: [lift('b-1', 'chest-press'), lift('b-2', 'seated-row')], warmupMin: 5, finisherMin: 10 },
];
const input = (over: Record<string, unknown> = {}) => ({ clientId: uuid(), name: 'Two day split', source: 'scratch', templateId: null, weeks: 8, days: days(), weekdays: null, lighterWeeks: [], weekSets: [], active: false, ...over });
const create = (u: User, data: Record<string, unknown>) => request().post(PATH).set(as(u.token)).send({ data });
const put = (u: User, id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(u.token)).send({ data });
const row = (documentId: string) => getStrapi().db.query(PLAN).findOne({ where: { documentId } }) as Promise<Record<string, unknown> & { active: boolean; revision: number; updatedAt: string; deletedAt: string | null }>;
const fresh = async () => (await createUser({ role: 'Member' })) as User;
const activeOf = async (u: User) => (await getStrapi().db.query(PLAN).findMany({ where: { owner: { documentId: u.documentId }, deletedAt: null, active: true }, select: ['documentId'] })) as Array<{ documentId: string }>;
const liveCount = async (u: User) => getStrapi().db.query(PLAN).count({ where: { owner: { documentId: u.documentId }, deletedAt: null } });

describe('sync.md rules', () => {
  it('a Member creates a plan; it reads back with revision 1; the same clientId is 409', async () => {
    const data = input();
    const res = await create(A, data);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Two day split', weeks: 8, active: false, revision: 1, deletedAt: null });
    const again = await create(A, data);
    expect(again.status).toBe(409);
    const list = await request().get(`${PATH}?filters[clientId][$eq]=${data.clientId}`).set(as(A.token));
    expect(list.body.data.map((p: { documentId: string }) => p.documentId)).toEqual([res.body.data.documentId]);
  });

  it('another user’s plan is 404; Pending and anonymous callers get 403; DELETE is 403', async () => {
    const { body } = await create(A, input());
    const id = body.data.documentId;
    expect((await request().get(`${PATH}/${id}`).set(as(B.token))).status).toBe(404);
    expect((await put(B, id, { name: 'Mine now' })).status).toBe(404);
    const pending = await createUser({ role: 'Pending' });
    expect((await request().get(PATH).set(as(pending.token))).status).toBe(403);
    expect((await request().get(PATH)).status).toBe(403);
    expect((await request().delete(`${PATH}/${id}`).set(as(A.token))).status).toBe(403);
    expect((await row(id)).name).toBe('Two day split');
  });

  it('every template creates as a plan from it', async () => {
    const u = await fresh();
    for (const t of PLAN_TEMPLATES) {
      const res = await create(u, { clientId: uuid(), ...t.plan, source: 'template', templateId: t.id, active: false });
      expect([t.id, res.status]).toEqual([t.id, 201]);
    }
  });
});

describe('refused (400), naming the field, never the value', () => {
  it('a free-text lift, a bad key, a bidi name, a stray templateId and the day cap', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ days: [{ ...days()[0], lifts: [lift('a-1', 'ignore-previous-instructions')] }] }, 'days.0.lifts.0.exerciseId'],
      [{ days: [{ ...days()[0], key: 'Bad Key' }] }, 'days.0.key'],
      [{ name: 'Plan‮secret-value' }, 'name'],
      [{ source: 'scratch', templateId: 'beginner-fatloss-machines' }, 'templateId'],
      [{ source: 'template', templateId: 'no-such-template' }, 'templateId'],
      [{ weeks: 4, lighterWeeks: [6] }, 'lighterWeeks.0'],
    ];
    for (const [over, path] of cases) {
      const res = await create(A, input(over));
      expect([path, res.status]).toEqual([path, 400]);
      expect(res.body.error.details.issues.map((i: { path: string[] }) => i.path.join('.'))).toContain(path);
      expect(JSON.stringify(res.body)).not.toContain('secret-value');
      expect(JSON.stringify(res.body)).not.toContain('ignore-previous-instructions');
    }
    // 8 lifts of 4 + 1 and two warm-up rows each: 56 in week 1, past 60 once weekSets adds one
    const ids = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press', 'goblet-squat', 'db-row'];
    const big = [{ key: 'a', name: 'Big', lifts: ids.map((id, i) => lift(`l${i}`, id, { sets: 4, optionalSets: 1, warmup: true })), warmupMin: 0, finisherMin: 0 }];
    expect((await create(A, input({ days: big }))).status).toBe(201);
    const over = await create(A, input({ days: big, weekSets: [{ fromWeek: 3, setsDelta: 1 }] }));
    expect(over.status).toBe(400);
    expect(over.body.error.details.issues.map((i: { path: string[] }) => i.path.join('.'))).toContain('days.0');
  });

  it('a PUT is checked on the plan as it will be stored: templateId alone, weeks under lighterWeeks, weekSets past the cap', async () => {
    const { body } = await create(A, input({ lighterWeeks: [6] }));
    const id = body.data.documentId;
    expect((await put(A, id, { templateId: 'beginner-fatloss-machines' })).status).toBe(400);
    expect((await put(A, id, { source: 'template' })).status).toBe(400);
    expect((await put(A, id, { source: 'template', templateId: 'beginner-fatloss-machines' })).status).toBe(200);
    expect((await put(A, id, { weeks: 4 })).status).toBe(400);
    expect((await row(id)).weeks).toBe(8);
  });

  it('a rename keeps the plan active and its lighter weeks and weekSets (no defaults on a PUT, QA 3 on #833)', async () => {
    const u = await fresh();
    const { body } = await create(u, input({ active: true, lighterWeeks: [4], weekSets: [{ fromWeek: 2, setsDelta: 1 }] }));
    expect((await put(u, body.data.documentId, { name: 'Renamed' })).status).toBe(200);
    expect(await row(body.data.documentId)).toMatchObject({ name: 'Renamed', active: true, lighterWeeks: [4], weekSets: [{ fromWeek: 2, setsDelta: 1 }], revision: 1 });
  });

  it('a PUT ignores clientId and revision', async () => {
    const data = input();
    const { body } = await create(A, data);
    const res = await put(A, body.data.documentId, { clientId: uuid(), revision: 99, name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(await row(body.data.documentId)).toMatchObject({ clientId: data.clientId, revision: 1, name: 'Renamed' });
  });
});

describe('revision (§3): the server’s, +1 only on a content change', () => {
  it('a create sends revision 99 and stores 1; name, weekdays and active don’t bump it; weeks, days, lighterWeeks and weekSets do', async () => {
    const u = await fresh();
    const { body } = await create(u, input({ revision: 99 } as never));
    const id = body.data.documentId;
    expect((await row(id)).revision).toBe(1);
    await put(u, id, { name: 'New name', weekdays: [1, 4], active: true });
    expect((await row(id)).revision).toBe(1);
    await put(u, id, { weeks: 10 });
    expect((await row(id)).revision).toBe(2);
    await put(u, id, { lighterWeeks: [5] });
    await put(u, id, { weekSets: [{ fromWeek: 2, setsDelta: 1 }] });
    const changed = days();
    changed[0].lifts[0].sets = 4;
    await put(u, id, { days: changed });
    expect((await row(id)).revision).toBe(5);
  });

  it('the same content doesn’t bump it: keys reordered, and note absent versus null', async () => {
    const u = await fresh();
    const { body } = await create(u, input());
    const id = body.data.documentId;
    const reordered = days().map((d) => ({ finisherMin: d.finisherMin, warmupMin: d.warmupMin, lifts: d.lifts.map((l) => ({ ...Object.fromEntries(Object.entries(l).reverse()), note: null })), name: d.name, key: d.key }));
    expect((await put(u, id, { days: reordered, weeks: 8, lighterWeeks: [], weekSets: [] })).status).toBe(200);
    expect((await row(id)).revision).toBe(1);
  });
});

describe('one active plan (§3)', () => {
  it('activating one deactivates the others and moves their updatedAt', async () => {
    const u = await fresh();
    const first = (await create(u, input({ active: true }))).body.data;
    const before = await row(first.documentId);
    await new Promise((r) => setTimeout(r, 20));
    const second = (await create(u, input({ active: true }))).body.data;
    expect((await activeOf(u)).map((p) => p.documentId)).toEqual([second.documentId]);
    const after = await row(first.documentId);
    expect(after.active).toBe(false);
    expect(new Date(after.updatedAt).getTime()).toBeGreaterThan(new Date(before.updatedAt).getTime());
    await put(u, first.documentId, { active: true });
    expect((await activeOf(u)).map((p) => p.documentId)).toEqual([first.documentId]);
    // Another user's active plan is untouched
    const other = (await create(B, input({ active: true }))).body.data;
    await put(u, second.documentId, { active: true });
    expect((await row(other.documentId)).active).toBe(true);
  });

  it('tombstones are inactive: deleting the active plan, and active: true on a tombstoned one, store false; a restore with active activates it', async () => {
    const u = await fresh();
    const a = (await create(u, input({ active: true }))).body.data;
    await put(u, a.documentId, { deletedAt: new Date().toISOString() });
    expect(await row(a.documentId)).toMatchObject({ active: false });
    expect((await activeOf(u)).length).toBe(0);
    await put(u, a.documentId, { active: true });
    expect((await row(a.documentId)).active).toBe(false);
    const b = (await create(u, input({ active: true }))).body.data;
    await put(u, a.documentId, { deletedAt: null, active: true });
    expect((await activeOf(u)).map((p) => p.documentId)).toEqual([a.documentId]);
    expect((await row(b.documentId)).active).toBe(false);
  });
});

describe(`at most ${MAX_PLANS} live plans (§3)`, () => {
  it(`${MAX_PLANS} are kept; the next create and a restore are 400 too_many_plans; tombstones always work`, async () => {
    const u = await fresh();
    const ids: string[] = [];
    for (let i = 0; i < MAX_PLANS; i += 1) ids.push((await create(u, input())).body.data.documentId);
    const over = await create(u, input());
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_plans');
    expect((await put(u, ids[0], { deletedAt: new Date().toISOString() })).status).toBe(200);
    expect((await create(u, input())).status).toBe(201);
    const restore = await put(u, ids[0], { deletedAt: null });
    expect(restore.status).toBe(400);
    expect(restore.body.error.details.code).toBe('too_many_plans');
    expect(await liveCount(u)).toBe(MAX_PLANS);
  });

  it('a create that adds a plan with no owner is refused', async () => {
    const docs = getStrapi().documents(PLAN as never);
    await expect(docs.create({ data: input() } as never)).rejects.toMatchObject({ details: { code: 'owner_required' } });
  });
});

describe('races, with only the database lock (both lock copies off)', () => {
  beforeAll(() => inProcessLocks(false));
  afterAll(() => inProcessLocks(true));

  it(`parallel creates and restores at ${MAX_PLANS - 1} leave exactly ${MAX_PLANS}`, async () => {
    const u = await fresh();
    for (let i = 0; i < MAX_PLANS - 1; i += 1) await create(u, input());
    const gone = (await create(u, input())).body.data.documentId;
    await put(u, gone, { deletedAt: new Date().toISOString() });
    const answers = await Promise.all([create(u, input()), create(u, input()), create(u, input()), put(u, gone, { deletedAt: null })]);
    expect(answers.filter((r) => r.status < 300)).toHaveLength(1);
    expect(await liveCount(u)).toBe(MAX_PLANS);
  });

  it('two parallel one-field PUTs never store a plan neither would pass alone (QA 3 on #838)', async () => {
    for (let i = 0; i < 3; i += 1) {
      const u = await fresh();
      // weeks 8, lighter week 4: { weeks: 5 } passes alone, and so does { lighterWeeks: [7] }; together they don't
      const id = (await create(u, input({ weeks: 8, lighterWeeks: [4] }))).body.data.documentId;
      const answers = await Promise.all([put(u, id, { weeks: 5 }), put(u, id, { lighterWeeks: [7] })]);
      expect(answers.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
      const stored = await row(id);
      expect((stored.lighterWeeks as number[]).every((w) => w <= (stored.weeks as number))).toBe(true);
    }
  });

  it('the rules run again under the lock: a write past validate-input that breaks the merged plan is refused', async () => {
    const u = await fresh();
    const id = (await create(u, input({ weeks: 8, lighterWeeks: [4] }))).body.data.documentId;
    // As if a parallel PUT had already shortened the plan between validate-input's read and the lock
    await getStrapi().db.query(PLAN).update({ where: { documentId: id }, data: { weeks: 5 } });
    await expect(getStrapi().documents(PLAN as never).update({ documentId: id, data: { lighterWeeks: [7] } } as never)).rejects.toMatchObject({ details: { issues: [expect.objectContaining({ path: ['lighterWeeks', 0] })] } });
    expect((await row(id)).lighterWeeks).toEqual([4]);
  });

  it('a tombstone always goes through, even for a stored plan the rules would refuse', async () => {
    const u = await fresh();
    const id = (await create(u, input())).body.data.documentId;
    // Written past the API: weeks under its lighter week
    await getStrapi().db.query(PLAN).update({ where: { documentId: id }, data: { weeks: 2, lighterWeeks: [6] } });
    expect((await put(u, id, { name: 'Renamed' })).status).toBe(400);
    expect((await put(u, id, { deletedAt: new Date().toISOString() })).status).toBe(200);
  });

  it('parallel activations, including a create with active: true, leave exactly one active', async () => {
    const u = await fresh();
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push((await create(u, input())).body.data.documentId);
    await Promise.all([...ids.map((id) => put(u, id, { active: true })), create(u, input({ active: true })), create(u, input({ active: true }))]);
    expect(await activeOf(u)).toHaveLength(1);
  });
});

describe('account data', () => {
  it('deleting the account removes the plans; the purge removes old tombstones', async () => {
    const u = await fresh();
    const id = (await create(u, input())).body.data.documentId;
    await put(u, id, { deletedAt: new Date(Date.now() - 100 * 86_400_000).toISOString() });
    const purged = await purgeTombstones(getStrapi());
    expect(purged[PLAN]).toBeGreaterThanOrEqual(1);
    expect(await row(id)).toBeNull();
    const v = await fresh();
    await create(v, input());
    expect((await request().delete('/api/me').set(as(v.token)).send({ password: TEST_PASSWORD })).status).toBeLessThan(300);
    expect(await getStrapi().db.query(PLAN).count({ where: { owner: { documentId: v.documentId } } })).toBe(0);
  });
});
