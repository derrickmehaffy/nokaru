/**
 * Saved warm-up templates per lift (docs/contracts/warmup-templates.md, #976): per-user, synced, one
 * live row per lift, 1–2 rising { pct, reps } sets, at most 200 live rows, strict, no connector.
 */
import { EXERCISE_LIBRARY, MAX_WARMUP_TEMPLATES, exerciseLoad, isWarmupTemplateLift } from '../../src/shared/gym';
import { uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { TEST_PASSWORD, as, createUser } from '../helpers/users';

const PATH = '/api/warmup-templates';
const UID = 'api::warmup-template.warmup-template';
/** Template lifts: the library's mains and swaps, then the catalogue, external-load only. */
const LIFTS = [
  ...new Set([
    ...(EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((w) => w.id)]),
    ...(EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id),
  ]),
].filter(isWarmupTemplateLift);
const ALL = [
  ...(EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((w) => w.id)]),
  ...(EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id),
];
const MAIN = (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string }>).map((e) => e.id).find(isWarmupTemplateLift)!;
const CATALOG = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id).find((id) => id !== MAIN && isWarmupTemplateLift(id))!;
const BODYWEIGHT = ALL.find((id) => exerciseLoad(id) === 'bodyweight')!;
const BAND = ALL.find((id) => exerciseLoad(id) === 'band')!;
const RAMP = [
  { pct: 50, reps: 5 },
  { pct: 75, reps: 3 },
];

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

const input = (exerciseId: string, over: Record<string, unknown> = {}) => ({ clientId: uuid(), exerciseId, sets: RAMP, ...over });
const create = (u: User, data: Record<string, unknown>) => request().post(PATH).set(as(u.token)).send({ data });
const put = (u: User, id: string, data: Record<string, unknown>) => request().put(`${PATH}/${id}`).set(as(u.token)).send({ data });
const liveCount = async (u: User) => getStrapi().db.query(UID).count({ where: { owner: { documentId: u.documentId }, deletedAt: null } });
const fresh = async () => (await createUser({ role: 'Member' })) as User;
const now = () => new Date().toISOString();

/**
 * Live rows written straight to the table, past every middleware: there are fewer template lifts
 * than the cap today (one live row per lift), so the cap tests fill the rest, each with its own
 * placeholder id that needn't pass the lift rules, so the next real create meets the cap, not a 409.
 */
const fill = async (u: User, n: number) => {
  const { id } = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: u.documentId }, select: ['id'] })) as { id: number };
  for (let i = 0; i < n; i++) await getStrapi().db.query(UID).create({ data: { owner: id, clientId: uuid(), exerciseId: `filler-${i}`, sets: RAMP } });
};

it('the library has the lifts these tests need', () => {
  expect([MAIN, CATALOG, BODYWEIGHT, BAND].every(Boolean)).toBe(true);
  expect(exerciseLoad('assisted-pullup')).toBe('assisted');
  expect(LIFTS.length).toBeGreaterThan(12);
});

