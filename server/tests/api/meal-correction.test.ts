/**
 * Meal fine-tune on the server (docs/contracts/meal-finetune.md): the correction re-estimate (§C),
 * fixed rows, the label refusals, and the item merge over HTTP (§E). No paid calls: a fake client.
 */
import { createEstimator } from '../../src/services/estimator';
import { burgerEstimate, fakeAnthropic, fakeAnthropicWithLatency, type FakeReply } from '../helpers/fake-anthropic';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const MEALS = '/api/meal-entries';
const saved = TYPES.find((t) => t.name === 'saved-meal')!;

/** Fictional, and distinctive so a leak is easy to find. */
const NOTE = 'It was the zebra-striped double portion, quartz-71';

const burger = { name: 'Cheeseburger', portion: '1 burger', calories: 480, proteinG: 28 };
const fries = { name: 'Fries', portion: '1 medium', calories: 320, proteinG: 4 };
const bar = { name: 'Protein bar', portion: '1 bar', calories: 200, proteinG: 20, quantity: 1, unit: 'piece', fixed: 'label' };
const doubled = { ...burgerEstimate, items: [{ name: 'Double cheeseburger', portion: '1 burger, 2 patties', calories: 760, proteinG: 45 }], notes: 'Two patties.' };

const meal = (over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-11-28T18:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'lunch',
  description: 'Cheeseburger and fries',
  items: [burger, fries],
  calories: 800,
  proteinG: 32,
  source: 'manual',
  ...over,
});

let fake: ReturnType<typeof fakeAnthropic>;
const useFake = (latencyMs: number, ...replies: FakeReply[]) => {
  fake = fakeAnthropicWithLatency(latencyMs, ...replies);
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
};
const usageRows = () => getStrapi().db.query('api::ai-usage.ai-usage');

let member: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
});
beforeEach(async () => {
  useFake(0, { kind: 'ok', output: doubled });
  await usageRows().deleteMany({ where: {} });
});
afterAll(async () => {
  await teardownStrapi();
});

const create = async (over: Record<string, unknown> = {}, token = member.token) => {
  const res = await request().post(MEALS).set(as(token)).send({ data: meal(over) });
  expect(res.status).toBe(201);
  return res.body.data as Record<string, unknown> & { documentId: string };
};
const put = (id: string, data: Record<string, unknown>, token = member.token) => request().put(`${MEALS}/${id}`).set(as(token)).send({ data });
const stored = (documentId: string) => getStrapi().db.query('api::meal-entry.meal-entry').findOne({ where: { documentId } });
const prompt = (i = 0) => fake.calls[i].messages[0].content;
/** Items as a client sent them: without a label row's server-kept per-serving values (my-foods.md §3). */
const noPer = (items: Array<Record<string, unknown>>) => items.map(({ perServing: _p, ...rest }) => rest);

