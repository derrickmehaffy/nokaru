import { createEstimator } from '../../src/services/estimator';
import { uuid } from '../helpers/fixtures';
import { burgerEstimate, fakeAnthropic, fakeAnthropicWithLatency, type FakeReply } from '../helpers/fake-anthropic';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const MEALS = '/api/meal-entries';

const meal = (over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-11-28T18:30:00.000Z',
  localDate: '2026-11-28',
  slot: 'lunch',
  description: 'Cheeseburger with ketchup and a side salad',
  calories: null,
  source: 'ai',
  ...over,
});

let fake: ReturnType<typeof fakeAnthropic>;
const useFake = (...replies: FakeReply[]) => {
  fake = fakeAnthropic(...replies);
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
};

const usageRows = () => getStrapi().db.query('api::ai-usage.ai-usage');
const todayUtc = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);

let member: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
});

beforeEach(async () => {
  useFake({ kind: 'ok', output: burgerEstimate });
  await usageRows().deleteMany({ where: {} });
  delete process.env.AI_MONTHLY_BUDGET_USD;
});

afterAll(async () => {
  await teardownStrapi();
});

it('create with calories null returns estimateStatus done and items', async () => {
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(res.status).toBe(201);
  expect(res.body.data.estimateStatus).toBe('done');
  expect(res.body.data.items).toHaveLength(3);
  expect(res.body.data.notes).toMatch(/quarter-pound/);
  expect(fake.calls).toHaveLength(1);
});

it('totals are recomputed from items', async () => {
  const lying = { ...burgerEstimate, calories: 9999, proteinG: 1 } as typeof burgerEstimate;
  useFake({ kind: 'ok', output: lying });
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal({ calories: null, proteinG: 5 }) });
  expect(res.body.data.calories).toBe(620);
  expect(res.body.data.proteinG).toBe(32);
});

it('records one ai-usage row with the cost of the call', async () => {
  await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  const rows = await usageRows().findMany({ populate: ['owner'] });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ inputTokens: 900, outputTokens: 300, model: 'claude-haiku-5-5', localDate: todayUtc() });
  // 900 × $0.10/MTok + 300 × $0.50/MTok
  expect(Number(rows[0].costUsd)).toBeCloseTo(0.00024, 8);
  expect(rows[0].owner.documentId).toBe(member.documentId);
});

it('a server-side fallback is charged per attempt, the rescue at the serving model\'s price', async () => {
  fake = fakeAnthropic({ kind: 'ok', output: burgerEstimate, fallbackTo: 'claude-opus-4-8' });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-sonnet-5-5' }));
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(res.body.data.estimateStatus).toBe('done');
  const [row] = await usageRows().findMany({});
  // Declined before output: Sonnet 5.5 900 in / 0 out ($0.0018) + Opus 4.8 rescue 900 in / 300 out ($0.012)
  expect(Number(row.costUsd)).toBeCloseTo(0.0018 + 0.012, 8);
  expect(row.inputTokens).toBe(1800);
  expect(row.outputTokens).toBe(300);
  expect(row.model).toBe('claude-opus-4-8');
});

it('a reservation for a model with fallbacks covers a full rescue at the dearest price', async () => {
  const slow = fakeAnthropicWithLatency(1500, { kind: 'ok', output: burgerEstimate });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: slow.client, model: 'claude-sonnet-5-5' }));
  const pending = request().post(MEALS).set(as(member.token)).send({ data: meal() }).then((r) => r);
  // The reservation is written before the (slow) model call: wait for it rather than a fixed time,
  // which a slower database (Postgres) can overrun
  let reserved: { costUsd: unknown } | undefined;
  for (let waited = 0; !reserved && waited < 1200; waited += 25) {
    [reserved] = await usageRows().findMany({});
    if (!reserved) await new Promise((r) => setTimeout(r, 25));
  }
  if (!reserved) throw new Error('no reservation while the estimate was running');
  // 4,000 in / 8,000 out at Sonnet 5.5 ($0.088) + the same at the dearest listed ($0.22)
  expect(Number(reserved.costUsd)).toBeCloseTo(0.088 + 0.22, 6);
  await pending;
});

it('ai-usage has no public routes', async () => {
  expect((await request().get('/api/ai-usages').set(as(member.token))).status).toBe(404);
});

it('create with calories set does not call the estimator', async () => {
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal({ calories: 450, proteinG: 30, source: 'manual' }) });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ calories: 450, estimateStatus: 'done' });
  expect(fake.calls).toHaveLength(0);
});

