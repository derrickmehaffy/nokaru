/** "Fill what's left today": the entry, picking, sizing on screen, Log all and Undo. */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import type { Profile, Recipe } from '@nokaru/shared';

import { listRecipes } from '@/api/recipes';
import FillRoute from '@/app/fill';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { addFood } from '@/features/foods/logic';
import { FILL_COPY } from '@/features/recipes/fill/copy';
import { SHEET_TAB_CLEARANCE } from '@/features/recipes/LogBar';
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
const TODAY = '2026-12-02';
const PROFILE = {
  documentId: 'prof1',
  updatedAt: '2026-12-02T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1994-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-01',
  calorieTarget: 2000,
  proteinTargetG: 150,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
} as Profile;

const CHILI: Recipe = {
  documentId: 'rec-chili',
  title: 'Turkey chili',
  summary: '',
  ingredients: [{ qty: '1 lb', name: 'Turkey' }],
  steps: ['Cook.'],
  prepMinutes: 30,
  servings: 4,
  caloriesPerServing: 400,
  proteinPerServing: 40,
  tags: ['dinner'],
};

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
const routes = { _layout: Root, index: RecipesScreen, fill: FillRoute };

/** Today's meals so far: `kcal` and `protein` of the day already logged. */
async function eaten(kcal: number, protein: number) {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: { eatenAt: new Date(`${TODAY}T08:00:00-08:00`).toISOString(), localDate: TODAY, slot: 'breakfast', description: 'Earlier', calories: kcal, proteinG: protein, source: 'manual' },
  });
}

beforeEach(async () => {
  setClock(() => Date.parse(`${TODAY}T18:30:00-08:00`));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  resetRecipes();
  list.mockReset();
  list.mockResolvedValue([CHILI]);
  await addFood(db, { name: 'Greek yogurt', brand: null, servingSize: '170 g', kcalPerServing: 100, proteinPerServing: 17, nutrients: { fatG: 0, carbsG: 6 }, source: 'label' });
  await addFood(db, { name: 'Chips', brand: null, servingSize: '1 bag', kcalPerServing: 300, proteinPerServing: 3, nutrients: null, source: 'manual' });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

const meals = () => db.select().from(outbox).all().filter((o) => o.entity === 'meal_entries' && (o.payload as { description?: string }).description !== 'Earlier');

async function pickAndSize(names: RegExp[]) {
  await fireEvent.press(await screen.findByRole('button', { name: FILL_COPY.entry }));
  for (const n of names) await fireEvent.press(await screen.findByRole('checkbox', { name: n }));
  await fireEvent.press(screen.getByRole('button', { name: names.length === 1 ? FILL_COPY.size(1) : FILL_COPY.size(names.length) }));
  await screen.findByTestId('fill-summary');
}

/** The bar only opens the sheet; Log all in the sheet logs (QA 2's UX audit). */
async function openLog() {
  await fireEvent.press(screen.getByRole('button', { name: FILL_COPY.logAllOpenLabel }));
  await screen.findByRole('button', { name: FILL_COPY.logAll });
}

it('sizes the picks protein first within what’s left, then logs one exact meal, with Undo', async () => {
  await eaten(1000, 70); // 1,000 kcal and 80 g left
  await renderRouter(routes, { initialUrl: '/' });
  await pickAndSize([/^Greek yogurt/, /^Turkey chili/]);
  // Yogurt (17 g per 100 kcal) grows first; never over 1,000 kcal
  const yogurt = Number(screen.getByTestId('fill-servings-food:' + db.select().from(outbox).all().find((o) => o.entity === 'my_foods' && (o.payload as { name: string }).name === 'Greek yogurt')!.clientId).props.children);
  expect(yogurt).toBeGreaterThanOrEqual(2);
  expect(screen.getByTestId('fill-summary')).toHaveTextContent(/Fills [\d,]+ of 1,000 kcal/);
  await openLog();
  expect(screen.getByRole('radio', { name: 'Dinner' })).toBeChecked();

  await fireEvent.press(screen.getByRole('button', { name: FILL_COPY.logAll }));
  await waitFor(() => expect(meals()).toHaveLength(1));
  const meal = meals()[0].payload as { items: { name: string; fixed?: string; nutrients?: unknown }[]; calories: number; source: string; slot: string; savedMeal?: unknown };
  expect(meal).toMatchObject({ source: 'manual', slot: 'dinner' });
  expect(meal.items.map((i) => i.name)).toEqual(['Greek yogurt', 'Turkey chili']);
  expect(meal.items[0]).toMatchObject({ fixed: 'label' });
  expect(meal.calories).toBeLessThanOrEqual(1000);
  expect(meal).not.toHaveProperty('savedMeal');

  await fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(meals()).toHaveLength(0));
});

it('logs once per sizing: the summary stays put, Log all is done until Undo (QA 2 on #421)', async () => {
  await eaten(1400, 110); // 600 kcal and 40 g left
  await renderRouter(routes, { initialUrl: '/' });
  await pickAndSize([/^Greek yogurt/, /^Turkey chili/]);
  const summaryText = () => String(within(screen.getByTestId('fill-summary')).getByText(/^Fills /).props.children);
  const was = summaryText();
  await openLog();
  await fireEvent.press(screen.getByRole('button', { name: FILL_COPY.logAll }));
  await waitFor(() => expect(meals()).toHaveLength(1));
  // Sized against the day as it was: logging doesn't re-size against the new "left"
  expect(summaryText()).toBe(was);
  expect(screen.queryByText(/^Over by/)).toBeNull();
  // Logged: the sheet is closed and the bar offers nothing that logs again
  expect(screen.queryByRole('button', { name: FILL_COPY.logAll })).toBeNull();
  expect(screen.queryByRole('button', { name: FILL_COPY.logAllOpenLabel })).toBeNull();
  expect(screen.getByTestId('fill-log-bar-summary')).toHaveTextContent(`${FILL_COPY.logged} · Dinner`);
  expect(meals()).toHaveLength(1);
  expect(screen.getByRole('button', { name: FILL_COPY.done })).toBeOnTheScreen();

  // Undo: the meal goes, and Log all is back for this sizing
  await fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(meals()).toHaveLength(0));
  expect(await screen.findByRole('button', { name: FILL_COPY.logAllOpenLabel })).toBeEnabled();
});