describe('a correction re-estimates and is stored', () => {
  it('stores the trimmed correction, re-estimates once from description, items and correction, and returns it', async () => {
    const entry = await create();
    const res = await put(entry.documentId, { correction: `  ${NOTE}  ` });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ correction: NOTE, estimateStatus: 'done', calories: 760, proteinG: 45, notes: 'Two patties.' });
    expect(fake.calls).toHaveLength(1);
    expect(prompt()).toContain(`<correction>\n${NOTE}\n</correction>`);
    expect(prompt()).toContain('- Fries | 1 medium | 320 kcal | 4 g protein');
    expect(prompt()).toContain('<meal>\nCheeseburger and fries\n</meal>');
    expect(await usageRows().count()).toBe(1);
    // Reads and pulls carry it
    const read = await request().get(`${MEALS}/${entry.documentId}`).set(as(member.token));
    expect(read.body.data.correction).toBe(NOTE);
  });

  it('the same correction again: stored, no model call (a retried PUT costs nothing)', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE });
    const again = await put(entry.documentId, { correction: NOTE });
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ correction: NOTE, calories: 760 });
    expect(fake.calls).toHaveLength(1);
    expect(await usageRows().count()).toBe(1);
  });

  it('a new correction replaces the old one and re-estimates', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE });
    const res = await put(entry.documentId, { correction: 'no cheese' });
    expect(res.body.data.correction).toBe('no cheese');
    expect(fake.calls).toHaveLength(2);
  });

  it('correction: null clears it with no model call', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE });
    const res = await put(entry.documentId, { correction: null });
    expect(res.body.data).toMatchObject({ correction: null, calories: 760 });
    expect(fake.calls).toHaveLength(1);
  });

  it('concurrent identical corrections reach the model once', async () => {
    const entry = await create();
    useFake(300, { kind: 'ok', output: doubled });
    const results = await Promise.all(Array.from({ length: 4 }, () => put(entry.documentId, { correction: NOTE })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(fake.calls).toHaveLength(1);
    expect(await usageRows().count()).toBe(1);
  });

  it('ignored on create; refused when longer than 200; not the owner’s entry → 404 with no call', async () => {
    const entry = await create({ correction: NOTE });
    expect(entry.correction ?? null).toBeNull();
    expect((await put(entry.documentId, { correction: 'x'.repeat(201) })).status).toBe(400);
    expect((await put(entry.documentId, { correction: '   ' })).status).toBe(400);
    const other = await createUser({ role: 'Member' });
    expect((await put(entry.documentId, { correction: NOTE }, other.token)).status).toBe(404);
    expect(fake.calls).toHaveLength(0);
  });

  it('a correction with restaurantPortion: one estimate with both', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE, restaurantPortion: true });
    expect(fake.calls).toHaveLength(1);
    expect(prompt()).toMatch(/restaurant portion/);
    expect(prompt()).toContain(NOTE);
  });

  it('a later restaurantPortion re-estimate keeps honouring the stored correction', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE });
    await put(entry.documentId, { restaurantPortion: true });
    expect(fake.calls).toHaveLength(2);
    expect(prompt(1)).toContain(NOTE);
  });
});

describe('failure keeps what was there, and Retry works', () => {
  it('a model failure: failed with estimateError, items and totals kept, correction stored; the same correction again retries', async () => {
    const entry = await create();
    useFake(0, { kind: 'throw' }, { kind: 'ok', output: doubled });
    const failed = await put(entry.documentId, { correction: NOTE });
    expect(failed.status).toBe(200);
    expect(failed.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model', correction: NOTE, calories: 800, items: [burger, fries] });

    const retried = await put(entry.documentId, { correction: NOTE });
    expect(retried.body.data).toMatchObject({ estimateStatus: 'done', calories: 760 });
    expect(fake.calls).toHaveLength(2);
  });

  it('the daily limit: failed daily_limit, no model call, the correction stored', async () => {
    const user = await createUser({ role: 'Member' });
    const owner = (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: user.documentId } })) as { id: number };
    const entry = await create({}, user.token);
    const day = new Date().toISOString();
    for (let i = 0; i < 60; i += 1) {
      await usageRows().create({ data: { owner: owner.id, month: day.slice(0, 7), localDate: day.slice(0, 10), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
    }
    const res = await put(entry.documentId, { correction: NOTE }, user.token);
    expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'daily_limit', correction: NOTE, calories: 800 });
    expect(fake.calls).toHaveLength(0);
  });
});

describe('fixed rows', () => {
  it('a correction keeps fixed rows exactly as they are, first, and tells the model they are fixed', async () => {
    const entry = await create({ items: [burger, bar], calories: 680, proteinG: 48 });
    useFake(0, { kind: 'ok', output: { ...doubled, items: [...doubled.items, { name: 'Protein bar', portion: '1 bar', calories: 1, proteinG: 1 }] } });
    const res = await put(entry.documentId, { correction: NOTE });
    expect(noPer(res.body.data.items)).toEqual([bar, doubled.items[0]]);
    expect(res.body.data).toMatchObject({ calories: 960, proteinG: 65 });
    expect(prompt()).toContain('- Protein bar | 1 bar | 200 kcal | 20 g protein | fixed');
  });

  it('a restaurant re-estimate keeps fixed rows too; without fixed rows its prompt is unchanged', async () => {
    const withFixed = await create({ items: [burger, bar], calories: 680, proteinG: 48 });
    const res = await put(withFixed.documentId, { restaurantPortion: true });
    expect(noPer(res.body.data.items)[0]).toEqual(bar);
    expect(prompt()).toContain('| fixed');
    expect(prompt()).not.toContain('Cheeseburger | 1 burger');

    const plain = await create();
    await put(plain.documentId, { restaurantPortion: true });
    expect(prompt(1)).not.toContain('<items>');
  });
});

