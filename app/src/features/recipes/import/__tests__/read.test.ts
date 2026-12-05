/**
 * Recipe import's read (recipe import design, contract B): the answer trimmed to the user-recipe
 * caps, the request (`mode=recipe`, no note), the failures, and the form's starting values. The API
 * is mocked against the PROVISIONAL answer shape in read.ts: no model call.
 */
import { USER_RECIPE_LIMITS as C, UserRecipeInput } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';

import { recipeDraft } from '../../mine/form';
import { IMPORT_COPY } from '../copy';
import { linkMessage, linkToSend, prefillOf, readRecipeLink, readRecipePhoto, trimRead } from '../read';

// What trimRead takes, loosened: these cases go past the shared schema's caps on purpose
const ANSWER: Parameters<typeof trimRead>[0] = {
  kind: 'recipe' as const,
  title: '  Weeknight chicken chili ',
  servings: 4,
  prepMinutes: 40,
  ingredients: [
    { qty: '1 lb', name: 'Chicken thighs' },
    { qty: '', name: 'Salt, to taste' },
    { qty: '2 cans', name: '   ' },
  ],
  steps: ['Brown the chicken.', ' ', 'Simmer 30 minutes.'],
  tags: ['dinner', 'dinner', 'spicy', 'meal-prep'] as never,
  perServing: { kcal: 520, proteinG: 41.26 },
  truncated: { ingredients: 0, steps: 0 },
};
// As a server answers it: within the shared schema
const CLEAN = { ...ANSWER, ingredients: ANSWER.ingredients.slice(0, 2), steps: ['Brown the chicken.', 'Simmer 30 minutes.'], tags: ['dinner', 'meal-prep'] as Parameters<typeof trimRead>[0]['tags'] };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

let api: jest.SpyInstance;
let append: jest.SpyInstance;
beforeEach(() => {
  api = jest.spyOn(apiClient, 'apiFetch');
  append = jest.spyOn(FormData.prototype, 'append');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('trimRead', () => {
  it('trims text, drops blank lines and unknown or repeated tags, rounds protein', () => {
    expect(trimRead(ANSWER)).toEqual({
      title: 'Weeknight chicken chili',
      servings: 4,
      prepMinutes: 40,
      ingredients: [
        { qty: '1 lb', name: 'Chicken thighs' },
        { qty: '', name: 'Salt, to taste' },
      ],
      steps: ['Brown the chicken.', 'Simmer 30 minutes.'],
      tags: ['dinner', 'meal-prep'],
      perServing: { kcal: 520, proteinG: 41.3 },
      cut: { ingredients: 0, steps: 0 },
    });
  });

  it('cuts to the caps and counts what was cut, adding the server’s own count', () => {
    const many = Array.from({ length: 70 }, (_, i) => ({ qty: 'x'.repeat(60), name: `Item ${i} ${'y'.repeat(200)}` }));
    const steps = Array.from({ length: 45 }, (_, i) => `Step ${i} ${'z'.repeat(1200)}`);
    const r = trimRead({ ...ANSWER, ingredients: many, steps, truncated: { ingredients: 5, steps: 0 } })!;
    expect(r.ingredients).toHaveLength(C.ingredients);
    expect(r.ingredients[0].qty).toHaveLength(C.ingredientQty);
    expect(r.ingredients[0].name).toHaveLength(C.ingredientName);
    expect(r.steps).toHaveLength(C.steps);
    expect(r.steps[0]).toHaveLength(C.step);
    expect(r.cut).toEqual({ ingredients: 15, steps: 5 });
  });

  it('nothing usable (no title after trimming, or no named ingredient) is no recipe', () => {
    expect(trimRead({ ...ANSWER, title: ' ' })).toBeNull();
    expect(trimRead({ ...ANSWER, ingredients: [{ qty: '1', name: ' ' }] })).toBeNull();
  });
});

describe('readRecipePhoto', () => {
  it('sends the photo with mode=recipe and nothing else, and reads the answer', async () => {
    api.mockResolvedValueOnce({ data: CLEAN });
    const r = await readRecipePhoto(JPEG);
    expect(r).toMatchObject({ ok: true, read: { title: 'Weeknight chicken chili', perServing: { kcal: 520, proteinG: 41.3 } } });
    expect(api.mock.calls[0][0]).toBe('/api/estimate/photo');
    expect(api.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(append.mock.calls.map(([k]) => k)).toEqual(['mode', 'image']);
    expect(append.mock.calls[0][1]).toBe('recipe');
  });

  it('parsed strictly against the shared schema: an answer out of the caps is a failed read, never a half-filled form', async () => {
    const good = { ...CLEAN, perServing: { kcal: 520, proteinG: 41.3 } };
    for (const bad of [{ servings: 0 }, { prepMinutes: 'soon' }, { perServing: { kcal: 0, proteinG: 3 } }, { truncated: 'lots' }, { tags: ['spicy'] }, { ingredients: [] }, { ingredients: [{ qty: '', name: '  ' }] }]) {
      api.mockResolvedValueOnce({ data: { ...good, ...bad } });
      expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.failed });
    }
    api.mockResolvedValueOnce({ data: { ...good, servings: null, prepMinutes: null, perServing: null } });
    expect(await readRecipePhoto(JPEG)).toMatchObject({ ok: true, read: { servings: null, prepMinutes: null, perServing: null } });
  });

  it('not a recipe', async () => {
    api.mockResolvedValueOnce({ data: { kind: 'unknown', wanted: 'recipe' } });
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.notRecipe, notRecipe: true });
    api.mockResolvedValueOnce({ data: { kind: 'meal', items: [] } });
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.notRecipe, notRecipe: true });
  });

  it('a malformed answer is a failed read', async () => {
    api.mockResolvedValueOnce({ nope: true });
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.failed });
    api.mockResolvedValueOnce({ data: { kind: 'recipe', title: 'X' } });
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.failed });
  });

  it('offline, limits and other errors in the import’s words', async () => {
    api.mockRejectedValueOnce(new ApiError('offline'));
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.offline, offline: true });
    api.mockRejectedValueOnce(new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }));
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: "Today's estimates are used up · type the recipe instead" });
    api.mockRejectedValueOnce(new ApiError('server', { status: 429, body: { error: { details: { code: 'too_many_imports' } } } }));
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.tooManyImports });
    api.mockRejectedValueOnce(new Error('boom'));
    expect(await readRecipePhoto(JPEG)).toEqual({ ok: false, message: IMPORT_COPY.failed });
  });
});

