/**
 * Browsing the Recipes tab (option B, part A), through the real taps: search, the quick chips and
 * Meal ▾, the Filters sheet with its live count, the applied chips, the empty state's Remove, the
 * sort menu, "Made N×", and the filters lasting past opening a recipe.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import RecipeRoute from '@/app/recipe/[documentId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { BROWSE_SORT_KEY } from '@/features/recipes/browse/store';
import { FILL_COPY } from '@/features/recipes/fill/copy';
import { madeThis } from '@/features/recipes/logic';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { resetRecipes } from '@/features/recipes/store';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/recipes', () => ({ listRecipes: jest.fn(), getRecipe: jest.fn() }));
const list = listRecipes as jest.MockedFunction<typeof listRecipes>;

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 165,
  birthDate: '1990-04-02',
  formulaBasis: 'average',
  activityLevel: 'moderate',
  startWeightKg: 60,
  goalWeightKg: 58,
  startDate: '2026-11-28',
  calorieTarget: 1800,
  proteinTargetG: 110,
  stepsTarget: null,
  units: 'metric',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

const recipe = (documentId: string, title: string, over: Partial<Recipe>): Recipe => ({
  documentId,
  title,
  summary: '',
  ingredients: [{ qty: '1', name: 'Salt' }],
  steps: ['Cook.'],
  prepMinutes: 20,
  servings: 2,
  caloriesPerServing: 400,
  proteinPerServing: 20,
  tags: [],
  ...over,
});

// Protein per 100 kcal in brackets
const STIR_FRY = recipe('r-stir', 'Chicken stir-fry', {
  tags: ['dinner'],
  prepMinutes: 25,
  caloriesPerServing: 450,
  proteinPerServing: 42, // 9.3
  ingredients: [
    { qty: '300 g', name: 'Chicken thighs' },
    { qty: '1 cup', name: 'Jasmine rice' },
  ],
});
const TRAYBAKE = recipe('r-tray', 'Salmon traybake', { tags: ['dinner'], prepMinutes: 40, caloriesPerServing: 520, proteinPerServing: 45 }); // 8.7, slow
const CHILI = recipe('r-chili', 'Bean chili', { tags: ['dinner', 'meal-prep'], prepMinutes: 20, caloriesPerServing: 480, proteinPerServing: 22 }); // 4.6
const TUNA = recipe('r-tuna', 'Tuna salad', { tags: ['lunch'], prepMinutes: 10, caloriesPerServing: 300, proteinPerServing: 32, ingredients: [{ qty: '1 can', name: 'Tuna' }] }); // 10.7
const EGGS = recipe('r-eggs', 'Crème fraîche eggs', { tags: ['breakfast'], prepMinutes: 10, caloriesPerServing: 350, proteinPerServing: 24 }); // 6.9
const YOGURT = recipe('r-yog', 'Greek yogurt bowl', {
  tags: ['snack', 'protein-powder'],
  prepMinutes: 5,
  caloriesPerServing: 220,
  proteinPerServing: 25, // 11.4
  ingredients: [{ qty: '200 g', name: 'Greek yogurt' }],
});
const ALL = [STIR_FRY, TRAYBAKE, CHILI, TUNA, EGGS, YOGURT];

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
const routes = { _layout: Root, index: RecipesScreen, 'recipe/[documentId]': RecipeRoute };

/** The recipe rows' titles, top to bottom. */
const titles = () => screen.queryAllByRole('button', { name: /a serving/ }).map((b) => String(b.props.accessibilityLabel).split(',')[0]);
const press = (role: 'button' | 'checkbox' | 'radio' | 'menuitem', name: string | RegExp) => fireEvent.press(screen.getByRole(role, { name }));

async function open() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByText('Chicken stir-fry');
}

