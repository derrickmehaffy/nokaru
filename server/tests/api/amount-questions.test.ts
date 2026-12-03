/**
 * "About how much?" (docs/contracts/portion-questions.md §1, §3): `amountGuess` stored with a
 * meal's items, kept or cleared by writes but never added, never on a saved meal, a receipt or a
 * label-exact meal, at most 3 per meal; and the app-config flag. No paid calls: a fake client.
 */
import { createEstimator, type ModelEstimate } from '../../src/services/estimator';
import { fakeAnthropic } from '../helpers/fake-anthropic';
import { TYPES, uuid } from '../helpers/fixtures';
import { solidJpeg } from '../helpers/images';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const MEALS = '/api/meal-entries';
const MEAL = 'api::meal-entry.meal-entry';
const saved = TYPES.find((t) => t.name === 'saved-meal')!;

const rice = { name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6, amountGuess: true as const };
const curry = { name: 'Chicken curry', portion: '1 cup, assumed medium', calories: 420, proteinG: 30, amountGuess: true as const };
const naan = { name: 'Naan', portion: '1 piece', calories: 260, proteinG: 8.7 };
const bare = <T extends { name: string; amountGuess?: unknown }>(item: T) => {
  const { amountGuess: _flag, ...rest } = item;
  return rest;
};

let member: { token: string; documentId: string };
beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const meal = (over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-12-01T19:00:00.000Z',
  localDate: '2026-12-01',
  slot: 'dinner',
  description: 'Curry night',
  items: [curry, rice, naan],
  calories: 980,
  proteinG: 44.7,
  source: 'photo',
  ...over,
});
const post = (data: Record<string, unknown>) => request().post(MEALS).set(as(member.token)).send({ data });
const put = (id: string, data: Record<string, unknown>) => request().put(`${MEALS}/${id}`).set(as(member.token)).send({ data });
const create = async (over: Record<string, unknown> = {}) => {
  const res = await post(meal(over));
  expect(res.status).toBe(201);
  return res.body.data as { documentId: string; items: Array<Record<string, unknown>> };
};
const storedItems = async (documentId: string) => ((await getStrapi().db.query(MEAL).findOne({ where: { documentId }, select: ['items'] })) as { items: Array<Record<string, unknown>> }).items;
const flagged = (items: Array<{ name?: unknown; amountGuess?: unknown }>) => items.filter((i) => i.amountGuess === true).map((i) => i.name);

