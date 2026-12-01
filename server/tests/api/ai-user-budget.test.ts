/**
 * Camera contract S1: one user's monthly AI cap (AI_USER_MONTHLY_BUDGET_USD, default 3 USD) over
 * every call on the ledger. No paid calls: fake estimators.
 */
import { DAILY_LIMIT, reserve, userBudgetUsd } from '../../src/services/ledger';
import type { PhotoEstimator } from '../../src/services/estimator/photo';
import { uuid } from '../helpers/fixtures';
import { solidJpeg } from '../helpers/images';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const USAGE = 'api::ai-usage.ai-usage';
const MODEL = 'claude-haiku-5-5';
const month = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

type U = { token: string; documentId: string; id: number };
const member = async (): Promise<U> => {
  const u = await createUser({ role: 'Member' });
  const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: u.documentId } });
  return { ...u, id: row.id as number };
};
/** Spend already on the ledger this month for `u` (a past call). */
const spend = (u: U, costUsd: number, localDate = '2000-01-01') =>
  getStrapi().db.query(USAGE).create({ data: { owner: u.id, clientId: null, month: month(), localDate, inputTokens: 0, outputTokens: 0, costUsd, model: MODEL } });

const env = { user: process.env.AI_USER_MONTHLY_BUDGET_USD, all: process.env.AI_MONTHLY_BUDGET_USD };

beforeAll(async () => {
  await setupStrapi();
  process.env.AI_MONTHLY_BUDGET_USD = '100000';
  const photo: PhotoEstimator = { async estimate() { return { status: 'ok', estimate: { kind: 'unknown', reason: 'test' }, usage: { inputTokens: 0, outputTokens: 0 } }; } };
  getStrapi().service('api::estimator.estimator').usePhoto(photo);
  getStrapi().service('api::estimator.estimator').use({ async estimate() { return { status: 'done', items: [{ name: 'Toast', portion: '1 slice', calories: 80, proteinG: 3 }], usage: { inputTokens: 0, outputTokens: 0 } }; } });
});
afterAll(async () => {
  for (const [k, v] of [['AI_USER_MONTHLY_BUDGET_USD', env.user], ['AI_MONTHLY_BUDGET_USD', env.all]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await teardownStrapi();
});
afterEach(() => {
  delete process.env.AI_USER_MONTHLY_BUDGET_USD;
});

describe('the per-user monthly cap', () => {
  it('defaults to 3 USD; a bad value falls back to 3', () => {
    expect(userBudgetUsd()).toBe(3);
    process.env.AI_USER_MONTHLY_BUDGET_USD = 'lots';
    expect(userBudgetUsd()).toBe(3);
    process.env.AI_USER_MONTHLY_BUDGET_USD = '0.5';
    expect(userBudgetUsd()).toBe(0.5);
  });

  it('refuses at the cap, counting every call this month; another user is unaffected; last month doesn’t count', async () => {
    const a = await member();
    const b = await member();
    await spend(a, 2.999);
    expect(await reserve(getStrapi(), { ownerId: a.id, clientId: null, model: MODEL })).toEqual(expect.objectContaining({ id: expect.any(Number) }));
    // That reservation's worst-case cost now counts too
    expect(await reserve(getStrapi(), { ownerId: a.id, clientId: null, model: MODEL })).toBe('user_budget');
    expect(await reserve(getStrapi(), { ownerId: b.id, clientId: null, model: MODEL })).toEqual(expect.objectContaining({ id: expect.any(Number) }));
    const c = await member();
    await getStrapi().db.query(USAGE).create({ data: { owner: c.id, month: '2000-01', localDate: '2000-01-01', inputTokens: 0, outputTokens: 0, costUsd: 50, model: MODEL } });
    expect(typeof (await reserve(getStrapi(), { ownerId: c.id, clientId: null, model: MODEL }))).toBe('object');
  });

  it('the order: the daily limit, then this cap, then the all-users budget', async () => {
    const a = await member();
    for (let i = 0; i < DAILY_LIMIT; i++) await spend(a, 0.1, today());
    expect(await reserve(getStrapi(), { ownerId: a.id, clientId: null, model: MODEL })).toBe('daily_limit');
    const b = await member();
    await spend(b, 5);
    process.env.AI_MONTHLY_BUDGET_USD = '0';
    try {
      expect(await reserve(getStrapi(), { ownerId: b.id, clientId: null, model: MODEL })).toBe('user_budget');
      const c = await member();
      expect(await reserve(getStrapi(), { ownerId: c.id, clientId: null, model: MODEL })).toBe('budget');
    } finally {
      process.env.AI_MONTHLY_BUDGET_USD = '100000';
    }
  });

  it('concurrent calls can’t pass it', async () => {
    process.env.AI_USER_MONTHLY_BUDGET_USD = '0.0001';
    const a = await member();
    const results = await Promise.all(Array.from({ length: 6 }, () => reserve(getStrapi(), { ownerId: a.id, clientId: null, model: MODEL })));
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(1);
    expect(results.filter((r) => r === 'user_budget')).toHaveLength(5);
  });
});

describe('the answers, which 1.2.x can still parse', () => {
  it('a preview is 429 user_budget; a typed meal and a photo save store failed/budget', async () => {
    process.env.AI_USER_MONTHLY_BUDGET_USD = '1';
    const a = await member();
    await spend(a, 1);
    const preview = await request().post('/api/estimate/photo').set(as(a.token)).field('mode', 'meal').attach('image', await solidJpeg(64, 64), 'p.jpg');
    expect(preview.status).toBe(429);
    expect(preview.body.error.details.code).toBe('user_budget');
    const scale = await request().post('/api/estimate/scale').set(as(a.token)).attach('image', await solidJpeg(64, 64), 's.jpg');
    expect(scale.status).toBe(429);
    expect(scale.body.error.details.code).toBe('user_budget');

    const typed = await request()
      .post('/api/meal-entries')
      .set(as(a.token))
      .send({ data: { clientId: uuid(), eatenAt: '2026-11-28T12:00:00.000Z', localDate: '2026-11-28', slot: 'lunch', description: 'toast', source: 'ai' } });
    expect(typed.status).toBe(201);
    expect(typed.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'budget' });

    const data = { clientId: uuid(), eatenAt: '2026-11-28T12:00:00.000Z', localDate: '2026-11-28', slot: 'lunch', description: 'a plate', source: 'photo' };
    const saved = await request().post('/api/meal-entries/photo').set(as(a.token)).field('data', JSON.stringify(data)).field('mode', 'meal').attach('image', await solidJpeg(64, 64), 'm.jpg');
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'budget' });
  });
});