beforeEach(() => {
  setClock(() => at('08:10'));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue(ALL);
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('browsing recipes', () => {
  it('task 7, a high-protein dinner in 30 minutes or less: Meal ▾ › Dinner, High protein, 30 min or less', async () => {
    await open();
    expect(screen.getByTestId('recipes-count')).toHaveTextContent('6 recipes');
    // Fill stays on the screen above the list
    expect(screen.getByRole('button', { name: FILL_COPY.entry })).toBeOnTheScreen();

    await press('button', 'Meal');
    await press('checkbox', 'Dinner');
    await press('button', 'Close the menu');
    await press('checkbox', 'High protein');
    await press('checkbox', '30 min or less');

    await waitFor(() => expect(titles()).toEqual(['Chicken stir-fry']));
    expect(screen.getByTestId('recipes-count')).toHaveTextContent('1 recipe');
    expect(screen.getByRole('button', { name: 'Meal, Dinner' })).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { name: 'High protein' })).toBeChecked();
  });

  it('search matches titles and ingredients, ignoring case and accents, and ✕ clears it', async () => {
    await open();
    await fireEvent.changeText(screen.getByLabelText('Search recipes'), 'CREME');
    await waitFor(() => expect(titles()).toEqual(['Crème fraîche eggs']));
    await fireEvent.changeText(screen.getByLabelText('Search recipes'), 'chicken rice');
    await waitFor(() => expect(titles()).toEqual(['Chicken stir-fry']));
    await press('button', 'Clear search');
    await waitFor(() => expect(titles()).toHaveLength(6));
    expect(screen.getByLabelText('Search recipes')).toHaveProp('value', '');
  });

  it('the Filters sheet: a live count, then the applied chips and Clear filters', async () => {
    await open();
    await press('button', 'Filters');
    const sheet = within(await screen.findByTestId('recipe-filters-panel'));
    await fireEvent.press(sheet.getByRole('checkbox', { name: 'Up to 300 kcal' }));
    // The count and Clear are pinned under the scrolling groups, not at their end (QA 2 on #629)
    const footer = within(screen.getByTestId('recipe-filters-footer'));
    expect(footer.getByRole('button', { name: 'Show 2 recipes' })).toBeOnTheScreen();
    expect(footer.getByRole('button', { name: 'Clear filters' })).toBeOnTheScreen();
    await fireEvent.changeText(sheet.getByLabelText('Leave out'), 'tuna');
    await fireEvent.press(sheet.getByRole('button', { name: 'Add to leave out' }));
    const show = sheet.getByRole('button', { name: 'Show 1 recipe' });
    // The count is read out as it changes: Show N sits in a polite live region (QA 1 on #643)
    let region: typeof show | null = show;
    while (region && region.props.accessibilityLiveRegion !== 'polite') region = region.parent;
    expect(region).not.toBeNull();
    await fireEvent.press(show);

    // Show N closes the sheet (QA 1 on #643)
    await waitFor(() => expect(screen.queryByTestId('recipe-filters-panel')).toBeNull());
    await waitFor(() => expect(titles()).toEqual(['Greek yogurt bowl']));
    expect(screen.getByRole('button', { name: 'Filters, 2 on' })).toBeOnTheScreen();
    const applied = within(screen.getByTestId('recipes-applied'));
    await fireEvent.press(applied.getByRole('button', { name: 'Remove Leave out: tuna' }));
    await waitFor(() => expect(titles()).toHaveLength(2));
    await fireEvent.press(applied.getByRole('link', { name: 'Clear filters' }));
    await waitFor(() => expect(titles()).toHaveLength(6));
    expect(screen.queryByTestId('recipes-applied')).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeOnTheScreen();
  });

  it('Equipment I have, Keeps and Freezer: recipes not known yet are left out, and the sheet says so (#959)', async () => {
    list.mockResolvedValue([
      { ...TUNA, equipment: [], keepsDays: 2, freezes: false },
      { ...CHILI, equipment: ['stovetop'], keepsDays: 5, freezes: true },
      { ...TRAYBAKE, equipment: ['oven', 'sheetPan'], keepsDays: 3, freezes: false },
      STIR_FRY,
    ]);
    await open();
    await press('button', 'Filters');
    const sheet = within(await screen.findByTestId('recipe-filters-panel'));
    expect(sheet.getByText('Only recipes that need nothing else. Recipes we don’t know about yet are left out.')).toBeOnTheScreen();
    await fireEvent.press(sheet.getByRole('checkbox', { name: 'Stovetop' }));
    expect(screen.getByRole('button', { name: 'Show 2 recipes' })).toBeOnTheScreen();
    await fireEvent.press(sheet.getByRole('radio', { name: 'Keeps 5+ days' }));
    await fireEvent.press(sheet.getByRole('checkbox', { name: 'Freezes well' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Show 1 recipe' }));
    await waitFor(() => expect(titles()).toEqual(['Bean chili']));
    expect(screen.getByRole('button', { name: 'Filters, 3 on' })).toBeOnTheScreen();
  });

  it('the sheet’s Clear filters clears everything and keeps the sheet open', async () => {
    await open();
    await press('checkbox', 'High protein');
    await press('button', 'Filters, 1 on');
    const sheet = within(await screen.findByTestId('recipe-filters-panel'));
    // The chip and the sheet are the same filter
    expect(sheet.getByRole('checkbox', { name: /^High protein/ })).toBeChecked();
    await fireEvent.press(sheet.getByRole('radio', { name: '15 min or less' }));
    expect(sheet.getByRole('button', { name: 'Show 2 recipes' })).toBeOnTheScreen();
    await fireEvent.press(sheet.getByRole('button', { name: 'Clear filters' }));
    expect(sheet.getByRole('button', { name: 'Show 6 recipes' })).toBeOnTheScreen();
    // Time, Protein and Keeps (#959) are back on Any
    expect(sheet.getAllByRole('radio', { name: 'Any', checked: true })).toHaveLength(3);
  });

  it('no match: names what is on and offers to remove the filter that frees the most', async () => {
    await open();
    await press('button', 'Meal');
    await press('checkbox', 'Snack');
    await press('button', 'Close the menu');
    await press('button', 'Filters, 1 on');
    const sheet = within(await screen.findByTestId('recipe-filters-panel'));
    await fireEvent.changeText(sheet.getByLabelText('Leave out'), 'yogurt');
    await fireEvent.press(sheet.getByRole('button', { name: 'Add to leave out' }));
    await fireEvent.press(sheet.getByRole('button', { name: 'Show 0 recipes' }));

    expect(await screen.findByText('No recipes match Snack · Leave out: yogurt.')).toBeOnTheScreen();
    expect(screen.getByTestId('recipes-count')).toHaveTextContent('0 recipes');
    await press('button', 'Remove “Snack”');
    await waitFor(() => expect(titles()).toHaveLength(5));
    expect(titles()).not.toContain('Greek yogurt bowl');
  });

  it('sorts: best fit by default with targets; a chosen sort is remembered on the phone', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Sort, Best fit for today' })).toBeOnTheScreen();
    // Everything fits 1,800 kcal: the most protein first
    expect(titles()).toEqual(['Salmon traybake', 'Chicken stir-fry', 'Tuna salad', 'Greek yogurt bowl', 'Crème fraîche eggs', 'Bean chili']);
    await press('button', 'Sort, Best fit for today');
    await press('radio', 'Quickest');
    await waitFor(() => expect(titles()[0]).toBe('Greek yogurt bowl'));
    expect(titles()).toEqual(['Greek yogurt bowl', 'Tuna salad', 'Crème fraîche eggs', 'Bean chili', 'Chicken stir-fry', 'Salmon traybake']);
    expect(Storage.getItemSync(BROWSE_SORT_KEY)).toBe('quickest');
    await press('button', 'Sort, Quickest');
    await press('radio', 'A–Z');
    await waitFor(() => expect(titles()[0]).toBe('Bean chili'));
  });

  it('without targets there is no Best fit or Fits today, and protein per 100 kcal is the default', async () => {
    useProfile.setState({ profile: null });
    await open();
    expect(screen.queryByRole('checkbox', { name: 'Fits today' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sort, Most protein per 100 kcal' })).toBeOnTheScreen();
    expect(titles()[0]).toBe('Greek yogurt bowl');
    await press('button', 'Sort, Most protein per 100 kcal');
    expect(screen.queryByRole('radio', { name: 'Best fit for today' })).toBeNull();
  });

  it('shows Made N× and filters by Made before', async () => {
    const p = { slot: 'dinner' as const, tz: TZ, at: at('07:00') };
    await madeThis(db, CHILI, 1, p);
    await madeThis(db, CHILI, 1, p);
    await open();
    expect(screen.getByRole('button', { name: /^Bean chili.*made 2 times/ })).toBeOnTheScreen();
    expect(screen.getByText('Made 2×')).toBeOnTheScreen();
    await press('checkbox', 'Made before');
    await waitFor(() => expect(titles()).toEqual(['Bean chili']));
  });

  it('filters and search last past opening a recipe and coming back', async () => {
    await open();
    await press('checkbox', 'High protein');
    await fireEvent.changeText(screen.getByLabelText('Search recipes'), 'salad');
    await waitFor(() => expect(titles()).toEqual(['Tuna salad']));
    await press('button', /^Tuna salad/);
    await press('button', 'Back');
    await waitFor(() => expect(titles()).toEqual(['Tuna salad']));
    expect(screen.getByRole('checkbox', { name: 'High protein' })).toBeChecked();
    expect(screen.getByLabelText('Search recipes')).toHaveProp('value', 'salad');
  });
});
