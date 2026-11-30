/**
 * `savedMeal` on a meal entry is a plain documentId string (docs/contracts/sync.md). Nothing about
 * the saved meal it names is copied into the entry or answered back, and a saved meal that isn't the
 * caller's own live one is never changed. The one read-through, the use count for "My usuals"
 * (document/saved-meal-use.ts, tested in saved-meal-use.test.ts), checks the owner first.
 */
import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const meal = TYPES.find((t) => t.name === 'meal-entry')!;
const saved = TYPES.find((t) => t.name === 'saved-meal')!;
const SAVED = 'api::saved-meal.saved-meal';

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const storedRow = (documentId: string) => getStrapi().db.query(SAVED).findOne({ where: { documentId }, populate: ['owner'] });

describe('savedMeal is never read through', () => {
  it("another user's saved meal: the entry is stored as sent, with nothing of B's copied in, and B's row is untouched", async () => {
    const theirs = await request()
      .post(saved.path)
      .set(as(B.token))
      .send({ data: { ...saved.input(), name: 'Secret recipe', description: 'Only B knows', items: [{ name: 'Secret sauce', portion: '1 tbsp', calories: 90, proteinG: 0 }], calories: 90, proteinG: 0 } });
    expect(theirs.status).toBe(201);
    const id = theirs.body.data.documentId as string;
    const before = await storedRow(id);

    const input: Record<string, unknown> = { ...meal.input(), source: 'saved', savedMeal: id };
    const res = await request().post(meal.path).set(as(A.token)).send({ data: input });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ savedMeal: id, description: input.description, items: input.items, calories: input.calories, proteinG: input.proteinG });
    expect(JSON.stringify(res.body)).not.toMatch(/Secret|Only B knows/);

    expect(await storedRow(id)).toEqual(before);
    expect((await request().get(`${saved.path}/${id}`).set(as(A.token))).status).toBe(404);
    const mine = await request().get(saved.path).set(as(A.token));
    expect(mine.body.data.map((s: { documentId: string }) => s.documentId)).not.toContain(id);
  });

  it('a tombstoned own saved meal: stored as sent, and the saved meal stays deleted', async () => {
    const own = await request().post(saved.path).set(as(A.token)).send({ data: saved.input() });
    const id = own.body.data.documentId as string;
    await request().put(`${saved.path}/${id}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    const before = await storedRow(id);

    const res = await request().post(meal.path).set(as(A.token)).send({ data: { ...meal.input(), source: 'saved', savedMeal: id } });
    expect(res.status).toBe(201);
    expect(res.body.data.savedMeal).toBe(id);
    expect(await storedRow(id)).toEqual(before);
  });

  it('an update that changes savedMeal to someone else’s id reads nothing through either', async () => {
    const theirs = await request().post(saved.path).set(as(B.token)).send({ data: saved.input() });
    const id = theirs.body.data.documentId as string;
    const before = await storedRow(id);
    const entry = await request().post(meal.path).set(as(A.token)).send({ data: meal.input() });

    const res = await request().put(`${meal.path}/${entry.body.data.documentId}`).set(as(A.token)).send({ data: { source: 'saved', savedMeal: id } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ savedMeal: id, items: entry.body.data.items, calories: entry.body.data.calories });
    expect(await storedRow(id)).toEqual(before);
  });
});