it('an empty description is refused before any estimate', async () => {
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal({ description: '' }) });
  expect(res.status).toBe(400);
  expect(fake.calls).toHaveLength(0);
});

it('61st estimate in a day → failed with estimateError daily_limit', async () => {
  const user = await createUser({ role: 'Member' });
  for (let i = 0; i < 60; i += 1) {
    await usageRows().create({
      data: { owner: (await userRow(user.documentId)).id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' },
    });
  }
  const res = await request().post(MEALS).set(as(user.token)).send({ data: meal() });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'daily_limit', calories: null });
  expect(fake.calls).toHaveLength(0);

  // Another user is unaffected
  const other = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(other.body.data.estimateStatus).toBe('done');
});

it('monthly budget exhausted → failed with budget', async () => {
  process.env.AI_MONTHLY_BUDGET_USD = '0.5';
  await usageRows().create({
    data: { owner: (await userRow(member.documentId)).id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0.5, model: 'm' },
  });
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'budget' });
  expect(fake.calls).toHaveLength(0);
});

it('pending user cannot create meals', async () => {
  const pending = await createUser({ role: 'Pending' });
  const res = await request().post(MEALS).set(as(pending.token)).send({ data: meal() });
  expect(res.status).toBe(403);
  expect(fake.calls).toHaveLength(0);
  expect(await usageRows().count()).toBe(0);
});

it('restaurantPortion update re-estimates', async () => {
  const created = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  const bigger = { ...burgerEstimate, items: [{ name: 'Restaurant cheeseburger', portion: '1 large', calories: 900, proteinG: 45 }] };
  useFake({ kind: 'ok', output: bigger });

  const res = await request()
    .put(`${MEALS}/${created.body.data.documentId}`)
    .set(as(member.token))
    .send({ data: { restaurantPortion: true } });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ restaurantPortion: true, calories: 900, proteinG: 45, estimateStatus: 'done' });
  expect(fake.calls).toHaveLength(1);
  expect(JSON.stringify(fake.calls[0].messages)).toMatch(/restaurant/i);

  // Unchanged (already true): no new estimate
  await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(member.token)).send({ data: { restaurantPortion: true } });
  expect(fake.calls).toHaveLength(1);
});

it('concurrent restaurantPortion updates of one entry re-estimate once: 1 call, 1 ledger row, every answer 200', async () => {
  const created = await request()
    .post(MEALS)
    .set(as(member.token))
    .send({ data: meal({ calories: 620, proteinG: 32, items: burgerEstimate.items, source: 'manual' }) });
  expect(await usageRows().count()).toBe(0);
  const bigger = { ...burgerEstimate, items: [{ name: 'Restaurant cheeseburger', portion: '1 large', calories: 900, proteinG: 45 }] };
  fake = fakeAnthropicWithLatency(300, { kind: 'ok', output: bigger });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));

  const put = () => request().put(`${MEALS}/${created.body.data.documentId}`).set(as(member.token)).send({ data: { restaurantPortion: true } });
  const results = await Promise.all(Array.from({ length: 5 }, put));
  expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
  expect(fake.calls).toHaveLength(1);
  expect(await usageRows().count()).toBe(1);
  for (const r of results) expect(r.body.data).toMatchObject({ restaurantPortion: true, calories: 900, proteinG: 45, estimateStatus: 'done' });

  // A retry after it finished: still no second call
  expect((await put()).status).toBe(200);
  expect(fake.calls).toHaveLength(1);
});

it("another user's concurrent update of the entry never estimates it or waits forever", async () => {
  const other = await createUser({ role: 'Member' });
  const created = await request()
    .post(MEALS)
    .set(as(member.token))
    .send({ data: meal({ calories: 620, proteinG: 32, items: burgerEstimate.items, source: 'manual' }) });
  fake = fakeAnthropicWithLatency(300, { kind: 'ok', output: burgerEstimate });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
  const path = `${MEALS}/${created.body.data.documentId}`;
  const [mine, theirs] = await Promise.all([
    request().put(path).set(as(member.token)).send({ data: { restaurantPortion: true } }),
    request().put(path).set(as(other.token)).send({ data: { restaurantPortion: true } }),
  ]);
  expect(mine.status).toBe(200);
  expect(theirs.status).toBe(404);
  expect(fake.calls).toHaveLength(1);
});

it('an update that is not a restaurantPortion change does not re-estimate', async () => {
  const created = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  useFake({ kind: 'ok', output: burgerEstimate });
  await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(member.token)).send({ data: { slot: 'dinner' } });
  expect(fake.calls).toHaveLength(0);
});