describe('stored, pulled and tombstoned', () => {
  it('a Member saves a template; it reads back and pulls as sent; a tombstone removes it from live', async () => {
    const res = await create(A, input(MAIN));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ exerciseId: MAIN, sets: RAMP, deletedAt: null });
    const id = res.body.data.documentId as string;
    expect((await request().get(`${PATH}/${id}`).set(as(A.token))).body.data.sets).toEqual(RAMP);
    const pull = await request().get(PATH).set(as(A.token)).query({ 'pagination[pageSize]': 200 });
    expect(pull.body.data.map((r: { documentId: string }) => r.documentId)).toContain(id);
    const gone = await put(A, id, { deletedAt: now() });
    expect(gone.status).toBe(200);
    expect(gone.body.data.deletedAt).not.toBeNull();
  });

  it('one set, and a catalogue lift, are accepted', async () => {
    const u = await fresh();
    const res = await create(u, input(CATALOG, { sets: [{ pct: 60, reps: 4 }] }));
    expect(res.status).toBe(201);
    expect(res.body.data.sets).toEqual([{ pct: 60, reps: 4 }]);
  });

  it('an update replaces sets whole; one without sets keeps them; exerciseId is fixed at create', async () => {
    const u = await fresh();
    const id = (await create(u, input(MAIN))).body.data.documentId as string;
    const replaced = await put(u, id, { sets: [{ pct: 40, reps: 8 }] });
    expect(replaced.status).toBe(200);
    expect(replaced.body.data.sets).toEqual([{ pct: 40, reps: 8 }]);
    const moved = await put(u, id, { exerciseId: CATALOG });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ exerciseId: MAIN, sets: [{ pct: 40, reps: 8 }] });
  });

  it('an update checks sets as a create does', async () => {
    const u = await fresh();
    const id = (await create(u, input(MAIN))).body.data.documentId as string;
    const res = await put(u, id, { sets: [{ pct: 80, reps: 3 }, { pct: 60, reps: 5 }] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details.issues)).toContain('pct');
  });

  it('another user’s template is 404; Pending and anonymous callers get 403', async () => {
    const res = await create(A, input(CATALOG));
    expect((await request().get(`${PATH}/${res.body.data.documentId}`).set(as(B.token))).status).toBe(404);
    expect([403, 404]).toContain((await put(B, res.body.data.documentId, { deletedAt: now() })).status);
    const pending = await createUser({ role: 'Pending' });
    expect((await create(pending, input(MAIN))).status).toBe(403);
    expect((await request().post(PATH).send({ data: input(MAIN) })).status).toBe(403);
  });
});

describe('refused (400), naming the field only', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['an id outside the plan lifts', { exerciseId: 'not-a-plan-lift' }, 'exerciseId'],
    ['an assisted lift (QA 3 on #1183)', { exerciseId: 'assisted-pullup' }, 'exerciseId'],
    ['a bodyweight lift', { exerciseId: BODYWEIGHT }, 'exerciseId'],
    ['a band lift', { exerciseId: BAND }, 'exerciseId'],
    ['an empty sets', { sets: [] }, 'sets'],
    ['three sets', { sets: [{ pct: 40, reps: 5 }, { pct: 60, reps: 3 }, { pct: 80, reps: 1 }] }, 'sets'],
    ['no sets', { sets: undefined }, 'sets'],
    ['pct 15', { sets: [{ pct: 15, reps: 5 }] }, 'pct'],
    ['pct 100', { sets: [{ pct: 100, reps: 5 }] }, 'pct'],
    ['pct 52', { sets: [{ pct: 52, reps: 5 }] }, 'pct'],
    ['pct 50.5', { sets: [{ pct: 50.5, reps: 5 }] }, 'pct'],
    ['reps 0', { sets: [{ pct: 50, reps: 0 }] }, 'reps'],
    ['reps 21', { sets: [{ pct: 50, reps: 21 }] }, 'reps'],
    ['reps 2.5', { sets: [{ pct: 50, reps: 2.5 }] }, 'reps'],
    ['a missing reps', { sets: [{ pct: 50 }] }, 'reps'],
    ['equal pct', { sets: [{ pct: 50, reps: 5 }, { pct: 50, reps: 3 }] }, 'pct'],
    ['falling pct', { sets: [{ pct: 70, reps: 5 }, { pct: 40, reps: 3 }] }, 'pct'],
    ['an extra key in a set', { sets: [{ pct: 50, reps: 5, weight: 60 }] }, 'sets'],
    ['an extra key on the template', { note: 'not-stored-text' }, ''],
  ])('%s', async (_label, over, field) => {
    const u = await fresh();
    const res = await create(u, input(MAIN, over));
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details.issues)).toContain(field);
    expect(JSON.stringify(res.body)).not.toContain('not-a-plan-lift');
    expect(JSON.stringify(res.body)).not.toContain('not-stored-text');
    expect(await liveCount(u)).toBe(0);
  });

  it('rising pct is refused at the later set', async () => {
    const res = await create(await fresh(), input(MAIN, { sets: [{ pct: 70, reps: 5 }, { pct: 40, reps: 3 }] }));
    expect(res.body.error.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: ['sets', 1, 'pct'] })]));
  });
});

