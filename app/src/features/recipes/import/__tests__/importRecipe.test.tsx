/**
 * Import a recipe from a photo (recipe import design), through the real taps: the entry only when the
 * server announces `recipeImportPhoto` with `userRecipes`; take a photo, read it (mocked against the
 * PROVISIONAL answer shape: no model call), check it in New recipe with the banner and Source, and
 * save through the outbox. The photo is deleted on every path.
 */
import { Stack } from 'expo-router';
import { File } from 'expo-file-system';
import { Alert, BackHandler } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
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

/** New recipe and Import live in the header's ⋯ (browse option B). */
async function openMore() {
  await fireEvent.press(await screen.findByRole('button', { name: 'More recipe actions' }));
}
const importEntry = () => screen.findByRole('menuitem', { name: IMPORT_COPY.entry });

describe('the entry', () => {
  it.each([
    ['no flags', { userRecipes: false, recipeImportPhoto: false }],
    ['My recipes only', { userRecipes: true, recipeImportPhoto: false }],
    ['import without My recipes', { userRecipes: false, recipeImportPhoto: true }],
  ])('%s: no Import a recipe', async (_, flags) => {
    useAppConfig.setState(flags);
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(listRecipes).toHaveBeenCalled());
    // The ⋯ shows only with My recipes; when it's there it has New recipe alone
    if (flags.userRecipes) await openMore();
    else expect(screen.queryByRole('button', { name: 'More recipe actions' })).toBeNull();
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
    await openMore();
    await fireEvent.press(await importEntry());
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

describe('Back on an imported recipe asks first (the owner\'s UX fixes)', () => {
  // Android's BackHandler: the newest handler is asked first, and the first to return true wins
  type Handler = () => boolean | null | undefined;
  let handlers: Handler[] = [];
  beforeEach(() => {
    handlers = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handlers.push(h as Handler);
      return { remove: () => void (handlers = handlers.filter((x) => x !== h)) };
    });
  });
  const pressAndroidBack = async () => {
    let taken = false;
    await act(async () => {
      taken = [...handlers].reverse().some((h) => h() === true);
    });
    return taken;
  };
  const imported = async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await openMore();
    await fireEvent.press(await importEntry());
    api.mockResolvedValueOnce({ data: ANSWER });
    await fireEvent.press(await screen.findByText(IMPORT_COPY.camera));
    await screen.findByTestId('recipe-import-banner');
  };
  // The question is the app's own sheet (UX review 1.7), never the stock Android dialog
  const sheet = () => screen.queryByTestId('recipe-discard-panel');
  const press = async (name: string) => fireEvent.press(within(screen.getByTestId('recipe-discard-panel')).getByRole('button', { name }));

  it('header Back: "Discard this recipe?"; Keep editing stays with everything, Discard leaves and saves nothing', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await imported();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText(IMPORT_COPY.discardTitle)).toBeOnTheScreen();
    expect(within(screen.getByTestId('recipe-discard-panel')).getByText(IMPORT_COPY.discardBody)).toBeOnTheScreen();
    await press(IMPORT_COPY.discardNo);
    await waitFor(() => expect(sheet()).toBeNull());
    expect(screen.getByTestId('recipe-title')).toHaveProp('value', 'Weeknight chicken chili');

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await press(IMPORT_COPY.discardYes);
    await waitFor(() => expect(screen.queryByTestId('recipe-form')).toBeNull());
    expect(db.select().from(outbox).all()).toHaveLength(0);
    expect(alert).not.toHaveBeenCalled();
  });

  it('Android Back asks the same; Back again closes the question and keeps the recipe', async () => {
    await imported();
    expect(await pressAndroidBack()).toBe(true);
    expect(await screen.findByTestId('recipe-discard-panel')).toBeOnTheScreen();
    // A second Back answers "Keep editing"
    expect(await pressAndroidBack()).toBe(true);
    await waitFor(() => expect(sheet()).toBeNull());
    expect(screen.getByTestId('recipe-form')).toBeOnTheScreen();
    expect(screen.getByTestId('recipe-title')).toHaveProp('value', 'Weeknight chicken chili');

    expect(await pressAndroidBack()).toBe(true);
    await press(IMPORT_COPY.discardYes);
    await waitFor(() => expect(screen.queryByTestId('recipe-form')).toBeNull());
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });

  it('a New recipe typed by hand leaves without asking', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await openMore();
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'New recipe' }));
    await fireEvent.changeText(await screen.findByTestId('recipe-title'), 'Toast');
    // Android Back goes straight to navigation, which leaves
    await pressAndroidBack();
    await waitFor(() => expect(screen.queryByTestId('recipe-form')).toBeNull());
    // Header Back too
    await openMore();
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'New recipe' }));
    await screen.findByTestId('recipe-form');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByTestId('recipe-form')).toBeNull());
    expect(sheet()).toBeNull();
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