it('estimator failure still saves the entry with status failed', async () => {
  useFake({ kind: 'throw' });
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model', calories: null });

  useFake({ kind: 'refusal' });
  const refused = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(refused.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model' });
  // Both attempts count: the thrown call at the reserved (conservative) cost, the refusal at its real usage
  const rows = await usageRows().findMany({ orderBy: { id: 'asc' } });
  expect(rows).toHaveLength(2);
  expect(Number(rows[0].costUsd)).toBeGreaterThan(0.001);
  expect(rows[1]).toMatchObject({ inputTokens: 900, outputTokens: 300 });
});

describe('a call the API rejected before running the model is not charged', () => {
  const apiError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

  it.each([400, 401, 403, 404])('HTTP %i: the reservation is released (cost 0), the meal saved failed/model', async (status) => {
    useFake({ kind: 'throw', error: apiError(status) });
    const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model' });
    const rows = await usageRows().findMany({});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ inputTokens: 0, outputTokens: 0 });
    expect(Number(rows[0].costUsd)).toBe(0);
  });

  it.each([
    ['HTTP 429', apiError(429)],
    ['HTTP 500', apiError(500)],
    ['HTTP 529', apiError(529)],
    ['no status (timeout, network)', new Error('socket hang up')],
  ])('%s: billing is unknown, so the reserved cost is kept', async (_label, error) => {
    useFake({ kind: 'throw', error });
    await request().post(MEALS).set(as(member.token)).send({ data: meal() });
    const rows = await usageRows().findMany({});
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].costUsd)).toBeGreaterThan(0.001);
  });

  it('a released reservation still counts toward the daily limit (one attempt)', async () => {
    useFake({ kind: 'throw', error: apiError(401) });
    await request().post(MEALS).set(as(member.token)).send({ data: meal() });
    expect(await usageRows().count({ where: { localDate: todayUtc() } })).toBe(1);
  });
});

it('the formula basis (or any profile field) never reaches the model', async () => {
  const user = await createUser({ role: 'Member' });
  const saved = await request()
    .put('/api/me/profile')
    .set(as(user.token))
    .send({
      data: {
        heightCm: 170, birthDate: '1990-01-01', formulaBasis: 'average', activityLevel: 'sedentary', goalWeightKg: 70,
        startWeightKg: 80, startDate: '2026-11-28', units: 'metric', timezone: 'UTC', theme: 'dark',
      },
    });
  expect(saved.status).toBe(200);
  expect(saved.body.formulaBasis).toBe('average');
  await request().post(MEALS).set(as(user.token)).send({ data: meal() });
  expect(fake.calls).toHaveLength(1);
  const sent = JSON.stringify(fake.calls[0]);
  expect(sent).not.toMatch(/formulaBasis|formula_basis|\bsex\b|gender|average|heightCm|birthDate/i);
});

it('parallel creates cannot exceed the daily limit', async () => {
  const user = await createUser({ role: 'Member' });
  const id = (await userRow(user.documentId)).id;
  for (let i = 0; i < 57; i += 1) {
    await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
  }
  const results = await Promise.all(
    Array.from({ length: 8 }, () => request().post(MEALS).set(as(user.token)).send({ data: meal() }))
  );
  const statuses = results.map((r) => r.body.data.estimateStatus);
  expect(statuses.filter((s) => s === 'done')).toHaveLength(3);
  expect(statuses.filter((s) => s === 'failed')).toHaveLength(5);
  expect(await usageRows().count({ where: { owner: { id } } })).toBe(60);
});

it('servings outside the schema are never sent to the model', async () => {
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal({ servings: 1e9 }) });
  expect(fake.calls).toHaveLength(0);
  expect(await usageRows().count()).toBe(0);
  expect(res.status).toBe(400);
});

it('a retry storm of one clientId reaches the model once: 1 call, 1 ledger row, 1×201 and 9×409', async () => {
  fake = fakeAnthropicWithLatency(300, { kind: 'ok', output: burgerEstimate });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
  const data = meal();
  const results = await Promise.all(
    Array.from({ length: 10 }, () => request().post(MEALS).set(as(member.token)).send({ data }))
  );
  const statuses = results.map((r) => r.status).sort();
  expect(statuses.filter((s) => s === 201)).toHaveLength(1);
  expect(statuses.filter((s) => s === 409)).toHaveLength(9);
  expect(fake.calls).toHaveLength(1);
  expect(await usageRows().count()).toBe(1);
  expect(results.find((r) => r.status === 201)!.body.data.estimateStatus).toBe('done');
});