describe('one live row per lift (sync.md natural key)', () => {
  it('a second live row for one lift is 409 already_exists with the existing row; after a tombstone it’s free', async () => {
    const u = await fresh();
    const first = await create(u, input(MAIN));
    const again = await create(u, input(MAIN));
    expect(again.status).toBe(409);
    expect(again.body.error.details).toEqual({ code: 'already_exists', field: 'exerciseId', documentId: first.body.data.documentId, clientId: first.body.data.clientId });
    await put(u, first.body.data.documentId, { deletedAt: now() });
    expect((await create(u, input(MAIN))).status).toBe(201);
  });

  it('a revive onto a live lift is 409; a revive of a free one is 200', async () => {
    const u = await fresh();
    const old = await create(u, input(CATALOG));
    await put(u, old.body.data.documentId, { deletedAt: now() });
    const live = await create(u, input(CATALOG));
    const revive = await put(u, old.body.data.documentId, { deletedAt: null });
    expect(revive.status).toBe(409);
    expect(revive.body.error.details).toMatchObject({ code: 'already_exists', field: 'exerciseId', documentId: live.body.data.documentId });
    await put(u, live.body.data.documentId, { deletedAt: now() });
    expect((await put(u, old.body.data.documentId, { deletedAt: null })).status).toBe(200);
  });

  it('another user may save one for the same lift', async () => {
    expect((await create(await fresh(), input(LIFTS[5]))).status).toBe(201);
    expect((await create(await fresh(), input(LIFTS[5]))).status).toBe(201);
  });
});

describe(`at most ${MAX_WARMUP_TEMPLATES} live rows`, () => {
  it(`at ${MAX_WARMUP_TEMPLATES - 1} the next is stored; past ${MAX_WARMUP_TEMPLATES} is 400 too_many_warmup_templates; a tombstone frees a place`, async () => {
    const u = await fresh();
    await fill(u, MAX_WARMUP_TEMPLATES - 1);
    const last = await create(u, input(LIFTS[0]));
    expect(last.status).toBe(201);
    const over = await create(u, input(LIFTS[1]));
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_warmup_templates');
    expect(await liveCount(u)).toBe(MAX_WARMUP_TEMPLATES);
    expect((await put(u, last.body.data.documentId, { deletedAt: now() })).status).toBe(200);
    expect((await create(u, input(LIFTS[1]))).status).toBe(201);
  });

  it('a revive past the cap is 400 too_many_warmup_templates; tombstones always work', async () => {
    const u = await fresh();
    const old = await create(u, input(LIFTS[2]));
    await put(u, old.body.data.documentId, { deletedAt: now() });
    await fill(u, MAX_WARMUP_TEMPLATES);
    const revive = await put(u, old.body.data.documentId, { deletedAt: null });
    expect(revive.status).toBe(400);
    expect(revive.body.error.details.code).toBe('too_many_warmup_templates');
  });
});

describe('the owner (fail closed)', () => {
  it('a create that adds a live row with no owner is refused, never let through unchecked', async () => {
    const docs = getStrapi().documents(UID as never);
    const before = await getStrapi().db.query(UID).count({});
    await expect(docs.create({ data: { clientId: uuid(), exerciseId: MAIN, sets: RAMP } } as never)).rejects.toMatchObject({ details: { code: 'owner_required' } });
    await expect(docs.create({ data: { clientId: uuid(), exerciseId: MAIN, sets: RAMP, owner: 'no-such-user' } } as never)).rejects.toMatchObject({ details: { code: 'owner_required' } });
    expect(await getStrapi().db.query(UID).count({})).toBe(before);
  });
});

describe('account data', () => {
  it('deleting the account removes the templates', async () => {
    const u = await fresh();
    await create(u, input(MAIN));
    expect(await liveCount(u)).toBe(1);
    expect((await request().delete('/api/me').set(as(u.token)).send({ password: TEST_PASSWORD })).status).toBeLessThan(300);
    expect(await getStrapi().db.query(UID).count({ where: { owner: { documentId: u.documentId } } })).toBe(0);
  });
});

it('app-config doesn’t announce warmupTemplates until the app half merges', async () => {
  expect((await request().get('/api/app-config')).body.warmupTemplates).toBeUndefined();
});
