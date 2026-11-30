/** Saved meals: totals follow the items on an edit, and at most MAX_SAVED_MEALS live per owner. */
import { MAX_SAVED_MEALS } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const saved = TYPES.find((t) => t.name === 'saved-meal')!;
const SAVED = 'api::saved-meal.saved-meal';

const egg = { name: 'Egg', portion: '1 large', calories: 70, proteinG: 6.3 };
const toast = { name: 'Toast', portion: '1 slice', calories: 80, proteinG: 2.6 };

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

describe('totals follow the items on an edit (the meal-entry rule)', () => {
  let user: { token: string };
  beforeAll(async () => {
    user = await createUser({ role: 'Member' });
  });
  const create = async () => (await request().post(saved.path).set(as(user.token)).send({ data: saved.input() })).body.data as { documentId: string };
  const put = (id: string, data: Record<string, unknown>) => request().put(`${saved.path}/${id}`).set(as(user.token)).send({ data });

  it('items sent without totals: the totals become their sums (protein to 0.1 g)', async () => {
    const { documentId } = await create();
    const res = await put(documentId, { items: [egg, egg, toast] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ calories: 220, proteinG: 15.2 });
  });

  it('totals the user sends with the items are kept as their edit', async () => {
    const { documentId } = await create();
    const res = await put(documentId, { items: [egg], calories: 100, proteinG: 10 });
    expect(res.body.data).toMatchObject({ calories: 100, proteinG: 10 });
  });

  it('an edit without items leaves the totals alone; empty items sum to zero', async () => {
    const { documentId } = await create();
    expect((await put(documentId, { name: 'Renamed' })).body.data).toMatchObject({ calories: 150, proteinG: 23 });
    expect((await put(documentId, { items: [] })).body.data).toMatchObject({ calories: 0, proteinG: 0 });
  });
});

describe(`at most ${MAX_SAVED_MEALS} live saved meals per owner`, () => {
  let user: { token: string; documentId: string };
  let other: { token: string };
  beforeAll(async () => {
    user = await createUser({ role: 'Member' });
    other = await createUser({ role: 'Member' });
  });

  /** Fills the owner's live saved meals up to `count` straight through the Document Service. */
  const fill = async (count: number) => {
    const live = await getStrapi().db.query(SAVED).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } });
    for (let i = live; i < count; i++) {
      await getStrapi()
        .documents(SAVED as never)
        .create({ data: { ...saved.input(), name: `Meal ${i}`, owner: user.documentId } } as never);
    }
  };
  const post = (token = user.token) => request().post(saved.path).set(as(token)).send({ data: { ...saved.input(), clientId: uuid() } });

  it('the next create past the cap is 400 too_many_saved_meals; nothing is stored', async () => {
    await fill(MAX_SAVED_MEALS);
    const res = await post();
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ name: 'ValidationError', details: { code: 'too_many_saved_meals' } });
    expect(await getStrapi().db.query(SAVED).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(MAX_SAVED_MEALS);
  });

  it("another owner isn't affected", async () => {
    expect((await post(other.token)).status).toBe(201);
  });

  it('a tombstone frees a place; restoring a tombstone past the cap is refused', async () => {
    const [first] = (await getStrapi().db.query(SAVED).findMany({ where: { owner: { documentId: user.documentId }, deletedAt: null }, limit: 1 })) as Array<{ documentId: string }>;
    const del = await request().put(`${saved.path}/${first.documentId}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect(del.status).toBe(200);
    expect((await post()).status).toBe(201);

    const restore = await request().put(`${saved.path}/${first.documentId}`).set(as(user.token)).send({ data: { deletedAt: null } });
    expect(restore.status).toBe(400);
    expect(restore.body.error.details.code).toBe('too_many_saved_meals');
  });

  it('edits and tombstones still work at the cap', async () => {
    const [row] = (await getStrapi().db.query(SAVED).findMany({ where: { owner: { documentId: user.documentId }, deletedAt: null }, limit: 1 })) as Array<{ documentId: string }>;
    expect((await request().put(`${saved.path}/${row.documentId}`).set(as(user.token)).send({ data: { name: 'Edited at the cap' } })).status).toBe(200);
    expect((await request().put(`${saved.path}/${row.documentId}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } })).status).toBe(200);
  });

  it('concurrent creates never count past it', async () => {
    await fill(MAX_SAVED_MEALS - 1);
    const results = await Promise.all(Array.from({ length: 6 }, () => post()));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400, 400]);
    expect(await getStrapi().db.query(SAVED).count({ where: { owner: { documentId: user.documentId }, deletedAt: null } })).toBe(MAX_SAVED_MEALS);
  });
});