it("another user's clientId: 409, no model call, and never an un-estimated save", async () => {
  const B = await createUser({ role: 'Member' });
  const data = meal();
  await request().post(MEALS).set(as(member.token)).send({ data });
  const callsBefore = fake.calls.length;
  const res = await request().post(MEALS).set(as(B.token)).send({ data });
  expect(res.status).toBe(409);
  expect(fake.calls).toHaveLength(callsBefore);
  const rows = await getStrapi().db.query('api::meal-entry.meal-entry').findMany({ where: { clientId: data.clientId }, populate: ['owner'] });
  expect(rows).toHaveLength(1);
  expect(rows[0].owner.documentId).toBe(member.documentId);
});

it('B reusing a clientId does not stop B\'s own new meals being estimated', async () => {
  const B = await createUser({ role: 'Member' });
  await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  const mine = await request().post(MEALS).set(as(B.token)).send({ data: meal() });
  expect(mine.body.data.estimateStatus).toBe('done');
});

it('over the limit, the client\'s own items are kept with totals recomputed from them', async () => {
  process.env.AI_MONTHLY_BUDGET_USD = '0';
  const items = [
    { name: 'Egg', portion: '1', calories: 70, proteinG: 6.2 },
    { name: 'Toast', portion: '1 slice', calories: 80, proteinG: 3 },
  ];
  const withItems = await request().post(MEALS).set(as(member.token)).send({ data: meal({ items }) });
  expect(withItems.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'budget', calories: 150, proteinG: 9.2 });
  expect(withItems.body.data.items).toHaveLength(2);

  const without = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(without.body.data).toMatchObject({ items: [], calories: null, proteinG: null });
  expect(fake.calls).toHaveLength(0);
});

it('model output over a cap: failed, model_output_invalid, usage recorded, nothing invalid stored, never a 500', async () => {
  useFake({ kind: 'ok', output: { ...burgerEstimate, items: [{ name: 'x', portion: '1', calories: 1e12, proteinG: 1 }] } });
  const res = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model_output_invalid', calories: null, items: [] });
  expect(await usageRows().count()).toBe(1);
  expect((await usageRows().findOne({})).inputTokens).toBe(900);
});

it('the monthly spend is one SUM over this month only', async () => {
  const { monthSpentUsd } = await import('../../src/middlewares/meal-estimate');
  const id = (await userRow(member.documentId)).id;
  await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0.25, model: 'm' } });
  await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0.5, model: 'm' } });
  await usageRows().create({ data: { owner: id, month: '2020-01', localDate: '2020-01-15', inputTokens: 1, outputTokens: 1, costUsd: 99, model: 'm' } });
  expect(await monthSpentUsd(getStrapi())).toBeCloseTo(0.75, 6);
  // A row with no month counts (fail closed)
  const { tableName } = getStrapi().db.metadata.get('api::ai-usage.ai-usage');
  await getStrapi().db.connection(tableName).insert({ month: null, local_date: '2020-01-01', input_tokens: 0, output_tokens: 0, cost_usd: 1, model: 'm' });
  expect(await monthSpentUsd(getStrapi())).toBeCloseTo(1.75, 6);
});

it('a duplicate clientId is a 409 and is not estimated again', async () => {
  const data = meal();
  await request().post(MEALS).set(as(member.token)).send({ data });
  const again = await request().post(MEALS).set(as(member.token)).send({ data });
  expect(again.status).toBe(409);
  expect(fake.calls).toHaveLength(1);
});

describe('a retried create whose clientId is in flight: never a 409 for a meal that doesn’t exist', () => {
  afterEach(() => {
    delete process.env.IN_FLIGHT_WAIT_MS;
  });

  it('an estimate billed but no meal saved (the first save failed): saved unestimated, billed once, not 409', async () => {
    process.env.IN_FLIGHT_WAIT_MS = '300';
    const data = meal();
    const owner = await userRow(member.documentId);
    await usageRows().create({ data: { owner: owner.id, clientId: data.clientId, month: thisMonth(), localDate: todayUtc(), inputTokens: 900, outputTokens: 120, costUsd: 0.001, model: 'x' } });
    const before = await usageRows().count();
    const res = await request().post(MEALS).set(as(member.token)).send({ data });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ clientId: data.clientId, estimateStatus: 'failed', estimateError: 'model', calories: null });
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(before);
  });

  it('a retry while the first is still estimating waits for its row and answers 409 (the storm above, slower)', async () => {
    fake = fakeAnthropicWithLatency(1_000, { kind: 'ok', output: burgerEstimate });
    getStrapi()
      .service('api::estimator.estimator')
      .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
    const data = meal();
    // supertest starts a request only once it's awaited or then'd
    const first = request().post(MEALS).set(as(member.token)).send({ data }).then((r) => r);
    await new Promise((r) => setTimeout(r, 200));
    const retry = await request().post(MEALS).set(as(member.token)).send({ data });
    expect((await first).status).toBe(201);
    expect(retry.status).toBe(409);
    expect(fake.calls).toHaveLength(1);
    const rows = await getStrapi().db.query('api::meal-entry.meal-entry').findMany({ where: { clientId: data.clientId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].estimateStatus).toBe('done');
  });
});