describe('refusals (400)', () => {
  it('correction_with_numbers: a correction with items, calories or proteinG; nothing stored, no call', async () => {
    const entry = await create();
    for (const extra of [{ items: [burger] }, { calories: 100 }, { proteinG: 5 }]) {
      const res = await put(entry.documentId, { correction: NOTE, ...extra });
      expect(res.status).toBe(400);
      expect(res.body.error.details.code).toBe('correction_with_numbers');
    }
    expect((await stored(entry.documentId)).correction).toBeNull();
    expect(fake.calls).toHaveLength(0);
    // Clearing it with numbers is fine: no estimate runs
    expect((await put(entry.documentId, { correction: null, calories: 700 })).status).toBe(200);
  });

  it('label_exact: a correction or restaurantPortion: true on a label entry; no call, no ledger row', async () => {
    const entry = await create({ label: { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 }, items: undefined, calories: null, proteinG: undefined });
    for (const data of [{ correction: NOTE }, { restaurantPortion: true }, { correction: NOTE, label: { servingSize: '1 bar', kcalPerServing: 100, proteinPerServing: 10, servingsEaten: 1 } }]) {
      const res = await put(entry.documentId, data);
      expect(res.status).toBe(400);
      expect(res.body.error.details.code).toBe('label_exact');
    }
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
    expect(await stored(entry.documentId)).toMatchObject({ correction: null, restaurantPortion: false });

    // The same PUT may clear the label first
    const cleared = await put(entry.documentId, { label: null, correction: NOTE });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toMatchObject({ correction: NOTE, estimateExact: false, label: null });
    expect(fake.calls).toHaveLength(1);
  });

  it('11. a hand-edited label entry (estimateExact false, label kept) accepts a correction and a restaurant portion', async () => {
    const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 };
    const entry = await create({ label, items: undefined, calories: null, proteinG: undefined });
    const edited = await put(entry.documentId, { calories: 210 });
    expect(edited.body.data).toMatchObject({ estimateExact: false, label });

    const corrected = await put(entry.documentId, { correction: NOTE });
    expect(corrected.status).toBe(200);
    // Re-estimated: source "ai", still not exact, the label kept as the record of what was read
    expect(corrected.body.data).toMatchObject({ correction: NOTE, calories: 760, label, source: 'ai', estimateExact: false });
    const restaurant = await put(entry.documentId, { restaurantPortion: true });
    expect(restaurant.status).toBe(200);
    expect(fake.calls).toHaveLength(2);

    expect(restaurant.body.data).toMatchObject({ source: 'ai', estimateExact: false, label });

    // A failed re-estimate of a hand-edited label entry leaves its source alone
    const other = await create({ label, items: undefined, calories: null, proteinG: undefined });
    await put(other.documentId, { calories: 210 });
    useFake(0, { kind: 'throw' });
    const failed = await put(other.documentId, { correction: NOTE });
    expect(failed.body.data).toMatchObject({ estimateStatus: 'failed', source: 'label', estimateExact: false, calories: 210 });
    useFake(0, { kind: 'ok', output: doubled });

    // A PUT with a label makes it exact again, and refusing again
    expect((await put(entry.documentId, { label })).body.data.estimateExact).toBe(true);
    expect((await put(entry.documentId, { correction: 'again' })).body.error.details.code).toBe('label_exact');
  });
});

