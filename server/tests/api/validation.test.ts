import { MAX_ITEMS } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };

const meal = TYPES.find((t) => t.name === 'meal-entry')!;
const weight = TYPES.find((t) => t.name === 'weight-entry')!;
const saved = TYPES.find((t) => t.name === 'saved-meal')!;

const item = { name: 'Egg', portion: '1 large', calories: 70, proteinG: 6 };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

const issuePaths = (body: { error?: { details?: { issues?: Array<{ path: unknown[] }> } } }) =>
  (body.error?.details?.issues ?? []).map((i) => i.path.join('.'));

describe('creates are validated against the shared *Input schemas', () => {
  it.each(TYPES.map((t) => [t.name, t] as const))('%s fixture is accepted', async (_n, t) => {
    expect((await request().post(t.path).set(as(A.token)).send({ data: t.input() })).status).toBe(201);
  });

  it.each([
    ['non-uuid clientId', meal, { clientId: 'abc' }, 'clientId'],
    ['impossible localDate', meal, { localDate: '2026-02-31' }, 'localDate'],
    ['servings 0', meal, { servings: 0 }, 'servings'],
    ['empty description', meal, { description: '' }, 'description'],
    ['whitespace description', meal, { description: '   ' }, 'description'],
    ['items not an array', meal, { items: { evil: true } }, 'items'],
    ['too many items', meal, { items: Array.from({ length: MAX_ITEMS + 1 }, () => item) }, 'items'],
    ['5,000 items', saved, { items: Array.from({ length: 5000 }, () => item) }, 'items'],
    ['weight 0', weight, { weightKg: 0 }, 'weightKg'],
    ['day-off note over 500', TYPES.find((t) => t.name === 'day-off')!, { note: 'x'.repeat(501) }, 'note'],
  ])('%s → 400 with issues[]', async (_label, t, patch, path) => {
    const res = await request().post(t.path).set(as(A.token)).send({ data: { ...t.input(), ...patch } });
    expect(res.status).toBe(400);
    expect(res.body.error.name).toBe('ValidationError');
    expect(issuePaths(res.body)).toContain(path);
  });

  it(`exactly ${MAX_ITEMS} items is accepted`, async () => {
    const res = await request()
      .post(meal.path)
      .set(as(A.token))
      .send({ data: { ...meal.input(), items: Array.from({ length: MAX_ITEMS }, () => item) } });
    expect(res.status).toBe(201);
  });

  it('strings arrive trimmed', async () => {
    const res = await request().post(meal.path).set(as(A.token)).send({ data: { ...meal.input(), description: '  Eggs  ' } });
    expect(res.body.data.description).toBe('Eggs');
  });

  it('a missing data payload is 400', async () => {
    expect((await request().post(meal.path).set(as(A.token)).send({})).status).toBe(400);
  });

  it('a dangling recipe or savedMeal id is stored as is, never a 500', async () => {
    const res = await request()
      .post(meal.path)
      .set(as(A.token))
      .send({ data: { ...meal.input(), source: 'recipe', recipe: 'gone0000000000000000000x', savedMeal: 'gone0000000000000000000y' } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ recipe: 'gone0000000000000000000x', savedMeal: 'gone0000000000000000000y' });
  });
});

describe('updates are validated with .partial()', () => {
  it('a valid partial update keeps the other fields', async () => {
    const created = await request().post(meal.path).set(as(A.token)).send({ data: meal.input() });
    const res = await request().put(`${meal.path}/${created.body.data.documentId}`).set(as(A.token)).send({ data: { slot: 'dinner' } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ slot: 'dinner', servings: created.body.data.servings, description: created.body.data.description });
  });

  it.each([
    [{ servings: 0 }, 'servings'],
    [{ description: ' ' }, 'description'],
    [{ localDate: '2026-02-31' }, 'localDate'],
    [{ items: 'nope' }, 'items'],
    [{ deletedAt: 'yesterday' }, 'deletedAt'],
  ])('%j → 400', async (patch, path) => {
    const created = await request().post(meal.path).set(as(A.token)).send({ data: meal.input() });
    const res = await request().put(`${meal.path}/${created.body.data.documentId}`).set(as(A.token)).send({ data: patch });
    expect(res.status).toBe(400);
    expect(issuePaths(res.body)).toContain(path);
  });
});

describe('clientId and owner are fixed after create', () => {
  it('a PUT with a new clientId is ignored: 200, stored value unchanged', async () => {
    const created = await request().post(weight.path).set(as(A.token)).send({ data: weight.input() });
    const res = await request()
      .put(`${weight.path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { clientId: uuid(), weightKg: 71 } });
    expect(res.status).toBe(200);
    const row = await getStrapi().db.query('api::weight-entry.weight-entry').findOne({ where: { documentId: created.body.data.documentId } });
    expect(row.clientId).toBe(created.body.data.clientId);
    expect(Number(row.weightKg)).toBe(71);
  });

  it("changing clientId to another user's value gives the same answer as a free value (no signal)", async () => {
    const theirs = await request().post(weight.path).set(as(B.token)).send({ data: weight.input() });
    const mine = await request().post(weight.path).set(as(A.token)).send({ data: weight.input() });
    const url = `${weight.path}/${mine.body.data.documentId}`;

    const taken = await request().put(url).set(as(A.token)).send({ data: { clientId: theirs.body.data.clientId, weightKg: 72 } });
    const free = await request().put(url).set(as(A.token)).send({ data: { clientId: uuid(), weightKg: 72 } });
    expect(taken.status).toBe(200);
    expect(free.status).toBe(200);
    expect(Object.keys(taken.body.data).sort()).toEqual(Object.keys(free.body.data).sort());
    expect(taken.body.data.clientId).toBe(mine.body.data.clientId);
  });
});