describe('prefillOf', () => {
  it('fills the form; what the photo didn’t give stays blank; printed numbers are kept', () => {
    const p = prefillOf(trimRead({ ...ANSWER, servings: null, prepMinutes: null, steps: [] })!);
    expect(p.fields).toMatchObject({ title: 'Weeknight chicken chili', servings: '', prepMinutes: '', steps: [''], calories: '520', protein: '41.3', source: 'Imported from a photo', tags: ['dinner', 'meal-prep'] });
    expect(p.banner).toBe('Imported from a photo · check everything before saving.');
    // Blank servings: the form asks instead of saving a guess
    expect(recipeDraft(p.fields)).toMatchObject({ errors: { servings: expect.any(String) } });
  });

  it('as filled, it saves as a draft the outbox accepts; without printed numbers they’re left to the estimate', () => {
    const p = prefillOf(trimRead({ ...ANSWER, perServing: null })!);
    const r = recipeDraft(p.fields);
    if (!('draft' in r)) throw new Error('expected a draft');
    expect(r.draft).toMatchObject({ caloriesPerServing: null, proteinPerServing: null, source: 'Imported from a photo' });
    expect(UserRecipeInput.omit({ clientId: true }).strict().safeParse(r.draft).success).toBe(true);
  });

  it('says what was cut', () => {
    const many = Array.from({ length: 61 }, (_, i) => ({ qty: '', name: `Item ${i}` }));
    expect(prefillOf(trimRead({ ...ANSWER, ingredients: many, truncated: { ingredients: 0, steps: 2 } })!).banner).toBe(
      "Imported from a photo · check everything before saving. 1 more ingredient and 2 more steps didn't fit and weren't imported."
    );
  });
});

