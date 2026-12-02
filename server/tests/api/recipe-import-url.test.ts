/**
 * Recipe import from a link (docs/contracts/recipe-import.md §5): POST /api/recipes/import. The page
 * fetch is swapped for a fake (the guards themselves are tests/lib/safe-fetch.test.ts); no network.
 */
import { IMPORT_LIMITS, type PageFetcher } from '../../src/api/recipe-import/controllers/recipe-import';
import { ImportFailed } from '../../src/lib/safe-fetch';
import { consumeRate } from '../../src/lib/shared-attempts';
import { fakeRecipePhotoEstimator, type RecipePhotoEstimator, type RecipePhotoResult } from '../../src/services/estimator/recipe-photo';
import { RecipeImportResult } from '../../src/shared/schemas';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const PATH = '/api/recipes/import';
const USAGE = 'api::ai-usage.ai-usage';
const ATTEMPT = 'api::attempt.attempt';
type User = { token: string; documentId: string };
let A: User;

const LD_PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Weeknight chili',
  recipeIngredient: ['500 g beef', '1 can beans'],
  recipeInstructions: ['Brown the beef.', 'Simmer.'],
  recipeYield: '4',
  totalTime: 'PT40M',
  nutrition: { calories: '520 kcal', proteinContent: '38 g' },
})}</script></head><body><p>A chili.</p></body></html>`;
const TEXT_PAGE = '<html><body><h1>Grandma’s soup</h1><p>2 carrots, 1 onion. Boil.</p></body></html>';

let page: () => Promise<string> = async () => LD_PAGE;
const fetched: string[] = [];
const fetcher: PageFetcher = async (url) => {
  fetched.push(url.href);
  return page();
};
const texts: string[] = [];
let fakeKinds: Array<string | undefined> = [];
const fake = fakeRecipePhotoEstimator();
const reader: RecipePhotoEstimator = {
  model: 'claude-sonnet-5-5',
  estimate: (input) => fake.estimate(input),
  async readText(input): Promise<RecipePhotoResult> {
    texts.push(input.text);
    fakeKinds.push(input.fakeKind);
    return { ...(await fake.readText(input)), usage: { inputTokens: 2000, outputTokens: 600 } } as RecipePhotoResult;
  },
};

const controller = () => getStrapi().controller('api::recipe-import.recipe-import') as unknown as { useFetcher(f: PageFetcher | null): void };
const post = (url: unknown, user: User | null = A, headers: Record<string, string> = {}) => {
  let req = request().post(PATH);
  if (user) req = req.set(as(user.token));
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send({ data: { url } });
};
const userId = async (documentId: string) => ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  controller().useFetcher(fetcher);
  (getStrapi().service('api::estimator.estimator') as unknown as { useRecipe(r: RecipePhotoEstimator): void }).useRecipe(reader);
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(async () => {
  page = async () => LD_PAGE;
  fetched.length = 0;
  texts.length = 0;
  fakeKinds = [];
  await getStrapi().db.query(ATTEMPT).deleteMany({ where: { scope: { $in: ['recipe-import', 'recipe-import-minute', 'recipe-import-server'] } } });
});

describe('the import (§5.1, §5.6)', () => {
  it('JSON-LD: the recipe and site, as the shared schema says; no estimate charged; private', async () => {
    const owner = await userId(A.documentId);
    const rows = await getStrapi().db.query(USAGE).count({ where: { owner: { id: owner } } });
    const res = await post('https://WWW.Example.com/recipes/chili?ref=x');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(RecipeImportResult.parse(res.body.data)).toMatchObject({ kind: 'recipe', title: 'Weeknight chili', servings: 4, prepMinutes: 40, perServing: { kcal: 520, proteinG: 38 }, site: 'www.example.com' });
    expect(fetched).toEqual(['https://www.example.com/recipes/chili?ref=x']);
    expect(texts).toHaveLength(0);
    expect(await getStrapi().db.query(USAGE).count({ where: { owner: { id: owner } } })).toBe(rows);
  });

  it('no recipe data: the visible text goes to the model as one estimate, reserved', async () => {
    page = async () => TEXT_PAGE;
    const owner = await userId(A.documentId);
    const rows = await getStrapi().db.query(USAGE).count({ where: { owner: { id: owner } } });
    const res = await post('https://soups.example.org/g');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ kind: 'recipe', site: 'soups.example.org' });
    expect(texts).toEqual(['Grandma’s soup\n2 carrots, 1 onion. Boil.']);
    expect(await getStrapi().db.query(USAGE).count({ where: { owner: { id: owner } } })).toBe(rows + 1);
  });

  it('a page with no text at all: unknown with wanted recipe', async () => {
    page = async () => '<html><body><script>x()</script></body></html>';
    expect((await post('https://example.com/empty')).body.data).toEqual({ kind: 'unknown', wanted: 'recipe', site: 'example.com' });
  });
});

describe('errors (§5.1)', () => {
  it.each([['a number', 42], ['too long', `https://example.com/${'a'.repeat(2_049)}`], ['not a URL', 'example.com/recipe'], ['empty', '']])('%s: 400 invalid_url, nothing fetched', async (_n, url) => {
    const res = await post(url);
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('invalid_url');
    expect(fetched).toHaveLength(0);
  });

  it('every failure to fetch, and every refused address, answers the same 422 import_failed', async () => {
    const bodies: unknown[] = [];
    for (const [url, why] of [
      ['https://example.com/a', 'dns'],
      ['https://example.com/b', 'blocked address'],
      ['https://example.com/c', 'too big'],
      ['https://example.com/d', 'type'],
    ] as const) {
      page = async () => {
        throw new ImportFailed(why);
      };
      // A user each: one user's 5 a minute isn't what's tested here
      const res = await post(url, await createUser({ role: 'Member' }));
      expect(res.status).toBe(422);
      bodies.push(res.body.error);
    }
    for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://localhost/', 'https://api.nokaru.app/', 'https://example.com:8443/']) {
      const res = await post(url, await createUser({ role: 'Member' }));
      expect(res.status).toBe(422);
      bodies.push(res.body.error);
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect((bodies[0] as { details: { code: string } }).details.code).toBe('import_failed');
  });

  it('anonymous and Pending: 403, nothing fetched', async () => {
    expect((await post('https://example.com/r', null)).status).toBe(403);
    expect((await post('https://example.com/r', await createUser({ role: 'Pending' }))).status).toBe(403);
    expect(fetched).toHaveLength(0);
  });
});

