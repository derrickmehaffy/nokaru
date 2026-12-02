/** "My foods" and label nutrients on the server (docs/contracts/my-foods.md §7). No paid calls. */
import { createEstimator } from '../../src/services/estimator';
import { effectiveAreas, legacyAreas, UID_AREA, CONSENT_AREAS } from '../../src/lib/mcp-areas';
import { scaleNutrients } from '../../src/shared/label';
import { MAX_MY_FOODS } from '../../src/shared/schemas';
import { burgerEstimate, fakeAnthropic } from '../helpers/fake-anthropic';
import { uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const FOODS = '/api/my-foods';
const MEALS = '/api/meal-entries';
const FOOD = 'api::my-food.my-food';
const MEAL = 'api::meal-entry.meal-entry';
const BAR = { name: 'Protein bar', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, source: 'label', nutrients: { fatG: 7, carbsG: 22, sugarG: 3, sodiumMg: 140 } };

type User = { token: string; documentId: string };
let A: User;
let B: User;
let fake: ReturnType<typeof fakeAnthropic>;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const createFood = async (over: Record<string, unknown> = {}, user = A) => request().post(FOODS).set(as(user.token)).send({ data: { clientId: uuid(), ...BAR, ...over } });
const food = async (over: Record<string, unknown> = {}, user = A) => {
  const res = await createFood(over, user);
  expect(res.status).toBe(201);
  return res.body.data as Record<string, unknown> & { documentId: string };
};
const barRow = (foodId: string | null, servings = 2, over: Record<string, unknown> = {}) => ({
  name: 'Protein bar',
  portion: `${servings} × 1 bar (40 g)`,
  quantity: servings,
  unit: 'serving',
  calories: 190 * servings,
  proteinG: 20 * servings,
  fixed: 'label',
  nutrients: scaleNutrients(BAR.nutrients, servings),
  ...(foodId ? { food: foodId } : {}),
  ...over,
});
const meal = (items: unknown[], over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-11-28T12:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'snack',
  description: 'Protein bars',
  items,
  // Totals sent, so the create doesn't estimate
  calories: (items as Array<{ calories?: number }>).reduce((t, i) => t + (i?.calories ?? 0), 0),
  proteinG: (items as Array<{ proteinG?: number }>).reduce((t, i) => t + (i?.proteinG ?? 0), 0),
  source: 'manual',
  ...over,
});
const logMeal = async (items: unknown[], over: Record<string, unknown> = {}, user = A) => {
  const res = await request().post(MEALS).set(as(user.token)).send({ data: meal(items, over) });
  expect(res.status).toBe(201);
  return res.body.data as Record<string, unknown> & { documentId: string; items: Array<Record<string, unknown>> };
};
const stored = (uid: string, documentId: string) => getStrapi().db.query(uid).findOne({ where: { documentId } });

describe('nutrients (§1)', () => {
  it('scale by servings: grams to 0.1, sodium to the whole mg; none or empty is undefined', () => {
    expect(scaleNutrients({ fatG: 7.25, sodiumMg: 140.4, carbsG: 0 }, 1.5)).toEqual({ fatG: 10.9, sodiumMg: 211, carbsG: 0 });
    expect(scaleNutrients({}, 2)).toBeUndefined();
    expect(scaleNutrients(null, 2)).toBeUndefined();
  });

  it('an unknown key, a negative or an out-of-bounds value is 400', async () => {
    for (const nutrients of [{ fatG: 1, saltG: 2 }, { fatG: -1 }, { sodiumMg: 50_001 }, { fibreG: 201 }]) {
      expect((await createFood({ nutrients })).status).toBe(400);
    }
  });
});