it('one tap on the bar logs nothing: it only opens the sheet (QA 2: the tab-bar tap)', async () => {
  await eaten(1000, 70);
  await renderRouter(routes, { initialUrl: '/' });
  await pickAndSize([/^Greek yogurt/]);
  expect(screen.queryByRole('radio', { name: 'Dinner' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: FILL_COPY.logAllOpenLabel }));
  expect(await screen.findByRole('radio', { name: 'Dinner' })).toBeChecked();
  expect(meals()).toHaveLength(0);
  // The confirm sits above the tab-bar spot (QA 2 on #621): Today-spot then Recipes-spot can't log
  const confirm = screen.getByTestId('log-sheet-confirm');
  expect(StyleSheet.flatten(confirm.props.style).paddingBottom).toBeGreaterThanOrEqual(SHEET_TAB_CLEARANCE);
  expect(within(confirm).getByRole('button', { name: FILL_COPY.logAll })).toBeOnTheScreen();
});

it('protein past its target reads as what\u2019s left, not "66.5 of 40" (QA 2\u2019s nit)', () => {
  expect(FILL_COPY.fills('598', '600', '66.5', 40)).toBe('Fills 598 of 600 kcal · 66.5 g protein (40 left)');
  expect(FILL_COPY.fills('598', '600', '30', 40)).toBe('Fills 598 of 600 kcal · 30 of 40 g protein');
});

it('a pick with no room shows at 0, "No room today"; stepping it up says how far over (the PM)', async () => {
  await eaten(1850, 100); // 150 kcal left
  await renderRouter(routes, { initialUrl: '/' });
  await pickAndSize([/^Chips/, /^Greek yogurt/]);
  const chips = screen.getAllByTestId(/^fill-pick-food:/).find((n) => within(n).queryByText('Chips'))!;
  expect(within(chips).getByText(FILL_COPY.noRoom)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: FILL_COPY.more('Chips') }));
  expect(await screen.findByText(/^Over by [\d,]+ kcal$/)).toBeOnTheScreen();
});

it('isn’t offered once today’s calories are used up', async () => {
  await eaten(2100, 150);
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('recipes-left');
  expect(screen.queryByRole('button', { name: FILL_COPY.entry })).toBeNull();
});

it('steppers are 48 dp, on their own row under the name (cover at 2.0)', async () => {
  await eaten(1000, 70);
  await renderRouter(routes, { initialUrl: '/' });
  await pickAndSize([/^Greek yogurt/]);
  const more = screen.getByRole('button', { name: FILL_COPY.more('Greek yogurt') });
  const style = StyleSheet.flatten(more.props.style);
  expect(style.width).toBeGreaterThanOrEqual(48);
  expect(style.minHeight).toBeGreaterThanOrEqual(48);
  // The stepper row is a sibling of the name, not beside it
  expect(within(more.parent!).queryByText('Greek yogurt')).toBeNull();
  expect(StyleSheet.flatten(more.parent!.props.style)).toMatchObject({ flexDirection: 'row' });
});

it('a search with no match says "No match." rather than that there is nothing here (UX review 1.7)', async () => {
  await eaten(1000, 70);
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByRole('button', { name: FILL_COPY.entry }));
  await screen.findByRole('checkbox', { name: /^Greek yogurt/ });
  await fireEvent.changeText(screen.getByLabelText(FILL_COPY.search), 'zzz');
  expect(await screen.findByText(FILL_COPY.noMatch)).toBeOnTheScreen();
  expect(screen.queryByText(FILL_COPY.none)).toBeNull();
  await fireEvent.changeText(screen.getByLabelText(FILL_COPY.search), 'yog');
  expect(await screen.findByRole('checkbox', { name: /^Greek yogurt/ })).toBeOnTheScreen();
  expect(screen.queryByText(FILL_COPY.noMatch)).toBeNull();
});
