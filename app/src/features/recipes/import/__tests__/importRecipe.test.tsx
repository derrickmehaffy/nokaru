/**
 * Import a recipe from a photo (recipe import design), through the real taps: the entry only when the
 * server announces `recipeImportPhoto` with `userRecipes`; take a photo, read it (mocked against the
 * PROVISIONAL answer shape: no model call), check it in New recipe with the banner and Source, and
 * save through the outbox. The photo is deleted on every path.
 */
import { Stack } from 'expo-router';
import { File } from 'expo-file-system';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import * as apiClient from '@/api/client';
import { listRecipes } from '@/api/recipes';
import ImportRecipeRoute from '@/app/recipe/import';
import NewRecipeRoute from '@/app/recipe/new';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { resetRecipes } from '@/features/recipes/store';
import { useNetwork } from '@/state/network';
import { clearProfile, setProfile } from '@/state/profile';
import { clearProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { IMPORT_COPY } from '../copy';
import { peekRecipePrefill } from '../prefill';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/r.jpg', width: 3000, height: 4000 }] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/l.jpg', width: 1000, height: 1000 }] })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/m.jpg', width: 1176, height: 1568, base64: '/9j/2Q==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
const deleted: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation((uri: string) => ({ exists: true, delete: () => deleted.push(uri) })),
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/recipes', () => ({ listRecipes: jest.fn(), getRecipe: jest.fn() }));

const PROFILE = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  calorieTarget: 2000,
  proteinTargetG: 150,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: [],
} as unknown as Profile;

const ANSWER = {
  kind: 'recipe',
  title: 'Weeknight chicken chili',
  servings: 4,
  prepMinutes: 40,
  ingredients: [
    { qty: '1 lb', name: 'Chicken thighs' },
    { qty: '1 can', name: 'Black beans' },
  ],
  steps: ['Brown the chicken.', 'Simmer 30 minutes.'],
  tags: ['dinner'],
  perServing: { kcal: 520, proteinG: 41 },
  truncated: { ingredients: 0, steps: 0 },
};

let db: Db;
let api: jest.SpyInstance;
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: RecipesScreen, 'recipe/import': ImportRecipeRoute, 'recipe/new': NewRecipeRoute, 'recipe/[documentId]': RecipeRoute };

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T08:10:00-08:00'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  setProfile(PROFILE);
  resetAppConfig();
  useAppConfig.setState({ userRecipes: true, recipeImportPhoto: true });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  (listRecipes as jest.Mock).mockResolvedValue([]);
  deleted.length = 0;
  (File as unknown as jest.Mock).mockClear();
  api = jest.spyOn(apiClient, 'apiFetch');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  resetAppConfig();
  clearProfilePatch();
  clearProfile();
  jest.restoreAllMocks();
});

describe('the entry', () => {
  it.each([
    ['no flags', { userRecipes: false, recipeImportPhoto: false }],
    ['My recipes only', { userRecipes: true, recipeImportPhoto: false }],
    ['import without My recipes', { userRecipes: false, recipeImportPhoto: true }],
  ])('%s: no Import a recipe', async (_, flags) => {
    useAppConfig.setState(flags);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(listRecipes).toHaveBeenCalled());
    expect(screen.queryByText(IMPORT_COPY.entry)).toBeNull();
  });

  it('the import screen reached anyway, with the flag off, says so and offers nothing', async () => {
    useAppConfig.setState({ recipeImportPhoto: false });
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    expect(await screen.findByText(IMPORT_COPY.unavailable)).toBeOnTheScreen();
    expect(screen.queryByText(IMPORT_COPY.camera)).toBeNull();
  });
});