describe('my foods (§2)', () => {
  it('a label food keeps its nutrients; an empty object is stored as none; reads carry them', async () => {
    const f = await food();
    expect(f).toMatchObject({ name: 'Protein bar', source: 'label', nutrients: BAR.nutrients, useCount: 0 });
    expect((await food({ nutrients: {} })).nutrients).toBeNull();
    const read = await request().get(`${FOODS}/${f.documentId}`).set(as(A.token));
    expect(read.body.data.nutrients).toEqual(BAR.nutrients);
  });

  it('a manual food can’t have nutrients (400 nutrients_not_from_label); becoming manual clears them', async () => {
    const res = await createFood({ source: 'manual' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('nutrients_not_from_label');
    expect((await createFood({ source: 'manual', nutrients: null })).status).toBe(201);
    const f = await food();
    const manual = await request().put(`${FOODS}/${f.documentId}`).set(as(A.token)).send({ data: { source: 'manual' } });
    expect(manual.status).toBe(200);
    expect(manual.body.data.nutrients).toBeNull();
    const back = await request().put(`${FOODS}/${f.documentId}`).set(as(A.token)).send({ data: { nutrients: { fatG: 1 } } });
    expect(back.status).toBe(400);
    expect(back.body.error.details.code).toBe('nutrients_not_from_label');
  });

  it('server-owned use fields can’t be sent', async () => {
    const f = await food({ useCount: 99, lastUsedAt: new Date().toISOString() });
    expect(f.useCount).toBe(0);
    expect(f.lastUsedAt ?? null).toBeNull();
  });

  it(`the cap: ${MAX_MY_FOODS} live foods per user (400 too_many_foods); a tombstone frees a place`, async () => {
    const C = await createUser({ role: 'Member' });
    const owner = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: C.documentId } })).id;
    for (let i = 0; i < MAX_MY_FOODS - 1; i++) {
      await getStrapi().db.query(FOOD).create({ data: { owner, clientId: uuid(), name: `Food ${i}`, servingSize: '1', kcalPerServing: 1, proteinPerServing: 0, source: 'manual' } });
    }
    const last = await food({}, C);
    const over = await createFood({}, C);
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_foods');
    await request().put(`${FOODS}/${last.documentId}`).set(as(C.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await createFood({}, C)).status).toBe(201);
  });
});

