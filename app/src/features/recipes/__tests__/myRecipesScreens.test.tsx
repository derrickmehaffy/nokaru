/**
 * My recipes on screen (docs/contracts/user-recipes.md), through the real taps: only when the server
 * announces `userRecipes`; your recipes beside the library; the form; and on the detail screen,
 * logging, favoriting, editing and deleting, with the §4 rules for a recipe without numbers.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderHook, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import EditRecipeRoute from '@/app/recipe/edit/[clientId]';
import NewRecipeRoute from '@/app/recipe/new';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { mealEntries, outbox } from '@/data/schema';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { useFavoriteRecipes } from '@/features/recipes/prefs';
import { resetRecipes } from '@/features/recipes/store';
import { useNetwork } from '@/state/network';
import { clearProfile, setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { userRecipes } from '../mine/schema';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/recipes', () => ({ listRecipes: jest.fn(), getRecipe: jest.fn() }));
const list = listRecipes as jest.MockedFunction<typeof listRecipes>;

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-28',
  calorieTarget: 2000,
  proteinTargetG: 150,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: [],
};
const OATS: Recipe = {
  documentId: 'rec-oats',
  title: 'Protein oats',
  summary: '',
  ingredients: [{ qty: '1/2 cup', name: 'Rolled oats' }],
  steps: ['Cook.'],
  prepMinutes: 5,
  servings: 1,
  caloriesPerServing: 400,
  proteinPerServing: 35,
  tags: ['breakfast'],
};
const row = (clientId: string, extra: Partial<typeof userRecipes.$inferInsert> = {}) => ({
  clientId,
  documentId: null,
  updatedAt: '2026-11-28T15:00:00.000Z',
  title: 'Chicken chili',
  summary: null,
  ingredients: [{ qty: '1 lb', name: 'Chicken thighs' }],
  steps: ['Simmer.'],
  servings: 4,
  prepMinutes: 40,
  tags: ['dinner' as const],
  caloriesPerServing: null,
  proteinPerServing: null,
  estimate: null,
  ...extra,
});

let db: Db;
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  index: RecipesScreen,
  'recipe/[documentId]': RecipeRoute,
  'recipe/new': NewRecipeRoute,
  'recipe/edit/[clientId]': EditRecipeRoute,
};

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T08:10:00-08:00'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  clearProfile();
  setProfile(PROFILE);
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAppConfig.setState({ userRecipes: true });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([OATS]);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  useAppConfig.setState({ userRecipes: false });
  clearProfilePatch();
  clearProfile();
});

describe('the Recipes tab', () => {
  it('a server without My recipes: the library alone, no New recipe', async () => {
    useAppConfig.setState({ userRecipes: false });
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 })).run();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    expect(screen.queryByText('Chicken chili')).toBeNull();
    expect(screen.queryByText('New recipe')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More recipe actions' })).toBeNull();
  });

  it('your recipes beside the library; one without numbers is out of Fits today', async () => {
    db.insert(userRecipes)
      .values([row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 }), row('c2', { title: 'Lentil soup' })])
      .run();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Chicken chili');
    expect(screen.getAllByText('Your recipe')).toHaveLength(2);
    expect(screen.getByText('40 min · 520 kcal · 41 g protein')).toBeOnTheScreen();
    expect(screen.getByText('40 min · Calories when online')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Fits today' }));
    await waitFor(() => expect(screen.queryByText('Lentil soup')).toBeNull());
    expect(screen.getByText('Chicken chili')).toBeOnTheScreen();
  });

  it('New recipe: fill it in and save; it opens, waiting to sync before it can be logged', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    // In the header's ⋯ (browse option B)
    await fireEvent.press(await screen.findByRole('button', { name: 'More recipe actions' }));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'New recipe' }));
    await fireEvent.changeText(await screen.findByTestId('recipe-title'), 'Turkey bowl');
    await fireEvent.changeText(screen.getByTestId('recipe-qty-0'), '1 lb');
    await fireEvent.changeText(screen.getByTestId('recipe-ing-0'), 'Ground turkey');
    await fireEvent.changeText(screen.getByTestId('recipe-servings-made'), '3');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Lunch' }));
    await fireEvent.press(screen.getByText('Add recipe'));
    expect(await screen.findByTestId('recipe-cant-log')).toHaveTextContent('Saving your recipe… You can log it once it has synced.');
    expect(screen.getByText('Calories come when your phone is online.')).toBeOnTheScreen();
    const [op] = db.select().from(outbox).all();
    expect(op).toMatchObject({ entity: 'user_recipes', op: 'create' });
    expect(op.payload).toMatchObject({ title: 'Turkey bowl', servings: 3, tags: ['lunch'], ingredients: [{ qty: '1 lb', name: 'Ground turkey' }], caloriesPerServing: null });
  });

  it('the form has no Quick chip; quick is saved from the prep minutes', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/new' });
    await fireEvent.changeText(await screen.findByTestId('recipe-title'), 'Egg wrap');
    await fireEvent.changeText(screen.getByTestId('recipe-ing-0'), 'Eggs');
    await fireEvent.changeText(screen.getByTestId('recipe-servings-made'), '1');
    await fireEvent.changeText(screen.getByTestId('recipe-prep'), '20');
    expect(screen.queryByRole('checkbox', { name: 'Quick' })).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Breakfast' }));
    await fireEvent.press(screen.getByText('Add recipe'));
    await waitFor(() => expect(db.select().from(outbox).all()).toHaveLength(1));
    expect(db.select().from(outbox).get()!.payload).toMatchObject({ prepMinutes: 20, tags: ['breakfast', 'quick'] });
  });

  it('the form says what’s missing instead of saving', async () => {
    await renderRouter(routes, { initialUrl: '/recipe/new' });
    await fireEvent.press(await screen.findByText('Add recipe'));
    expect(await screen.findByText('Give it a name.')).toBeOnTheScreen();
    expect(screen.getByText('Add at least one ingredient (up to 60).')).toBeOnTheScreen();
    expect(db.select().from(outbox).all()).toHaveLength(0);
  });
});

describe('favorites and hidden (QA 1)', () => {
  it('a favorite of yours with numbers is a Today chip; one without numbers is not', async () => {
    db.insert(userRecipes)
      .values([row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 }), row('c2', { documentId: 'ur2', title: 'Lentil soup' })])
      .run();
    setProfile({ ...PROFILE, favoriteRecipes: ['ur2', 'ur1', 'rec-oats'] });
    const { result } = await renderHook(() => useFavoriteRecipes(), {
      wrapper: ({ children }) => <DbProvider db={db}>{children}</DbProvider>,
    });
    await waitFor(() => expect(result.current.map((r) => r.documentId)).toEqual(['ur1', 'rec-oats']));
  });

  it('a recipe of yours in the hidden list (another device, an old app) is left out of the list', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 })).run();
    setProfile({ ...PROFILE, hiddenRecipes: ['ur1'] });
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Protein oats');
    expect(screen.queryByText('Chicken chili')).toBeNull();
  });
});

describe('a recipe of yours', () => {
  it('synced with numbers: I made this logs it with its id, and it can be a favorite', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 })).run();
    await renderRouter(routes, { initialUrl: '/recipe/ur1' });
    expect(await screen.findByText('Your recipe')).toBeOnTheScreen();
    expect(screen.queryByText('Not for me. Hide this recipe')).toBeNull();
    await fireEvent.press(screen.getByRole('switch', { name: 'Favorite' }));
    expect(useProfile.getState().profile?.favoriteRecipes).toEqual(['ur1']);
    await fireEvent.press(screen.getByRole('button', { name: 'Log this, choose the meal' }));
    await fireEvent.press(screen.getByText('I made this'));
    await waitFor(() => expect(db.select().from(mealEntries).all()).toHaveLength(1));
    expect(db.select().from(mealEntries).all()[0]).toMatchObject({ recipe: 'ur1', source: 'recipe', calories: 520, proteinG: 41 });
  });

  it('not synced yet: the star is off and pressing it stores nothing (QA 2: the canStar mutant)', async () => {
    db.insert(userRecipes).values(row('c1', { caloriesPerServing: 520, proteinPerServing: 41 })).run();
    await renderRouter(routes, { initialUrl: '/recipe/local:c1' });
    const star = await screen.findByRole('switch', { name: 'Favorite' });
    expect(star.props.accessibilityState).toMatchObject({ disabled: true, checked: false });
    await fireEvent.press(star);
    expect(useProfile.getState().profile?.favoriteRecipes ?? []).toEqual([]);
    expect(screen.queryByText('I made this')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log this, choose the meal' })).toBeNull();
  });

  it('no steps: no empty Steps card (QA 2)', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', steps: [], caloriesPerServing: 520, proteinPerServing: 41 })).run();
    await renderRouter(routes, { initialUrl: '/recipe/ur1' });
    expect(await screen.findByText('Your recipe')).toBeOnTheScreen();
    expect(screen.queryByText('Steps')).toBeNull();
  });

  it('synced, but the estimate failed: add calories or estimate again; no I made this', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', estimate: { status: 'failed', at: '2026-11-28T15:00:00.000Z' } })).run();
    await renderRouter(routes, { initialUrl: '/recipe/ur1' });
    expect(await screen.findByText("Couldn't estimate the calories. Add them yourself, or try again.")).toBeOnTheScreen();
    expect(screen.getByText('Add calories')).toBeOnTheScreen();
    expect(screen.queryByText('I made this')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log this, choose the meal' })).toBeNull();
    expect(screen.getByTestId('recipe-cant-log')).toHaveTextContent('Add calories to log this recipe.');
    await fireEvent.press(screen.getByText('Estimate again'));
    await waitFor(() => expect(db.select().from(outbox).all().map((o) => o.payload)).toEqual([{ reestimate: true }]));
    expect(await screen.findByText('Estimating again…')).toBeOnTheScreen();
    expect(screen.queryByText('Estimate again')).toBeNull();
    // The server refused it for now (429 daily_limit): the op stays and retries; the screen says so (QA 1)
    db.update(outbox).set({ attempts: 1, lastError: '{"kind":"server","status":429}' }).run();
    expect(await screen.findByText("Couldn't estimate right now (today's limit may be used up). It tries again later.")).toBeOnTheScreen();
  });

  it('edit: the form opens filled in and saves the change', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 })).run();
    await renderRouter(routes, { initialUrl: '/recipe/edit/c1' });
    expect(await screen.findByDisplayValue('Chicken chili')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('520')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('recipe-title'), 'White chicken chili');
    await fireEvent.press(screen.getByText('Save recipe'));
    await waitFor(() => expect(db.select().from(userRecipes).all()[0].title).toBe('White chicken chili'));
  });

  it('delete asks first, keeps logged meals, and leaves the favorites', async () => {
    db.insert(userRecipes).values(row('c1', { documentId: 'ur1', caloriesPerServing: 520, proteinPerServing: 41 })).run();
    setProfile({ ...PROFILE, favoriteRecipes: ['ur1'] });
    await renderRouter(routes, { initialUrl: '/recipe/ur1' });
    await fireEvent.press(await screen.findByText('Delete recipe'));
    expect(screen.getByText('Delete this recipe? Meals you logged from it stay.')).toBeOnTheScreen();
    await fireEvent.press(screen.getAllByText('Delete recipe')[0]);
    await waitFor(() => expect(db.select().from(userRecipes).all()[0].deletedAt).toBeTruthy());
    expect(useProfile.getState().profile?.favoriteRecipes).toEqual([]);
  });
});

describe('Added by Claude (mcp-recipes.md §4)', () => {
  const seed = () => {
    db.insert(userRecipes)
      .values([
        row('c1', { documentId: 'ur1', title: 'Chicken chili', caloriesPerServing: 520, proteinPerServing: 41, addedBy: 'mcp' }),
        row('c2', { documentId: 'ur2', title: 'Lentil soup', caloriesPerServing: 310, proteinPerServing: 18 }),
      ])
      .run();
  };

  it('a recipe Claude added says so on its row; your own typed one does not', async () => {
    seed();
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Your recipe · Added by Claude')).toBeOnTheScreen();
    expect(screen.getAllByText('Your recipe')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Chicken chili, your recipe, added by Claude, / })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Lentil soup, your recipe, \d/ })).toBeOnTheScreen();
  });

  it('the detail screen shows the badge only on the one Claude added', async () => {
    seed();
    await renderRouter(routes, { initialUrl: '/recipe/ur1' });
    expect(await screen.findByTestId('recipe-added-by')).toHaveTextContent(/Added by Claude/);
    await renderRouter(routes, { initialUrl: '/recipe/ur2' });
    await screen.findByText('Lentil soup');
    expect(screen.queryByTestId('recipe-added-by')).toBeNull();
  });
});