describe('importing', () => {
  it('photo → read → New recipe filled in, with the banner and Source → saved with the printed numbers', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByText(IMPORT_COPY.entry));
    api.mockResolvedValueOnce({ data: ANSWER });
    await fireEvent.press(await screen.findByText(IMPORT_COPY.camera));

    await screen.findByTestId('recipe-import-banner');
    expect(screen.getByText('Imported from a photo · check everything before saving.')).toBeOnTheScreen();
    expect(screen.getByTestId('recipe-title')).toHaveProp('value', 'Weeknight chicken chili');
    expect(screen.getByTestId('recipe-servings-made')).toHaveProp('value', '4');
    expect(screen.getByTestId('recipe-ing-1')).toHaveProp('value', 'Black beans');
    expect(screen.getByTestId('recipe-kcal')).toHaveProp('value', '520');
    expect(screen.getByTestId('recipe-source')).toHaveProp('value', 'Imported from a photo');
    // Taken once: the hand-off is empty as soon as the form has it
    expect(peekRecipePrefill()).toBeNull();
    // The photo files are gone: the camera's and the resize's
    expect(deleted.sort()).toEqual(['file:///cache/ImagePicker/r.jpg', 'file:///cache/m.jpg']);

    await fireEvent.changeText(screen.getByTestId('recipe-source'), 'Grandma’s card');
    await fireEvent.press(screen.getByText('Add recipe'));
    expect(await screen.findByTestId('recipe-source-line')).toHaveTextContent('Grandma’s card');
    const [op] = db.select().from(outbox).all();
    expect(op).toMatchObject({ entity: 'user_recipes', op: 'create' });
    expect(op.payload).toMatchObject({ title: 'Weeknight chicken chili', servings: 4, caloriesPerServing: 520, proteinPerServing: 41, source: 'Grandma’s card', tags: ['dinner'] });
  });

  it('without printed numbers they stay blank, so the server estimates them on save', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    api.mockResolvedValueOnce({ data: { ...ANSWER, perServing: null } });
    await fireEvent.press(await screen.findByText(IMPORT_COPY.library));
    expect(await screen.findByTestId('recipe-kcal')).toHaveProp('value', '');
    await fireEvent.press(screen.getByText('Add recipe'));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    expect(db.select().from(outbox).get()!.payload).toMatchObject({ caloriesPerServing: null, proteinPerServing: null, source: 'Imported from a photo' });
  });

  it('not a recipe: says so, keeps nothing, and Type it instead opens an empty New recipe', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    api.mockResolvedValueOnce({ data: { kind: 'unknown', wanted: 'recipe' } });
    await fireEvent.press(await screen.findByText(IMPORT_COPY.camera));
    expect(await screen.findByTestId('recipe-import-message')).toHaveTextContent(IMPORT_COPY.notRecipe);
    expect(deleted).toHaveLength(2);
    await fireEvent.press(screen.getByText(IMPORT_COPY.typeInstead));
    expect(await screen.findByTestId('recipe-title')).toHaveProp('value', '');
    expect(screen.queryByTestId('recipe-import-banner')).toBeNull();
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });

  it('Cancel while reading: back to the start, and a late answer fills nothing', async () => {
    let answer!: (v: unknown) => void;
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    api.mockImplementation((path: string) => (path === '/api/estimate/photo' ? new Promise((r) => (answer = r)) : Promise.reject(new Error('not in this test'))));
    await fireEvent.press(await screen.findByText(IMPORT_COPY.camera));
    await fireEvent.press(await screen.findByText(IMPORT_COPY.cancel));
    expect(await screen.findByText(IMPORT_COPY.camera)).toBeOnTheScreen();
    await act(async () => answer({ data: ANSWER }));
    expect(peekRecipePrefill()).toBeNull();
    expect(screen.queryByTestId('recipe-form')).toBeNull();
  });

  it('offline: says it needs a connection, and never opens the camera or calls the server', async () => {
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    expect(await screen.findByText(IMPORT_COPY.offline)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(IMPORT_COPY.camera));
    expect(api).not.toHaveBeenCalled();
    expect(File).not.toHaveBeenCalled();
  });
});

describe('New recipe without an import', () => {
  it('no banner; Source shown blank when the server has import, and hidden when it doesn’t', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/new' });
    expect(await screen.findByTestId('recipe-source')).toHaveProp('value', '');
    expect(screen.queryByTestId('recipe-import-banner')).toBeNull();
  });

  it('hidden without the flag', async () => {
    useAppConfig.setState({ recipeImportPhoto: false });
    await renderRouter(routes, { initialUrl: '/recipe/new' });
    await screen.findByTestId('recipe-title');
    expect(screen.queryByTestId('recipe-source')).toBeNull();
  });
});