describe('using a food in a meal (§3)', () => {
  it('an own food: the item keeps the reference and its nutrients, and the food counts one use', async () => {
    const f = await food();
    const m = await logMeal([barRow(f.documentId)]);
    expect(m.items[0]).toMatchObject({ food: f.documentId, fixed: 'label', nutrients: { fatG: 14, carbsG: 44, sugarG: 6, sodiumMg: 280 } });
    const after = await stored(FOOD, f.documentId);
    expect(after.useCount).toBe(1);
    expect(after.lastUsedAt).not.toBeNull();
    // An update that keeps it doesn't count again; one that adds another food counts that one
    const g = await food({ name: 'Yoghurt' });
    await request().put(`${MEALS}/${m.documentId}`).set(as(A.token)).send({ data: { items: [barRow(f.documentId), barRow(g.documentId, 1, { name: 'Yoghurt' })] } });
    expect((await stored(FOOD, f.documentId)).useCount).toBe(1);
    expect((await stored(FOOD, g.documentId)).useCount).toBe(1);
  });

  it('another user’s food, a deleted one or an unknown id: dropped from the item the same way, nothing counted', async () => {
    const theirs = await food({}, B);
    const gone = await food();
    await request().put(`${FOODS}/${gone.documentId}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    for (const id of [theirs.documentId, gone.documentId, 'unknownfood0000000000000']) {
      const m = await logMeal([barRow(id)]);
      expect(m.items[0]).not.toHaveProperty('food');
      expect((await stored(MEAL, m.documentId)).items[0]).not.toHaveProperty('food');
      // The row itself is kept as sent
      expect(m.items[0]).toMatchObject({ name: 'Protein bar', calories: 380, nutrients: { fatG: 14 } });
    }
    expect((await stored(FOOD, theirs.documentId)).useCount).toBe(0);
    expect((await stored(FOOD, gone.documentId)).useCount).toBe(0);
  });

  it('nutrients on a row that isn’t a label row are 400 nutrients_not_from_label', async () => {
    for (const fixed of [undefined, 'hand', null]) {
      const res = await request().post(MEALS).set(as(A.token)).send({ data: meal([barRow(null, 1, { fixed })]) });
      expect(res.status).toBe(400);
      expect(res.body.error.details.code).toBe('nutrients_not_from_label');
    }
  });

  it('a hand edit of a label row’s numbers drops its nutrients; a resend without them (a 1.3.0 app) keeps them (§E)', async () => {
    const m = await logMeal([barRow(null, 2)]);
    const old = { name: 'Protein bar', portion: '2 × 1 bar (40 g)', calories: 380, proteinG: 40 };
    const kept = await request().put(`${MEALS}/${m.documentId}`).set(as(A.token)).send({ data: { items: [old] } });
    expect(kept.body.data.items[0]).toMatchObject({ fixed: 'label', nutrients: { fatG: 14 } });
    const edited = await request().put(`${MEALS}/${m.documentId}`).set(as(A.token)).send({ data: { items: [{ ...old, calories: 300 }] } });
    expect(edited.status).toBe(200);
    expect(edited.body.data.items[0].fixed).toBe('hand');
    expect(edited.body.data.items[0]).not.toHaveProperty('nutrients');
  });

  it('a label entry: the label’s nutrients scale with servingsEaten on its row, and rescale on a change', async () => {
    const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1.5, nutrients: { fatG: 7, sodiumMg: 140 } };
    const res = await request().post(MEALS).set(as(A.token)).send({ data: { ...meal([]), items: undefined, source: 'label', label } });
    expect(res.status).toBe(201);
    expect(res.body.data.items[0]).toMatchObject({ fixed: 'label', nutrients: { fatG: 10.5, sodiumMg: 210 } });
    const twice = await request().put(`${MEALS}/${res.body.data.documentId}`).set(as(A.token)).send({ data: { label: { ...label, servingsEaten: 2 } } });
    expect(twice.body.data.items[0].nutrients).toEqual({ fatG: 14, sodiumMg: 280 });
    // Without nutrients a label row is exactly as before (no fixed flag)
    const plain = await request().post(MEALS).set(as(A.token)).send({ data: { ...meal([]), items: undefined, source: 'label', label: { ...label, nutrients: undefined } } });
    expect(plain.body.data.items[0]).not.toHaveProperty('nutrients');
    expect(plain.body.data.items[0].fixed ?? null).toBeNull();
  });

  it('a re-estimate keeps a label row’s nutrients, gives the model’s rows none, and never sends nutrients to the model', async () => {
    fake = fakeAnthropic({ kind: 'ok', output: burgerEstimate });
    getStrapi().service('api::estimator.estimator').use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
    const m = await logMeal([barRow(null, 2), { name: 'Coffee', portion: '1 cup', calories: 5, proteinG: 0 }], { description: 'Protein bars and a coffee' });
    const res = await request().put(`${MEALS}/${m.documentId}`).set(as(A.token)).send({ data: { correction: 'a big coffee' } });
    expect(res.status).toBe(200);
    const rows = res.body.data.items as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({ name: 'Protein bar', fixed: 'label', nutrients: { fatG: 14 } });
    for (const row of rows.slice(1)) expect(row).not.toHaveProperty('nutrients');
    const prompt = fake.calls[0].messages[0].content as string;
    for (const word of ['fatG', 'carbs', 'sugar', 'sodium', 'nutrients']) expect(prompt).not.toContain(word);
  });
});

describe('the connector (security on #273)', () => {
  it('foods have their own area, never in a legacy grant or on the consent screen', () => {
    expect(UID_AREA['api::my-food.my-food']).toBe('foods');
    expect(legacyAreas(true)).not.toHaveProperty('foods');
    expect(effectiveAreas(null, true)).not.toHaveProperty('foods');
    expect(CONSENT_AREAS.map((a) => a.key)).not.toContain('foods');
  });
});

describe('a label row: a rescale or a hand edit (§3, the PM’s rule on #273)', () => {
  const put = (id: string, data: Record<string, unknown>) => request().put(`${MEALS}/${id}`).set(as(A.token)).send({ data });
  /** What the app sends after scaling a row's numbers, its nutrients left as they were. */
  const sentRow = (servings: number, over: Record<string, unknown> = {}) => ({ ...barRow(null, servings), nutrients: BAR.nutrients, ...over });
  const rowOf = async (id: string) => (await stored(MEAL, id)).items[0] as Record<string, unknown>;

  it('servings ½ → 2 on the row (its portion rewritten): still label, and the server scales the nutrients', async () => {
    const m = await logMeal([barRow(null, 0.5)]);
    expect(m.items[0].nutrients).toEqual({ fatG: 3.5, carbsG: 11, sugarG: 1.5, sodiumMg: 70 });
    const res = await put(m.documentId, { items: [sentRow(2)] });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({ fixed: 'label', calories: 380, proteinG: 40, nutrients: { fatG: 14, carbsG: 44, sugarG: 6, sodiumMg: 280 } });
  });

  it('amount eaten 0.6 (the meal’s servings; the rows’ quantities unchanged): still label, nutrients for 1.2 servings', async () => {
    const m = await logMeal([barRow(null, 2)]);
    const res = await put(m.documentId, { servings: 0.6, items: [sentRow(2, { calories: 228, proteinG: 24, nutrients: { fatG: 14, carbsG: 44, sugarG: 6, sodiumMg: 280 } })], calories: 228, proteinG: 24 });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({ fixed: 'label', nutrients: { fatG: 8.4, carbsG: 26.4, sugarG: 3.6, sodiumMg: 168 } });
  });

  it('a rounding edge: within ±1 kcal and ±0.1 g is a rescale; beyond is a hand edit', async () => {
    const m = await logMeal([barRow(null, 2)]);
    expect((await put(m.documentId, { items: [sentRow(2, { calories: 381, proteinG: 40.1 })] })).body.data.items[0].fixed).toBe('label');
    const m2 = await logMeal([barRow(null, 2)]);
    expect((await put(m2.documentId, { items: [sentRow(2, { calories: 382 })] })).body.data.items[0].fixed).toBe('hand');
    // Inside the tolerance the numbers stay as sent: nothing snaps back
    const m3 = await logMeal([barRow(null, 2)]);
    expect((await put(m3.documentId, { items: [sentRow(2, { calories: 379 })] })).body.data.items[0]).toMatchObject({ fixed: 'label', calories: 379 });
  });

  it.each([
    ['a real kcal edit', { calories: 300 }],
    ['a protein-only edit', { proteinG: 41 }],
    ['servings and kcal changed together', { quantity: 3, portion: '3 × 1 bar (40 g)', calories: 500, proteinG: 60 }],
  ])('%s is a hand edit: fixed hand, no nutrients', async (_name, over) => {
    const m = await logMeal([barRow(null, 2)]);
    const res = await put(m.documentId, { items: [sentRow(2, over)] });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0].fixed).toBe('hand');
    expect(res.body.data.items[0]).not.toHaveProperty('nutrients');
    expect(await rowOf(m.documentId)).not.toHaveProperty('perServing');
  });

  it('a client’s perServing is ignored: the server keeps its own', async () => {
    const m = await logMeal([{ ...barRow(null, 2), perServing: { kcal: 1, proteinG: 1 } }]);
    expect((await rowOf(m.documentId)).perServing).toMatchObject({ kcal: 190, proteinG: 20, nutrients: { fatG: 7 } });
    await put(m.documentId, { items: [{ ...sentRow(2), perServing: { kcal: 999, proteinG: 99 } }] });
    expect((await rowOf(m.documentId)).perServing).toMatchObject({ kcal: 190, proteinG: 20 });
  });
});

describe('a new label row’s per-serving values are exact (QA 2 on #327)', () => {
  const put = (id: string, data: Record<string, unknown>) => request().put(`${MEALS}/${id}`).set(as(A.token)).send({ data });
  const row = (foodId: string | null, servings: number, sodiumMg: number, over: Record<string, unknown> = {}) => ({
    name: 'Soup',
    portion: `${servings} × 1 cup`,
    quantity: servings,
    unit: 'serving',
    calories: Math.round(120 * servings),
    proteinG: Math.round(6 * servings * 10) / 10,
    fixed: 'label',
    nutrients: { sodiumMg },
    ...(foodId ? { food: foodId } : {}),
    ...over,
  });

  it('from the user’s own food: the food’s own values, so a rescale never drifts', async () => {
    const soup = await food({ name: 'Soup', servingSize: '1 cup', kcalPerServing: 120, proteinPerServing: 6, nutrients: { sodiumMg: 95 } });
    // 95 mg × 1.5 = 142.5, sent rounded as 143
    const m = await logMeal([row(soup.documentId, 1.5, 143)]);
    expect((await stored(MEAL, m.documentId)).items[0].perServing).toEqual({ kcal: 120, proteinG: 6, nutrients: { sodiumMg: 95 } });
    // ×3 from the food is 285, not 286 (from 95.333)
    const res = await put(m.documentId, { items: [row(null, 3, 0)] });
    expect(res.body.data.items[0]).toMatchObject({ fixed: 'label', nutrients: { sodiumMg: 285 } });
  });

  it('a lossy row: 0.25 servings of a 5 mg food is stored as 1 mg, which would derive to 4; the food’s own 5 is kept (QA 3)', async () => {
    const pinch = await food({ name: 'Soup', servingSize: '1 cup', kcalPerServing: 120, proteinPerServing: 6, nutrients: { sodiumMg: 5, fatG: 0.3 } });
    // 5 × 0.25 = 1.25 → 1 mg; 0.3 × 0.25 = 0.075 → 0.1 g: derived, 4 mg and 0.4 g
    const m = await logMeal([row(pinch.documentId, 0.25, 1, { nutrients: { sodiumMg: 1, fatG: 0.1 } })]);
    expect((await stored(MEAL, m.documentId)).items[0].perServing).toEqual({ kcal: 120, proteinG: 6, nutrients: { sodiumMg: 5, fatG: 0.3 } });
  });

  it('without a food (or with another user’s): derived from the row, rounded as scaleNutrients rounds', async () => {
    const theirs = await food({ nutrients: { sodiumMg: 1 } }, B);
    for (const ref of [null, theirs.documentId]) {
      const m = await logMeal([row(ref, 1.5, 143)]);
      expect((await stored(MEAL, m.documentId)).items[0].perServing.nutrients).toEqual({ sodiumMg: 95 });
    }
  });
});

describe('barcode and dataSource before the server has them (shared schemas first, foods-barcode.md §4)', () => {
  it('a food sent with them is saved as before, without them; a PUT with them changes nothing else', async () => {
    const res = await createFood({ barcode: '0016000275287', dataSource: 'openfoodfacts' });
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('barcode');
    expect(res.body.data).not.toHaveProperty('dataSource');
    const edit = await request().put(`${FOODS}/${res.body.data.documentId}`).set(as(A.token)).send({ data: { barcode: '0016000275287', name: 'Bar' } });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ name: 'Bar' });
    expect(edit.body.data).not.toHaveProperty('barcode');
  });

  it('a bad barcode or data source is still 400, as the shared schema says', async () => {
    expect((await createFood({ barcode: '0016000275288' })).status).toBe(400);
    expect((await createFood({ barcode: '0016000275287', dataSource: 'usda' })).status).toBe(400);
  });
});
