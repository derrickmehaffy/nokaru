import * as SecureStore from 'expo-secure-store';
import { Recipe } from '@nokaru/shared';

import { apiFetch, onForbidden, onUnauthorized, resetUnauthorized } from '../client';
import { getRecipe, listRecipes, RECIPE_FIELDS, recipePageQuery } from '../recipes';
import { setServerUrl } from '../../state/serverUrl';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const getToken = SecureStore.getItemAsync as jest.Mock;
const deleteToken = SecureStore.deleteItemAsync as jest.Mock;
const fetchMock = jest.fn();

function res(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as unknown as Response;
}

const RECIPE = {
  documentId: 'r1',
  title: 'Greek yogurt pudding',
  summary: 'High-protein snack.',
  ingredients: [{ qty: '200 g', name: 'Greek yogurt' }],
  steps: ['Stir.'],
  prepMinutes: 5,
  servings: 1,
  caloriesPerServing: 250,
  proteinPerServing: 30,
  tags: ['snack', 'quick'],
};

const sent = (i = 0) => {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
  return { url: new URL(url), headers: new Headers(init.headers) };
};

beforeEach(() => {
  fetchMock.mockReset();
  // A token exists: recipe reads must still go without it.
  getToken.mockReset().mockResolvedValue('tok123');
  deleteToken.mockReset().mockResolvedValue(undefined);
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  setServerUrl('http://localhost:1337');
  resetUnauthorized();
});

describe('recipes (public read)', () => {
  it('listRecipes sends no Authorization even when a token exists, and never reads SecureStore', async () => {
    fetchMock.mockResolvedValue(res(200, { data: [RECIPE], meta: { pagination: { start: 0, limit: 200 } } }));
    await expect(listRecipes()).resolves.toEqual([RECIPE]);
    expect(sent().headers.get('authorization')).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });

  it('getRecipe sends no Authorization either', async () => {
    fetchMock.mockResolvedValue(res(200, { data: RECIPE }));
    await expect(getRecipe('r1')).resolves.toEqual(RECIPE);
    const { url, headers } = sent();
    expect(url.pathname).toBe('/api/recipes/r1');
    expect(headers.get('authorization')).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });

  it('sends every Recipe schema field as fields[...] and never populate', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { data: [RECIPE] })).mockResolvedValueOnce(res(200, { data: RECIPE }));
    await listRecipes();
    await getRecipe('r1');
    for (const i of [0, 1]) {
      const { url } = sent(i);
      const fields = [...url.searchParams.entries()].filter(([k]) => k.startsWith('fields[')).map(([, v]) => v);
      expect(fields.sort()).toEqual([...RECIPE_FIELDS].sort());
      expect(fields.sort()).toEqual(Object.keys(Recipe.shape).sort());
      expect([...url.searchParams.keys()].some((k) => k.startsWith('populate'))).toBe(false);
    }
    // The list is one keyset-style page, no count.
    expect(sent(0).url.searchParams.get('pagination[withCount]')).toBe('false');
    expect(sent(0).url.searchParams.get('pagination[page]')).toBeNull();
  });

  it('a page: start and limit as given, no count, sorted by documentId last so offsets are stable', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { data: [RECIPE] }));
    await listRecipes({ start: 200, limit: 100 });
    const p = sent(0).url.searchParams;
    expect(p.get('pagination[start]')).toBe('200');
    expect(p.get('pagination[limit]')).toBe('100');
    expect(p.get('pagination[withCount]')).toBe('false');
    expect(p.get('sort[0]')).toBe('documentId:asc');
    expect([...p.keys()].some((k) => k.startsWith('filters'))).toBe(false);
  });

  it('with no arguments: the first page of 100', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { data: [] }));
    await listRecipes();
    expect(sent(0).url.searchParams.get('pagination[start]')).toBe('0');
    expect(sent(0).url.searchParams.get('pagination[limit]')).toBe('100');
  });

  it('a RecipeQuery becomes Strapi filters and sort (ready for server-side filters later)', () => {
    const p = new URLSearchParams(
      recipePageQuery({ start: 0, limit: 50 }, { filters: { prepMinutes: { $lte: 20 }, tags: { $containsi: 'snack' }, $or: [{ a: 1 }, { b: 2 }] }, sort: ['caloriesPerServing:asc'] }),
    );
    expect(p.get('filters[prepMinutes][$lte]')).toBe('20');
    expect(p.get('filters[tags][$containsi]')).toBe('snack');
    expect(p.get('filters[$or][0][a]')).toBe('1');
    expect(p.get('filters[$or][1][b]')).toBe('2');
    expect(p.getAll('sort[0]')).toEqual(['caloriesPerServing:asc']);
    expect(p.get('sort[1]')).toBe('documentId:asc');
    expect(p.get('pagination[limit]')).toBe('50');
  });

  it('a response that fails the shared Recipe schema is rejected', async () => {
    fetchMock.mockResolvedValue(res(200, { data: [{ ...RECIPE, caloriesPerServing: -1 }] }));
    await expect(listRecipes()).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('apiFetch auth: false', () => {
  it('drops a caller-supplied Authorization header', async () => {
    fetchMock.mockResolvedValue(res(200, {}));
    await apiFetch('/api/recipes', { auth: false, headers: { Authorization: 'Bearer x' } });
    expect(sent().headers.get('authorization')).toBeNull();
  });

  it('a 401/403 on a public request leaves the session alone', async () => {
    const unauth = jest.fn();
    const forbid = jest.fn();
    const offs = [onUnauthorized(unauth), onForbidden(forbid)];
    fetchMock.mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(403));
    await expect(apiFetch('/api/recipes', { auth: false })).rejects.toMatchObject({ kind: 'unauthorized' });
    await expect(apiFetch('/api/recipes', { auth: false })).rejects.toMatchObject({ kind: 'forbidden' });
    expect(deleteToken).not.toHaveBeenCalled();
    expect(unauth).not.toHaveBeenCalled();
    expect(forbid).not.toHaveBeenCalled();
    offs.forEach((off) => off());
  });
});