describe('limits (§5.5)', () => {
  it(`${IMPORT_LIMITS.perUserMinute} a minute per user; refused addresses count too; another user is unaffected`, async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < IMPORT_LIMITS.perUserMinute; i++) await post('https://localhost/', user);
    const over = await post('https://example.com/r', user);
    expect(over.status).toBe(429);
    expect(over.body.error.details.code).toBe('too_many_imports');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect((await post('https://example.com/r')).status).toBe(200);
  });

  it('20 a day per user, shared with photo imports', async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < 20; i++) await consumeRate(getStrapi(), 'recipe-import', user.documentId, 20, 86_400_000);
    const res = await post('https://example.com/r', user);
    expect(res.status).toBe(429);
    expect(res.body.error.details.code).toBe('too_many_imports');
    expect(fetched).toHaveLength(0);
  });

  it(`the server-wide budget (${IMPORT_LIMITS.serverMinute} a minute): 503 import_unavailable, nothing fetched`, async () => {
    for (let i = 0; i < IMPORT_LIMITS.serverMinute; i++) await consumeRate(getStrapi(), 'recipe-import-server', 'server', IMPORT_LIMITS.serverMinute, 60_000);
    const res = await post('https://example.com/r');
    expect(res.status).toBe(503);
    expect(res.body.error.details.code).toBe('import_unavailable');
    expect(fetched).toHaveLength(0);
  });

  it(`at most ${IMPORT_LIMITS.inFlight} in flight on an instance`, async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    page = async () => {
      await held;
      return LD_PAGE;
    };
    const users = await Promise.all(Array.from({ length: IMPORT_LIMITS.inFlight + 1 }, () => createUser({ role: 'Member' })));
    const first = users.slice(0, IMPORT_LIMITS.inFlight).map((u) => post('https://example.com/r', u).then((r) => r));
    while (fetched.length < IMPORT_LIMITS.inFlight) await new Promise((r) => setTimeout(r, 20));
    const extra = await post('https://example.com/r', users[IMPORT_LIMITS.inFlight]);
    expect(extra.status).toBe(503);
    release();
    for (const r of await Promise.all(first)) expect(r.status).toBe(200);
  });

  it('sent all at once, no more than the cap get past the budget check (security review; race shows on Postgres)', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    page = async () => {
      await held;
      return LD_PAGE;
    };
    const n = IMPORT_LIMITS.inFlight + 3;
    const users = await Promise.all(Array.from({ length: n }, () => createUser({ role: 'Member' })));
    const all = users.map((u) => post('https://example.com/r', u).then((r) => r));
    const answered: number[] = [];
    all.forEach((p) => void p.then((r) => answered.push(r.status)));
    try {
      while (answered.length < n - IMPORT_LIMITS.inFlight && fetched.length <= IMPORT_LIMITS.inFlight) await new Promise((r) => setTimeout(r, 20));
      expect(fetched.length).toBeLessThanOrEqual(IMPORT_LIMITS.inFlight);
    } finally {
      release();
    }
    const statuses = (await Promise.all(all)).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(IMPORT_LIMITS.inFlight);
    expect(statuses.filter((s) => s === 503)).toHaveLength(n - IMPORT_LIMITS.inFlight);
    expect(fetched).toHaveLength(IMPORT_LIMITS.inFlight);
  });
});

describe('privacy (§5.7)', () => {
  it('nothing logged names the address, its host or the page', async () => {
    const lines: string[] = [];
    const log = getStrapi().log as unknown as Record<string, (...a: unknown[]) => void>;
    const saved = { ...log };
    for (const level of ['error', 'warn', 'info', 'http', 'debug']) log[level] = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
    try {
      await post('https://secret-site.example.net/private/recipe');
      page = async () => {
        throw new ImportFailed('dns');
      };
      await post('https://secret-site.example.net/other');
    } finally {
      Object.assign(log, saved);
    }
    expect(lines.join('\n')).not.toMatch(/secret-site|private\/recipe|Weeknight/);
  });

  it('X-Fake-Kind reaches the reader only while AI_FAKE is on', async () => {
    page = async () => TEXT_PAGE;
    await post('https://example.com/t', A, { 'X-Fake-Kind': 'unknown' });
    expect(fakeKinds).toEqual([undefined]);
    process.env.AI_FAKE = '1';
    try {
      await post('https://example.com/t2', A, { 'X-Fake-Kind': 'unknown' });
      expect(fakeKinds[1]).toBe('unknown');
    } finally {
      delete process.env.AI_FAKE;
    }
  });
});

describe('the flag (§4)', () => {
  it('recipeImportUrl: true', async () => {
    expect((await request().get('/api/app-config')).body.recipeImportUrl).toBe(true);
  });
});
