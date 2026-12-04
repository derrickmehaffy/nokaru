/**
 * GET /api/meal-entries/:documentId/estimate-info (developer options, spec §8.8), and the meal_photos
 * owner lookup indexes (QA carry-forward from #12).
 */
import { getStrapi, pgSchema, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const ownerId = async (documentId: string) => (await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })).id as number;
const info = (documentId: string, token?: string) => {
  const req = request().get(`/api/meal-entries/${documentId}/estimate-info`);
  return token ? req.set(as(token)) : req;
};

/** A meal and the ledger rows of its estimate, written straight to the store. */
const mealWithUsage = async (owner: number, attempts: Array<{ model: string; inputTokens: number; outputTokens: number }>) => {
  const clientId = crypto.randomUUID();
  const meal = await getStrapi().db.query(MEAL).create({
    data: { owner, clientId, localDate: '2026-11-30', eatenAt: new Date(), slot: 'lunch', description: 'Soup', items: [], calories: 300, proteinG: 10, source: 'ai', estimateStatus: 'done' },
  });
  for (const a of attempts) {
    await getStrapi().db.query(USAGE).create({ data: { owner, clientId, month: '2026-11', localDate: '2026-11-30', costUsd: 0.0123, ...a } });
  }
  return meal.documentId as string;
};

it('the owner gets the model and tokens per attempt, oldest first; never the cost or the prompt', async () => {
  const user = await createUser({ role: 'Member' });
  const id = await mealWithUsage(await ownerId(user.documentId), [
    { model: 'claude-sonnet-5-5', inputTokens: 900, outputTokens: 0 },
    { model: 'claude-opus-4-8', inputTokens: 900, outputTokens: 300 },
  ]);
  const res = await info(id, user.token);
  expect(res.status).toBe(200);
  expect(res.body.data.estimateStatus).toBe('done');
  expect(res.body.data.attempts.map((a: { model: string; inputTokens: number; outputTokens: number }) => [a.model, a.inputTokens, a.outputTokens])).toEqual([
    ['claude-sonnet-5-5', 900, 0],
    ['claude-opus-4-8', 900, 300],
  ]);
  expect(Object.keys(res.body.data.attempts[0]).sort()).toEqual(['at', 'inputTokens', 'model', 'outputTokens']);
  expect(JSON.stringify(res.body)).not.toMatch(/cost|prompt|system/i);
});

it('another user’s meal is a 404, the same as none; no token or a Pending user is refused', async () => {
  const a = await createUser({ role: 'Member' });
  const b = await createUser({ role: 'Member' });
  const pending = await createUser({ role: 'Pending' });
  const id = await mealWithUsage(await ownerId(a.documentId), [{ model: 'claude-sonnet-5-5', inputTokens: 1, outputTokens: 1 }]);
  expect((await info(id, b.token)).status).toBe(404);
  expect((await info('nosuchmeal', b.token)).status).toBe(404);
  expect((await info(id)).status).toBe(403);
  expect((await info(id, pending.token)).status).toBe(403);
});

it('a deleted (tombstoned) meal is a 404, the same as none', async () => {
  const user = await createUser({ role: 'Member' });
  const id = await mealWithUsage(await ownerId(user.documentId), [{ model: 'claude-sonnet-5-5', inputTokens: 1, outputTokens: 1 }]);
  expect((await info(id, user.token)).status).toBe(200);
  await getStrapi().db.query(MEAL).update({ where: { documentId: id }, data: { deletedAt: new Date() } });
  expect((await info(id, user.token)).status).toBe(404);
});

it('a meal with no estimate (a label or a manual entry) has no attempts', async () => {
  const user = await createUser({ role: 'Member' });
  const id = await mealWithUsage(await ownerId(user.documentId), []);
  expect((await info(id, user.token)).body.data.attempts).toEqual([]);
});

it('meal_photos owner lookups are indexed (the relation link table) and the meal_entry is unique', async () => {
  const knex = getStrapi().db.connection;
  const names =
    getStrapi().db.dialect.client === 'sqlite'
      ? ((await knex.raw("select name from sqlite_master where type = 'index'")) as Array<{ name: string }>).map((r) => r.name)
      : ((await knex.raw('select indexname as name from pg_indexes where schemaname = ?', [pgSchema()])) as { rows: Array<{ name: string }> }).rows.map((r) => r.name);
  expect(names).toEqual(expect.arrayContaining(['meal_photos_owner_lnk_fk', 'meal_photos_owner_lnk_ifk', 'meal_photos_meal_entry_uq', 'meal_photos_sync_cursor_idx']));
});