describe('import from a link (recipe-import.md §5)', () => {
  const LINK_ANSWER = { ...ANSWER, site: 'example.com' };
  const linkOnly = () => useAppConfig.setState({ recipeImportPhoto: false, recipeImportUrl: true });

  it('the entry and the link field only with recipeImportUrl; link alone shows no photo buttons', async () => {
    useAppConfig.setState({ recipeImportPhoto: false, recipeImportUrl: false });
    await renderRouter(routes, { initialUrl: '/' });
    await waitFor(() => expect(listRecipes).toHaveBeenCalled());
    await openMore();
    expect(screen.queryByText(IMPORT_COPY.entry)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close the menu' }));

    linkOnly();
    await openMore();
    await fireEvent.press(await importEntry());
    expect(await screen.findByLabelText(IMPORT_COPY.linkA11y)).toBeOnTheScreen();
    expect(screen.queryByText(IMPORT_COPY.camera)).toBeNull();
  });

  it('photo only: no link field', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await screen.findByText(IMPORT_COPY.camera);
    expect(screen.queryByLabelText(IMPORT_COPY.linkA11y)).toBeNull();
  });

  it('paste → import → New recipe filled in, Source is the site only → saved; the link is kept nowhere', async () => {
    useAppConfig.setState({ recipeImportUrl: true });
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), ' https://example.com/recipes/chili?ref=share ');
    api.mockResolvedValueOnce({ data: LINK_ANSWER });
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));

    await screen.findByTestId('recipe-import-banner');
    expect(screen.getByText('Imported from example.com · check everything before saving.')).toBeOnTheScreen();
    expect(screen.getByTestId('recipe-source')).toHaveProp('value', 'Imported from example.com');
    expect(api.mock.calls[0][0]).toBe('/api/recipes/import');
    expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ data: { url: 'https://example.com/recipes/chili?ref=share' } });

    await fireEvent.press(screen.getByText('Add recipe'));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    const payload = JSON.stringify(db.select().from(outbox).get()!.payload);
    expect(payload).toContain('Imported from example.com');
    expect(payload).not.toContain('/recipes/chili');
    expect(payload).not.toContain('ref=share');
  });

  it('a site too long to name: Source says "a link"', async () => {
    linkOnly();
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/chili');
    api.mockResolvedValueOnce({ data: { ...LINK_ANSWER, site: null } });
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    expect(await screen.findByTestId('recipe-source')).toHaveProp('value', 'Imported from a link');
  });

  it('not an https web address: said here, nothing sent', async () => {
    linkOnly();
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), 'http://example.com/chili');
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    expect(await screen.findByTestId('recipe-import-message')).toHaveTextContent(IMPORT_COPY.linkNotHttps);
    expect(api).not.toHaveBeenCalled();
  });

  it.each([
    ['import_failed', 422, IMPORT_COPY.linkFailed],
    ['import_unavailable', 503, IMPORT_COPY.linkBusy],
    ['invalid_url', 400, IMPORT_COPY.linkInvalid],
  ])('%s: its own message, the link stays in the field, Type it instead is offered', async (code, status, message) => {
    linkOnly();
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/chili');
    api.mockRejectedValueOnce(new apiClient.ApiError('server', { status, body: { error: { details: { code } } } }));
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    expect(await screen.findByTestId('recipe-import-message')).toHaveTextContent(message);
    expect(screen.getByLabelText(IMPORT_COPY.linkA11y)).toHaveProp('value', 'https://example.com/chili');
    expect(screen.getByText(IMPORT_COPY.typeInstead)).toBeOnTheScreen();
  });

  it('no recipe on the page', async () => {
    linkOnly();
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/');
    api.mockResolvedValueOnce({ data: { kind: 'unknown', wanted: 'recipe', site: 'example.com' } });
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    expect(await screen.findByTestId('recipe-import-message')).toHaveTextContent(IMPORT_COPY.linkNoRecipe);
  });

  it('offline: Import is off, it says why, and the typed link stays', async () => {
    linkOnly();
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    expect(await screen.findByText(IMPORT_COPY.linkOffline)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/chili');
    expect(screen.getByRole('button', { name: IMPORT_COPY.linkImport })).toBeDisabled();
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    expect(api).not.toHaveBeenCalled();
    expect(screen.getByLabelText(IMPORT_COPY.linkA11y)).toHaveProp('value', 'https://example.com/chili');
  });

  it('offline with photo and link: one note that covers both, and submitting the link adds no second one', async () => {
    useAppConfig.setState({ recipeImportPhoto: true, recipeImportUrl: true });
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    expect(await screen.findByText(IMPORT_COPY.bothOffline)).toBeOnTheScreen();
    expect(screen.queryByText(IMPORT_COPY.offline)).toBeNull();
    expect(screen.queryByText(IMPORT_COPY.linkOffline)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/chili');
    await fireEvent(screen.getByLabelText(IMPORT_COPY.linkA11y), 'submitEditing');
    await fireEvent.press(screen.getByText(IMPORT_COPY.camera));
    expect(screen.getAllByText(IMPORT_COPY.bothOffline)).toHaveLength(1);
    expect(screen.queryByTestId('recipe-import-message')).toBeNull();
    expect(api).not.toHaveBeenCalled();
    expect(screen.getByLabelText(IMPORT_COPY.linkA11y)).toHaveProp('value', 'https://example.com/chili');
  });

  it('Cancel while the page is read: a late answer fills nothing', async () => {
    linkOnly();
    let answer!: (v: unknown) => void;
    await renderRouter(routes, { initialUrl: '/recipe/import' });
    api.mockImplementation((path: string) => (path === '/api/recipes/import' ? new Promise((r) => (answer = r)) : Promise.reject(new Error('not in this test'))));
    await fireEvent.changeText(await screen.findByLabelText(IMPORT_COPY.linkA11y), 'https://example.com/chili');
    await fireEvent.press(screen.getByText(IMPORT_COPY.linkImport));
    await fireEvent.press(await screen.findByText(IMPORT_COPY.cancel));
    expect(await screen.findByLabelText(IMPORT_COPY.linkA11y)).toBeOnTheScreen();
    await act(async () => answer({ data: LINK_ANSWER }));
    expect(peekRecipePrefill()).toBeNull();
    expect(screen.queryByTestId('recipe-form')).toBeNull();
  });
});
