/**
 * Recipe import from a photo (docs/contracts/recipe-import.md §2): POST /api/estimate/photo with
 * mode=recipe. The reader is a fake installed through the estimator service; no network.
 */
import { RECIPE_IMPORTS_PER_DAY } from '../../src/api/photo/controllers/photo';
import { consumeRate } from '../../src/lib/shared-attempts';
import { costUsd, dearestCostUsd } from '../../src/services/estimator/prices';
import { hasFallbacks } from '../../src/services/estimator/anthropic';
import { RECIPE_MAX_TOKENS, fakeRecipePhotoEstimator, type RecipePhotoEstimator, type RecipePhotoInput, type RecipePhotoResult } from '../../src/services/estimator/recipe-photo';
import { RecipePhotoEstimate } from '../../src/shared/schemas';
import { solidJpeg } from '../helpers/images';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const USAGE = 'api::ai-usage.ai-usage';
const PHOTO = 'api::meal-photo.meal-photo';
const MODEL = 'claude-sonnet-5-5';
type User = { token: string; documentId: string };
let A: User;
let jpeg: Buffer;

/** A reader that records each input and answers from `next`; `during` runs while the call is in flight. */
const inputs: RecipePhotoInput[] = [];
let next: () => RecipePhotoResult | Promise<RecipePhotoResult>;
let during: (() => Promise<void>) | null = null;
const fake = fakeRecipePhotoEstimator();
const reader: RecipePhotoEstimator = {
  model: MODEL,
  async estimate(input) {
    inputs.push(input);
    if (during) await during();
    return next();
  },
  async readText() {
    return next();
  },
};
const service = () => getStrapi().service('api::estimator.estimator') as unknown as { useRecipe(r: RecipePhotoEstimator): void };
const usageRows = () => getStrapi().db.query(USAGE);
const userId = async (documentId: string) => ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  jpeg = await solidJpeg(800, 600);
  service().useRecipe(reader);
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(() => {
  inputs.length = 0;
  during = null;
  next = async () => ({ ...(await fake.estimate({ image: { buffer: Buffer.alloc(0), mime: 'image/jpeg' } as never, fakeKind: 'recipe' })), usage: { inputTokens: 3000, outputTokens: 900 } });
});

const readRecipe = (user: User | null = A, fields: Record<string, string> = {}, headers: Record<string, string> = {}) => {
  let req = request().post('/api/estimate/photo');
  if (user) req = req.set(as(user.token));
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  for (const [k, v] of Object.entries({ mode: 'recipe', ...fields })) req = req.field(k, v);
  return req.attach('image', jpeg, { filename: 'recipe.jpg', contentType: 'image/jpeg' });
};

describe('mode=recipe', () => {
  it('answers the recipe as the shared schema says; one ledger row; nothing stored; the image goes to the reader', async () => {
    const owner = await userId(A.documentId);
    const rows = await usageRows().count({ where: { owner: { id: owner } } });
    const photos = await getStrapi().db.query(PHOTO).count({});
    const res = await readRecipe(A, { note: 'Half the salt' });
    expect(res.status).toBe(200);
    expect(RecipePhotoEstimate.parse(res.body.data)).toMatchObject({ kind: 'recipe', title: 'AI_FAKE chicken burrito bowl', perServing: { kcal: 520 } });
    expect(await usageRows().count({ where: { owner: { id: owner } } })).toBe(rows + 1);
    expect(await getStrapi().db.query(PHOTO).count({})).toBe(photos);
    expect(inputs).toHaveLength(1);
    expect(inputs[0].note).toBe('Half the salt');
    expect(inputs[0].image.mime).toBe('image/jpeg');
  });

  it('not a recipe: unknown with wanted recipe', async () => {
    next = () => fake.estimate({ image: {} as never, fakeKind: 'unknown' });
    expect((await readRecipe()).body.data).toMatchObject({ kind: 'unknown', wanted: 'recipe' });
  });

  it('a failed read is 502, and still counts as an estimate and an import (security on #451)', async () => {
    const user = await createUser({ role: 'Member' });
    next = () => ({ status: 'failed', error: 'model', usage: { inputTokens: 3000, outputTokens: 0 } });
    expect((await readRecipe(user)).status).toBe(502);
    expect(await usageRows().count({ where: { owner: { id: await userId(user.documentId) } } })).toBe(1);
    const left = await consumeRate(getStrapi(), 'recipe-import', user.documentId, 2, 86_400_000);
    // One import already counted, so only one more fits under a cap of 2
    expect(left.ok).toBe(true);
    expect((await consumeRate(getStrapi(), 'recipe-import', user.documentId, 2, 86_400_000)).ok).toBe(false);
  });

  it('the ledger reserves the recipe reader’s worst case before the call (security on #451)', async () => {
    const user = await createUser({ role: 'Member' });
    const owner = await userId(user.documentId);
    let reserved = NaN;
    during = async () => {
      const row = (await usageRows().findOne({ where: { owner: { id: owner } } })) as { costUsd: number | string };
      reserved = Number(row.costUsd);
    };
    expect((await readRecipe(user)).status).toBe(200);
    const worst = costUsd(MODEL, 4_000, RECIPE_MAX_TOKENS) + (hasFallbacks(MODEL) ? dearestCostUsd(4_000, RECIPE_MAX_TOKENS) : 0);
    expect(reserved).toBeCloseTo(worst, 6);
  });

  it(`${RECIPE_IMPORTS_PER_DAY} imports a day per user: the next is 429 too_many_imports with Retry-After, before any estimate`, async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < RECIPE_IMPORTS_PER_DAY; i++) await consumeRate(getStrapi(), 'recipe-import', user.documentId, RECIPE_IMPORTS_PER_DAY, 86_400_000);
    const res = await readRecipe(user);
    expect(res.status).toBe(429);
    expect(res.body.error.details.code).toBe('too_many_imports');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(inputs).toHaveLength(0);
    expect(await usageRows().count({ where: { owner: { id: await userId(user.documentId) } } })).toBe(0);
    expect((await readRecipe()).status).toBe(200);
  });

  it('anonymous and Pending: 403, never read', async () => {
    expect((await readRecipe(null)).status).toBe(403);
    expect((await readRecipe(await createUser({ role: 'Pending' }))).status).toBe(403);
    expect(inputs).toHaveLength(0);
  });

  it('X-Fake-Kind reaches the reader only while AI_FAKE is on (security on #451)', async () => {
    await readRecipe(A, {}, { 'X-Fake-Kind': 'recipe-noperserving' });
    expect(inputs[0].fakeKind).toBeUndefined();
    process.env.AI_FAKE = '1';
    try {
      await readRecipe(A, {}, { 'X-Fake-Kind': 'recipe-noperserving' });
      expect(inputs[1].fakeKind).toBe('recipe-noperserving');
    } finally {
      delete process.env.AI_FAKE;
    }
  });
});

describe('the flag', () => {
  it('recipeImportPhoto: true, alongside userRecipes', async () => {
    const body = (await request().get('/api/app-config')).body;
    expect(body).toMatchObject({ userRecipes: true, recipeImportPhoto: true });
  });
});