describe('import from a link (recipe-import.md §5)', () => {
  const LINK_ANSWER = { ...CLEAN, site: 'example.com' };

  it('linkToSend: https web addresses only, trimmed; anything else is said here, never sent', () => {
    expect(linkToSend('  https://example.com/chili  ')).toEqual({ ok: true, url: 'https://example.com/chili' });
    expect(linkToSend('HTTPS://Example.com/a?b=c')).toEqual({ ok: true, url: 'HTTPS://Example.com/a?b=c' });
    for (const bad of ['', '   ', 'http://example.com/chili', 'example.com/chili', 'ftp://example.com', 'https://', 'https://exa mple.com', 'javascript:alert(1)', `https://example.com/${'a'.repeat(2_100)}`]) {
      expect([bad.slice(0, 30), linkToSend(bad)]).toEqual([bad.slice(0, 30), { ok: false, message: IMPORT_COPY.linkNotHttps }]);
    }
  });

  it('sends the link once, in a JSON body to /api/recipes/import, and reads the answer with its site', async () => {
    api.mockResolvedValueOnce({ data: LINK_ANSWER });
    const r = await readRecipeLink('https://example.com/chili');
    expect(r).toMatchObject({ ok: true, site: 'example.com', read: { title: 'Weeknight chicken chili' } });
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][0]).toBe('/api/recipes/import');
    expect(api.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ data: { url: 'https://example.com/chili' } });
  });

  it('no recipe on the page, and a malformed answer', async () => {
    api.mockResolvedValueOnce({ data: { kind: 'unknown', wanted: 'recipe', site: 'example.com' } });
    expect(await readRecipeLink('https://example.com/')).toEqual({ ok: false, message: IMPORT_COPY.linkNoRecipe, noRecipe: true });
    api.mockResolvedValueOnce({ data: { ...LINK_ANSWER, site: 'Example.com:443' } });
    expect(await readRecipeLink('https://example.com/')).toEqual({ ok: false, message: IMPORT_COPY.linkFailed });
    api.mockResolvedValueOnce({ data: { ...LINK_ANSWER, servings: 0 } });
    expect(await readRecipeLink('https://example.com/')).toEqual({ ok: false, message: IMPORT_COPY.linkFailed });
  });

  const err = (status: number, code: string, retryAfterS?: number) => new ApiError('server', { status, body: { error: { details: { code } } }, ...(retryAfterS != null ? { retryAfterS } : {}) });
  it('a clear message for each refusal (§5.1), never naming the link', async () => {
    const cases: [unknown, string][] = [
      [new ApiError('offline'), IMPORT_COPY.linkOffline],
      [err(422, 'import_failed'), IMPORT_COPY.linkFailed],
      [err(400, 'invalid_url'), IMPORT_COPY.linkInvalid],
      [err(503, 'import_unavailable', 60), IMPORT_COPY.linkBusy],
      [err(429, 'too_many_imports', 40), IMPORT_COPY.linkTooFast],
      [err(429, 'too_many_imports', 50_000), IMPORT_COPY.tooManyImports],
      [err(429, 'too_many_imports'), IMPORT_COPY.tooManyImports],
      [err(429, 'daily_limit'), "Today's estimates are used up · type the recipe instead"],
      [err(502, 'estimate_failed'), IMPORT_COPY.linkFailed],
      [new Error('boom'), IMPORT_COPY.linkFailed],
    ];
    const warn = console.warn as jest.Mock;
    for (const [e, message] of cases) {
      expect(linkMessage(e)).toBe(message);
      api.mockRejectedValueOnce(e);
      expect(await readRecipeLink('https://secret.example/private-page')).toMatchObject({ ok: false, message });
    }
    for (const call of warn.mock.calls) expect(JSON.stringify(call)).not.toContain('secret.example');
  });

  it('prefill: Source and the banner name the site, or "a link" when there is none; never the link', () => {
    const r = trimRead(CLEAN)!;
    const withSite = prefillOf(r, 'example.com');
    expect(withSite.fields.source).toBe('Imported from example.com');
    expect(withSite.banner).toBe('Imported from example.com · check everything before saving.');
    expect(prefillOf(r, IMPORT_COPY.fromLink).fields.source).toBe('Imported from a link');
    // The longest site (100) still fits Source's 120
    expect(prefillOf(r, 'a'.repeat(100)).fields.source.length).toBeLessThanOrEqual(C.source);
  });
});