describe('the correction text is never logged (spy on strapi.log and the ledger)', () => {
  const LEVELS = ['error', 'warn', 'info', 'http', 'verbose', 'debug'] as const;
  let spies: jest.SpyInstance[];
  beforeEach(() => {
    const log = getStrapi().log as unknown as Record<string, (...a: unknown[]) => unknown>;
    spies = LEVELS.filter((l) => typeof log[l] === 'function').map((l) => jest.spyOn(log, l as never));
  });
  afterEach(() => spies.forEach((s) => s.mockRestore()));
  const logged = () => JSON.stringify(spies.flatMap((s) => s.mock.calls));

  it('on success, on a model failure, and on each 400', async () => {
    const entry = await create();
    await put(entry.documentId, { correction: NOTE });
    useFake(0, { kind: 'throw', error: Object.assign(new Error(`upstream echoed ${NOTE}`), { status: 500 }) });
    const failed = await put(entry.documentId, { correction: `${NOTE}!` });
    expect(failed.body.data.estimateStatus).toBe('failed');
    const withNumbers = await put(entry.documentId, { correction: NOTE, calories: 1 });
    const label = await create({ label: { servingSize: '1 bar', kcalPerServing: 100, proteinPerServing: 10, servingsEaten: 1 }, items: undefined, calories: null, proteinG: undefined });
    const exact = await put(label.documentId, { correction: NOTE });

    expect(logged()).not.toContain('quartz-71');
    for (const res of [withNumbers, exact]) expect(JSON.stringify(res.body)).not.toContain('quartz-71');
    expect(JSON.stringify(await usageRows().findMany({}))).not.toContain('quartz-71');
  });
});

describe('item amounts and the §E merge over HTTP', () => {
  const rice = { name: 'Rice', portion: '1 cup', calories: 205, proteinG: 4.3, quantity: 1, unit: 'cup' };
  const bare = ({ name, portion, calories, proteinG }: typeof rice) => ({ name, portion, calories, proteinG });

  it('items carry quantity, unit and fixed; one without the other is 400; null is not stored', async () => {
    const entry = await create({ items: [rice, { ...bare(rice), name: 'Beans', quantity: null, unit: null }], calories: 410, proteinG: 8.6 });
    expect(entry.items).toEqual([rice, { ...bare(rice), name: 'Beans' }]);
    const res = await request().post(MEALS).set(as(member.token)).send({ data: meal({ items: [{ ...bare(rice), quantity: 1 }] }) });
    expect(res.status).toBe(400);
    // 12. on a PUT: { quantity: null } alone clears both; null with a value is 400
    const cleared = await put(entry.documentId, { items: [{ ...bare(rice), quantity: null }] });
    expect(cleared.body.data.items).toEqual([bare(rice)]);
    expect((await put(entry.documentId, { items: [{ ...bare(rice), quantity: null, unit: 'g' }] })).status).toBe(400);
  });

  it.each([
    ['meal entry', MEALS, () => meal({ items: [rice, bar], calories: 405, proteinG: 24.3 })],
    ['saved meal', saved.path, () => ({ ...saved.input(), items: [rice, bar], calories: 405, proteinG: 24.3 })],
  ])('%s PUT: kept on a match, cleared on a changed portion, label stays label, edits become hand', async (_n, path, input) => {
    const created = await request().post(path).set(as(member.token)).send({ data: input() });
    expect(created.status).toBe(201);
    const id = created.body.data.documentId;
    const res = await request()
      .put(`${path}/${id}`)
      .set(as(member.token))
      .send({ data: { items: [bare(bar as never), bare(rice), { ...bare(rice), portion: '2 cups', calories: 410 }] } });
    expect(res.status).toBe(200);
    expect(noPer(res.body.data.items)).toEqual([bar, rice, { ...bare(rice), portion: '2 cups', calories: 410 }]);
    expect(res.body.data).toMatchObject({ calories: 815, proteinG: 28.6 });

    const edited = await request().put(`${path}/${id}`).set(as(member.token)).send({ data: { items: [{ ...bare(bar as never), calories: 210 }] } });
    expect(edited.body.data.items).toEqual([{ ...bar, calories: 210, fixed: 'hand' }]);
  });

  it("another user's row is never a merge source", async () => {
    const theirs = await create({ items: [rice], calories: 205, proteinG: 4.3 }, (await createUser({ role: 'Member' })).token);
    expect((await put(theirs.documentId, { items: [bare(rice)] })).status).toBe(404);
  });
});