describe('storage', () => {
  it('a create stores the flag with the items and reads return it', async () => {
    const entry = await create();
    expect(entry.items).toEqual([curry, rice, naan]);
    expect(await storedItems(entry.documentId)).toEqual([curry, rice, naan]);
    const read = await request().get(`${MEALS}/${entry.documentId}`).set(as(member.token));
    expect(read.body.data.items).toEqual([curry, rice, naan]);
  });

  it.each([false, 'true', 1])('amountGuess %j is 400, on a create and on an update', async (value) => {
    expect((await post(meal({ items: [{ ...rice, amountGuess: value }] }))).status).toBe(400);
    const entry = await create();
    expect((await put(entry.documentId, { items: [{ ...rice, amountGuess: value }] })).status).toBe(400);
  });

  it('a create keeps at most 3 (the most calories, ties by order), and none on a fixed row', async () => {
    const items = [
      { ...naan, amountGuess: true },
      { ...rice, fixed: 'hand' },
      { name: 'Raita', portion: '1/4 cup', calories: 40, proteinG: 2, amountGuess: true },
      { name: 'Chutney', portion: '1 tbsp', calories: 40, proteinG: 0, amountGuess: true },
      curry,
    ];
    const entry = await create({ items, calories: 1040 });
    expect(flagged(entry.items)).toEqual(['Naan', 'Raita', 'Chicken curry']);
    expect(entry.items[1]).toEqual({ ...bare(rice), fixed: 'hand' });
    expect(entry.items[3]).not.toHaveProperty('amountGuess');
  });

  it('null on a create is simply no flag', async () => {
    const entry = await create({ items: [{ ...rice, amountGuess: null }], calories: 300, proteinG: 6 });
    expect(entry.items).toEqual([bare(rice)]);
  });

  it('a receipt meal stores none', async () => {
    const entry = await create({ photoKind: 'receipt' });
    expect(flagged(entry.items)).toEqual([]);
    expect(await storedItems(entry.documentId)).toEqual([curry, rice, naan].map((i) => bare(i)));
  });

  it('a label-exact meal stores none, on a JSON create and on a photo create', async () => {
    const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 };
    const json = await create({ source: 'label', label, calories: null, description: 'Protein bar' });
    expect(flagged(json.items)).toEqual([]);
    const photo = await request()
      .post('/api/meal-entries/photo')
      .set(as(member.token))
      .field('data', JSON.stringify(meal({ source: 'label', label, calories: null, description: 'Protein bar' })))
      .field('mode', 'label')
      .attach('image', await solidJpeg(64, 48), { filename: 'photo.jpg', contentType: 'image/jpeg' });
    expect(photo.status).toBe(201);
    expect(photo.body.data.estimateExact).toBe(true);
    expect(flagged(photo.body.data.items)).toEqual([]);
  });

  it('a photo create with the preview numbers keeps the flags under the limits', async () => {
    const items = [{ ...naan, fixed: 'hand', amountGuess: true }, curry, rice, { name: 'Raita', portion: '1/4 cup', calories: 40, proteinG: 2, amountGuess: true }, { name: 'Pickle', portion: '1 tsp', calories: 10, proteinG: 0, amountGuess: true }];
    const res = await request()
      .post('/api/meal-entries/photo')
      .set(as(member.token))
      .field('data', JSON.stringify(meal({ items, calories: 1030, proteinG: 46.7 })))
      .field('mode', 'meal')
      .attach('image', await solidJpeg(64, 48), { filename: 'photo.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(201);
    expect(flagged(res.body.data.items)).toEqual(['Chicken curry', 'Rice', 'Raita']);
    expect(res.body.data.items[0]).not.toHaveProperty('amountGuess');
  });

  it('an estimated create stores the estimator flags, under the code limits', async () => {
    const output: ModelEstimate = {
      items: [
        { name: 'Pad thai', portion: '1 plate, assumed medium', calories: 650, proteinG: 25, amountGuess: true },
        { name: 'Spring roll', portion: '2 rolls', calories: 200, proteinG: 4 },
      ],
      confidence: 'medium',
      notes: 'Assumed a medium plate.',
    };
    getStrapi().service('api::estimator.estimator').use(createEstimator({ client: fakeAnthropic({ kind: 'ok', output }).client, model: 'claude-haiku-5-5' }));
    const res = await post(meal({ source: 'ai', items: undefined, calories: null, proteinG: null, description: 'Pad thai and two spring rolls' }));
    expect(res.status).toBe(201);
    expect(res.body.data.items).toEqual(output.items.map((i) => (i.amountGuess ? i : bare(i))));
    expect(flagged(await storedItems(res.body.data.documentId))).toEqual(['Pad thai']);
  });
});

describe('a PUT with items (§E matching): kept or cleared, never added', () => {
  it('left out (an older app): the matching stored item keeps it', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [bare(curry), bare(rice), naan] });
    expect(res.status).toBe(200);
    expect(flagged(res.body.data.items)).toEqual(['Chicken curry', 'Rice']);
    expect(flagged(await storedItems(entry.documentId))).toEqual(['Chicken curry', 'Rice']);
  });

  it('an older app removing one item keeps the others’ flags', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [bare(rice), naan] });
    expect(flagged(res.body.data.items)).toEqual(['Rice']);
  });

  it('true keeps it on a match that has it', async () => {
    const entry = await create();
    expect(flagged((await put(entry.documentId, { items: [curry, rice, naan] })).body.data.items)).toEqual(['Chicken curry', 'Rice']);
  });

  it('true never adds: not on a match without it, not on a new item', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [curry, rice, { ...naan, amountGuess: true }, { name: 'Lassi', portion: '1 glass', calories: 150, proteinG: 5, amountGuess: true }] });
    expect(res.status).toBe(200);
    expect(flagged(res.body.data.items)).toEqual(['Chicken curry', 'Rice']);
    expect(res.body.data.items[2]).toEqual(naan);
  });

  it('null clears it (Medium): numbers and portion unchanged', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [curry, { ...rice, amountGuess: null }, naan] });
    expect(res.body.data.items[1]).toEqual(bare(rice));
    expect(flagged(await storedItems(entry.documentId))).toEqual(['Chicken curry']);
  });

  it('a changed portion (Small, Large) makes no match, so the flag goes even when true is sent', async () => {
    const entry = await create();
    const small = { ...rice, portion: '1 bowl, assumed medium (small)', calories: 180, proteinG: 3.6 };
    const res = await put(entry.documentId, { items: [curry, small, naan] });
    expect(res.body.data.items[1]).toEqual(bare(small));
    expect(res.body.data).toMatchObject({ calories: 860, proteinG: 42.3 });
  });

  it('a hand edit drops it ("I’ll type it": fixed hand)', async () => {
    const entry = await create();
    const typed = { ...rice, calories: 250, proteinG: 5, quantity: 200, unit: 'g', fixed: 'hand' };
    const res = await put(entry.documentId, { items: [curry, typed, naan] });
    expect(res.body.data.items[1]).toEqual(bare(typed));
  });

  it('stale (QA 3): "I’ll type it" with the portion text unchanged drops it', async () => {
    const entry = await create();
    const typed = { ...rice, calories: 260, proteinG: 5.2, quantity: 200, unit: 'g', fixed: 'hand' };
    const res = await put(entry.documentId, { items: [curry, typed, naan] });
    expect(res.status).toBe(200);
    expect(res.body.data.items[1]).toEqual(bare(typed));
    expect(flagged(await storedItems(entry.documentId))).toEqual(['Chicken curry']);
  });

  it('stale (QA 3): changed numbers sent with true and fixed null still drop it', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [curry, { ...rice, calories: 320, fixed: null }, naan] });
    expect(res.body.data.items[1]).toEqual({ ...bare(rice), calories: 320 });
  });

  it('stale (QA 3): an older app’s calories edit with the same name and portion makes the row a hand edit, without the flag', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { items: [bare(curry), { ...bare(rice), calories: 350 }, naan] });
    expect(res.body.data.items[1]).toEqual({ ...bare(rice), calories: 350, fixed: 'hand' });
  });
});

describe('saved meals never carry it (it never travels into copies)', () => {
  it('stripped on create and on update', async () => {
    const created = await request()
      .post(saved.path)
      .set(as(member.token))
      .send({ data: { ...saved.input(), items: [curry, rice, naan], calories: 980, proteinG: 44.7 } });
    expect(created.status).toBe(201);
    expect(flagged(created.body.data.items)).toEqual([]);
    expect(created.body.data.items).toEqual([curry, rice, naan].map((i) => bare(i)));
    const updated = await request()
      .put(`${saved.path}/${created.body.data.documentId}`)
      .set(as(member.token))
      .send({ data: { items: [curry, { ...rice, amountGuess: true }] } });
    expect(updated.status).toBe(200);
    expect(updated.body.data.items).toEqual([curry, rice].map((i) => bare(i)));
    const row = (await getStrapi().db.query('api::saved-meal.saved-meal').findOne({ where: { documentId: created.body.data.documentId }, select: ['items'] })) as { items: unknown[] };
    expect(JSON.stringify(row.items)).not.toMatch(/amountGuess/);
  });
});

describe('the flag', () => {
  it('app-config announces amountQuestions: true', async () => {
    expect((await request().get('/api/app-config')).body.amountQuestions).toBe(true);
  });
});