async function userRow(documentId: string): Promise<{ id: number }> {
  return getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId } });
}

describe('a failed estimate never erases what the user entered (data-loss fix)', () => {
  const manual = {
    items: [
      { name: 'Grilled salmon', portion: '6 oz', calories: 350, proteinG: 34 },
      { name: 'Rice', portion: '1 cup', calories: 205, proteinG: 4.3 },
    ],
    calories: 555,
    proteinG: 38.3,
    source: 'manual',
  };
  const kept = { calories: 555, proteinG: 38.3, items: manual.items };

  /** A manual meal, then a restaurantPortion re-estimate that fails for `reason`. */
  const reEstimateFailing = async (setup: () => Promise<void>) => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: meal(manual) });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject(kept);
    await setup();
    const res = await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(member.token)).send({ data: { restaurantPortion: true } });
    expect(res.status).toBe(200);
    const stored = await request().get(`${MEALS}/${created.body.data.documentId}`).set(as(member.token));
    return { answer: res.body.data, stored: stored.body.data };
  };

  it.each<[string, string, () => Promise<void>]>([
    ['the model call throws', 'model', async () => useFake({ kind: 'throw' })],
    ['the model refuses', 'model', async () => useFake({ kind: 'refusal' })],
    ['the answer breaks a cap', 'model_output_invalid', async () => useFake({ kind: 'ok', output: { ...burgerEstimate, items: [{ name: 'x', portion: 'y', calories: 1e9, proteinG: 1 }] } })],
    [
      'the daily limit is reached',
      'daily_limit',
      async () => {
        const id = (await userRow(member.documentId)).id;
        for (let i = 0; i < 60; i += 1) {
          await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
        }
      },
    ],
    ['the monthly budget is spent', 'budget', async () => { process.env.AI_MONTHLY_BUDGET_USD = '0'; }],
  ])('re-estimate fails because %s: numbers kept, only status and error change', async (_reason, error, setup) => {
    const { answer, stored } = await reEstimateFailing(setup);
    for (const row of [answer, stored]) {
      expect(row).toMatchObject({ ...kept, estimateStatus: 'failed', estimateError: error, restaurantPortion: true });
    }
  });

  it("the model's notes from an earlier estimate survive a failed re-estimate", async () => {
    useFake({ kind: 'ok', output: burgerEstimate });
    const created = await request().post(MEALS).set(as(member.token)).send({ data: meal() });
    expect(created.body.data.notes).toMatch(/quarter-pound/);
    useFake({ kind: 'throw' });
    const res = await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(member.token)).send({ data: { restaurantPortion: true } });
    const stored = await request().get(`${MEALS}/${created.body.data.documentId}`).set(as(member.token));
    for (const row of [res.body.data, stored.body.data]) {
      expect(row).toMatchObject({ notes: created.body.data.notes, calories: created.body.data.calories, estimateStatus: 'failed', estimateError: 'model' });
    }
  });

  it('a successful re-estimate still replaces them, as before', async () => {
    const { answer } = await reEstimateFailing(async () => useFake({ kind: 'ok', output: burgerEstimate }));
    expect(answer).toMatchObject({ calories: 620, proteinG: 32, estimateStatus: 'done', estimateError: null });
  });

  it('a first estimate that fails on create keeps what the client sent (null if nothing)', async () => {
    useFake({ kind: 'throw' });
    const none = await request().post(MEALS).set(as(member.token)).send({ data: meal({ calories: null }) });
    expect(none.body.data).toMatchObject({ calories: null, proteinG: null, items: [], estimateStatus: 'failed', estimateError: 'model' });
    const withProtein = await request().post(MEALS).set(as(member.token)).send({ data: meal({ calories: null, proteinG: 25 }) });
    expect(withProtein.body.data).toMatchObject({ calories: null, proteinG: 25, estimateStatus: 'failed' });
  });
});
