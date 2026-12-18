import { Stack } from 'expo-router';
import { AppState, DeviceEventEmitter, Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { and, eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { isUuidV4 } from '@/data/ids';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries, outbox, savedMeals } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import type { LeftoverRow, MealRow } from '@/data/queries';
import { logLeftover, saveRest } from '@/features/leftovers/logic';
import { deleteMeal } from '@/features/today/logic';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import Storage from 'expo-sqlite/kv-store';
import { clearProfile, PROFILE_KEY, setProfile, useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';
import * as keyboardScroll from '@/ui/useKeyboardAwareScroll';
import * as progressLogic from '@/features/progress/logic';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// A reactive stand-in for useWindowDimensions so width and font scale can change mid-test.
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const TZ = 'America/Los_Angeles';
const TODAY = '2026-11-28';
const YESTERDAY = '2026-11-27';
/** 10:00 on Nov 28 in Los Angeles (PST, UTC−8). */
const at = (hhmm: string, date = TODAY) => Date.parse(`${date}T${hhmm}:00-08:00`);

// The fictional sample user (constraints.md): computed target 1,560 kcal, 95 g protein.
const SAM_PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let clockMs: number;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: TodayScreen, 'meal/[clientId]': MealRoute };

async function renderToday() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('today');
}

/** A meal the server already numbered (as if synced). */
async function seedMeal(p: {
  calories: number | null;
  proteinG?: number | null;
  slot?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  date?: string;
  time?: string;
  description?: string;
}) {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: new Date(at(p.time ?? '08:00', p.date ?? TODAY)).toISOString(),
      localDate: p.date ?? TODAY,
      slot: p.slot ?? 'lunch',
      description: p.description ?? 'Something',
      calories: p.calories,
      proteinG: p.proteinG ?? (p.calories == null ? null : 20),
      source: 'manual',
    },
  });
  return clientId;
}

const liveMeals = (date = TODAY) =>
  db
    .select()
    .from(mealEntries)
    .all()
    .filter((m) => m.localDate === date && !m.deletedAt);

/** Every colour used in the rendered tree's styles. */
function colours(): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as { props?: { style?: unknown }; children?: unknown };
    const style = StyleSheet.flatten(n.props?.style as never) as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(style ?? {})) {
      if (/color/i.test(k) && typeof v === 'string') out.push(v);
    }
    walk(n.children);
  };
  walk(screen.toJSON());
  return out;
}
/** A red-family colour: strong red, weak green and blue. */
const isRed = (c: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  if (!m) return /red/i.test(c);
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return r > 170 && g < 110 && b < 110;
};

beforeEach(() => {
  clockMs = at('10:00');
  setClock(() => clockMs);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: SAM_PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.useRealTimers();
});

describe('the weekly view under the hero (weekly-budget.md K1)', () => {
  const seedDays = async (days: [string, number][]) => {
    for (const [date, calories] of days) await seedMeal({ calories, date });
  };

  it('shows the past 7 days\' average of logged days and how many, against the target; today is left out', async () => {
    await seedDays([
      ['2026-11-27', 1500],
      ['2026-11-25', 1700],
      ['2026-11-22', 1600],
    ]);
    await seedMeal({ calories: 900 });
    await renderToday();
    const line = screen.getByTestId('hero-week');
    expect(line).toHaveTextContent('Past 7 days: 1,600 a day on average (3 logged days) · target 1,560');
    expect(line).toHaveProp('accessibilityLabel', 'Past 7 days: 1,600 calories a day on average, over 3 logged days. Your daily target is 1,560.');
    expect(colours().filter(isRed)).toEqual([]);
  });

  it('no line with fewer than 3 logged days, and a day off is not a logged day here', async () => {
    await seedDays([
      ['2026-11-27', 1500],
      ['2026-11-25', 1700],
      ['2026-11-24', 1300],
    ]);
    await enqueue(db, { entity: 'day_offs', clientId: globalThis.crypto.randomUUID(), op: 'create', payload: { localDate: '2026-11-24', note: null } });
    await renderToday();
    expect(screen.queryByTestId('hero-week')).toBeNull();
  });

  it('updates when a past day is logged', async () => {
    await seedDays([
      ['2026-11-27', 1500],
      ['2026-11-25', 1700],
    ]);
    await renderToday();
    expect(screen.queryByTestId('hero-week')).toBeNull();
    await act(async () => {
      await seedMeal({ calories: 1600, date: '2026-11-26' });
    });
    await waitFor(() => expect(screen.getByTestId('hero-week')).toHaveTextContent(/1,600 a day on average \(3 logged days\)/));
  });
});

describe('Today', () => {
  it('1,000 eaten of 1,560 → "560" "kcal left" and 3 segments', async () => {
    await seedMeal({ calories: 300, slot: 'breakfast' });
    await seedMeal({ calories: 400, slot: 'lunch' });
    await seedMeal({ calories: 300, slot: 'snack' });
    await renderToday();
    expect(screen.getByText('560')).toBeOnTheScreen();
    expect(screen.getByText('kcal left')).toBeOnTheScreen();
    expect(screen.getByLabelText('560 kcal left')).toBeOnTheScreen();
    expect(screen.getAllByTestId('segment')).toHaveLength(3);
    expect(screen.queryByTestId('segment-overflow')).toBeNull();
    expect(screen.getByTestId('target-tick')).toBeOnTheScreen();
  });

  it('2,060 eaten → "~200 over", hatched segment, no red colour used', async () => {
    // A manual target of 1,860 (above the floor) is used over the computed one.
    useProfile.setState({ profile: { ...SAM_PROFILE, calorieTarget: 1860 } });
    await seedMeal({ calories: 1000, slot: 'lunch' });
    await seedMeal({ calories: 1060, slot: 'dinner' });
    await renderToday();
    expect(screen.getByLabelText('~200 over')).toBeOnTheScreen();
    expect(screen.getByTestId('segment-overflow')).toBeOnTheScreen();
    // The over number is in the plain text colour.
    const number = StyleSheet.flatten(screen.getByTestId('hero-number').props.style);
    expect(number.color).toBe(tokens.dark.text);
    expect(colours().filter(isRed)).toEqual([]);
  });

  it('a calorie target below the floor is shown at the floor', async () => {
    useProfile.setState({ profile: { ...SAM_PROFILE, calorieTarget: 1200 } });
    await renderToday();
    expect(screen.getByLabelText('1,350 kcal left')).toBeOnTheScreen();
  });

  it('send creates a local row with estimateStatus pending and clears the box', async () => {
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), '  two eggs and toast ');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    const meals = liveMeals();
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({
      description: 'two eggs and toast',
      calories: null,
      estimateStatus: 'pending',
      slot: 'breakfast',
      localDate: TODAY,
      source: 'ai',
    });
    expect(screen.getByLabelText('What did you eat?').props.value).toBe('');
    expect(await screen.findByText('Estimating…')).toBeOnTheScreen();
  });

  it('send creates a pending row with a uuid v4 clientId and enqueues exactly one create', async () => {
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'chicken salad');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    const [meal] = liveMeals();
    expect(isUuidV4(meal.clientId)).toBe(true);
    const ops = db.select().from(outbox).all();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'meal_entries', op: 'create', clientId: meal.clientId });
    expect(ops[0].payload).toMatchObject({ calories: null, description: 'chicken salad' });
    expect(ops[0].payload).not.toHaveProperty('estimateStatus');
  });

  it('an empty or blank box sends nothing', async () => {
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), '   ');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(liveMeals()).toHaveLength(0);
  });

  it('two presses of Send in one frame create exactly one meal', async () => {
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'ramen');
    const button = screen.getByRole('button', { name: 'Log meal' });
    // Both presses go through the button's own click handler (the path an
    // accessibility tap takes) inside one act: fireEvent opens an act per press,
    // and two of those at once overlap.
    const click = () => button.props.onClick({ nativeEvent: {}, stopPropagation: () => {} });
    await act(async () => {
      click();
      click();
    });
    expect(liveMeals()).toHaveLength(1);
    expect(db.select().from(outbox).all()).toHaveLength(1);
    expect(useLogDraft.getState().text).toBe('');
  });

  it('a second Send in the same frame is ignored even with new text, and sends after the frame', async () => {
    // The sending guard on its own: the draft is refilled between the presses, so clearing it
    // can't be what stops the second one. Without the guard it would be a second meal (and a
    // second AI estimate).
    jest.useFakeTimers();
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'ramen');
    const button = screen.getByRole('button', { name: 'Log meal' });
    const click = () => button.props.onClick({ nativeEvent: {}, stopPropagation: () => {} });
    await act(async () => {
      click();
      useLogDraft.getState().setText('gyoza');
      click();
    });
    expect(liveMeals().map((m) => m.description)).toEqual(['ramen']);
    expect(db.select().from(outbox).all()).toHaveLength(1);
    expect(useLogDraft.getState().text).toBe('gyoza');
    // The next frame frees Send again
    await act(async () => {
      jest.advanceTimersToNextFrame();
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    await waitFor(() => expect(liveMeals().map((m) => m.description).sort()).toEqual(['gyoza', 'ramen']));
    expect(useLogDraft.getState().text).toBe('');
  });

  it('the default slot follows the clock while the app sits open (10:00 → 19:00 shows Dinner)', async () => {
    jest.useFakeTimers();
    clockMs = at('10:00');
    await renderToday();
    expect(screen.getByRole('button', { name: /^Breakfast · tap to change/ })).toBeOnTheScreen();
    clockMs = at('19:00');
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('button', { name: /^Dinner · tap to change/ })).toBeOnTheScreen();
  });

  it('no "Offline" banner while online, even with pending ops that last saw no connection', async () => {
    useNetwork.setState({ online: true });
    await seedMeal({ calories: 300 });
    await seedMeal({ calories: 200 });
    db.update(outbox).set({ lastError: JSON.stringify({ kind: 'offline', status: null, message: 'x', issues: null }) }).run();
    await renderToday();
    expect(screen.queryByText(/^Offline/)).toBeNull();
    await act(async () => useNetwork.setState({ online: false }));
    expect(screen.getByText('Offline · 2 waiting to sync')).toBeOnTheScreen();
  });

  it('slot defaults from local time (10:29 breakfast, 10:30 lunch)', async () => {
    clockMs = at('10:29');
    await renderToday();
    expect(screen.getByRole('button', { name: /^Breakfast · tap to change/ })).toBeOnTheScreen();
    clockMs = at('10:30');
    // The chip follows the clock while the user hasn't picked a slot.
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'soup');
    expect(screen.getByRole('button', { name: /^Lunch · tap to change/ })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(liveMeals()[0].slot).toBe('lunch');
  });

  it('the slot chip changes the slot on tap', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Breakfast · tap to change/ }));
    expect(screen.getByRole('button', { name: /^Lunch · tap to change/ })).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'soup');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(liveMeals()[0].slot).toBe('lunch');
    // Cleared with the box: back to the default.
    expect(screen.getByRole('button', { name: /^Breakfast · tap to change/ })).toBeOnTheScreen();
  });

  it('the composer: one-line placeholder, the example only while empty, send only with text, a muted slot label', async () => {
    await renderToday();
    const field = screen.getByLabelText('What did you eat?');
    expect(field).toHaveProp('placeholder', 'What did you eat?');
    expect(screen.getByTestId('log-hint')).toHaveTextContent('e.g. "2 eggs, toast, coffee"');
    expect(screen.getByRole('button', { name: 'Log meal' })).toBeDisabled();

    await fireEvent.changeText(field, 'soup');
    expect(screen.queryByTestId('log-hint')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log meal' })).toBeEnabled();

    // The slot is a plain label: no outline, muted, not the accent.
    const slot = screen.getByRole('button', { name: /^Breakfast · tap to change/ });
    expect(StyleSheet.flatten(slot.props.style)).not.toHaveProperty('borderWidth');
    expect(StyleSheet.flatten(within(slot).getByText('Breakfast').props.style).color).not.toBe(tokens.dark.accent);
    // Today's card spacing: 16 dp, as the other cards.
    expect(StyleSheet.flatten(screen.getByTestId('log-box').props.style)).toMatchObject({ padding: 16 });
  });

  it('while the keyboard is up, Today has room to scroll the composer above it (edge to edge)', async () => {
    await renderToday();
    const padding = () => StyleSheet.flatten(screen.getByTestId('today-scroll').props.contentContainerStyle).paddingBottom;
    expect(padding()).toBe(96);
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 540, screenX: 0, width: 360 } });
    });
    expect(padding()).toBe(396);
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', { endCoordinates: { height: 0, screenY: 840, screenX: 0, width: 360 } });
    });
    expect(padding()).toBe(96);
  });

  it('the composer: Send and the slot are 48 dp targets', async () => {
    await renderToday();
    expect(StyleSheet.flatten(screen.getByRole('button', { name: 'Log meal' }).props.style)).toMatchObject({ width: 48, height: 48 });
    expect(StyleSheet.flatten(screen.getByRole('button', { name: /tap to change$/ }).props.style)).toMatchObject({ minHeight: 48, minWidth: 48 });
  });

  it('the date at 20:30 America/Los_Angeles is still today, not tomorrow (UTC)', async () => {
    clockMs = at('20:30'); // 04:30 UTC on Nov 29
    expect(new Date(clockMs).toISOString().slice(0, 10)).toBe('2026-11-29');
    await renderToday();
    expect(screen.getByText('Saturday, Nov 28')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'pasta');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(liveMeals(TODAY)).toHaveLength(1);
    expect(liveMeals('2026-11-29')).toHaveLength(0);
    expect(liveMeals(TODAY)[0].slot).toBe('dinner');
  });

  it('"↻ Yesterday\'s dinner" hidden when yesterday had no dinner', async () => {
    await seedMeal({ calories: 400, slot: 'lunch', date: YESTERDAY });
    await renderToday();
    expect(screen.queryByText(/Yesterday's dinner/)).toBeNull();
    await act(async () => {
      await seedMeal({ calories: 620, slot: 'dinner', date: YESTERDAY, time: '19:10' });
    });
    expect(await screen.findByText("↻ Yesterday's dinner")).toBeOnTheScreen();
  });

  it('chip tap logs exact numbers and shows Undo for 10 s; Undo removes it', async () => {
    await seedMeal({ calories: 620, proteinG: 32, slot: 'dinner', date: YESTERDAY, description: 'Curry and rice' });
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: "↻ Yesterday's dinner" }));
    let [meal] = liveMeals();
    expect(meal).toMatchObject({ description: 'Curry and rice', calories: 620, proteinG: 32, slot: 'breakfast' });
    expect(screen.queryByText('Estimating…')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(liveMeals()).toHaveLength(0);
    // Never sent: the create and the delete cancel out in the outbox.
    expect(db.select().from(outbox).where(eq(outbox.clientId, meal.clientId)).all()).toEqual([]);
    await waitFor(() => expect(screen.queryByText('Curry and rice')).toBeNull());

    // The toast goes after 10 s (the app-wide toast time), and the meal stays.
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', { name: "↻ Yesterday's dinner" }));
    [meal] = liveMeals();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(9900);
    });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(liveMeals()).toHaveLength(1);
  });

  it('saved meals show as chips and log their numbers', async () => {
    await enqueue(db, {
      entity: 'saved_meals',
      clientId: globalThis.crypto.randomUUID(),
      op: 'create',
      payload: { name: 'Protein shake', description: 'Shake with milk', items: [], calories: 160, proteinG: 25 },
    });
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: 'Protein shake' }));
    expect(liveMeals()[0]).toMatchObject({ description: 'Shake with milk', calories: 160, proteinG: 25, source: 'saved' });
  });

  it('leftovers come first ("Leftover: … (½)"), log with one tap, and the server uses them up (meal-finetune §G)', async () => {
    const server = createFakeServer();
    const leftover = server.seed('saved-meals', {
      clientId: globalThis.crypto.randomUUID(),
      name: 'Burrito bowl (½)',
      description: 'Burrito bowl',
      items: [{ name: 'Burrito bowl', portion: '1/2 bowl', calories: 400, proteinG: 22 }],
      calories: 400,
      proteinG: 22,
      kind: 'leftover',
      expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString(),
    });
    server.seed('saved-meals', {
      clientId: globalThis.crypto.randomUUID(),
      name: 'Old curry (½)',
      description: 'Old curry',
      items: [],
      calories: 300,
      proteinG: 10,
      kind: 'leftover',
      // Expired an hour ago: hidden on the device, even before the server sweeps it
      expiresAt: new Date(at('10:00') - 3600_000).toISOString(),
    });
    await act(async () => {
      await syncAll(db, server.api);
    });
    await renderToday();
    const chip = await screen.findByRole('button', { name: /^Leftover: Burrito bowl \(½\)/ });
    expect(screen.queryByRole('button', { name: /^Leftover: Old curry/ })).toBeNull();
    await fireEvent.press(chip);
    await waitFor(() =>
      expect(liveMeals()[0]).toMatchObject({ description: 'Burrito bowl', calories: 400, source: 'saved', savedMeal: leftover.documentId }),
    );
    // Gone at once on the device; the server uses it up when the meal syncs
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Leftover: Burrito bowl/ })).toBeNull());
    await act(async () => {
      await syncAll(db, server.api);
    });
    expect(server.rows('saved-meals').find((r) => r.documentId === leftover.documentId)?.deletedAt).not.toBeNull();
    expect(screen.queryByRole('button', { name: /^Leftover: Burrito bowl/ })).toBeNull();
  });

  describe('Undo after logging a leftover puts it back (QA 2 on #263)', () => {
    const LEFTOVER = {
      name: 'Burrito bowl (½)',
      description: 'Burrito bowl',
      items: [{ name: 'Burrito bowl', portion: '1/2 bowl', calories: 400, proteinG: 22 }],
      calories: 400,
      proteinG: 22,
      kind: 'leftover',
    };
    const chipName = /^Leftover: Burrito bowl \(½\)/;
    const pull = (server: ReturnType<typeof createFakeServer>) =>
      act(async () => {
        await syncAll(db, server.api);
      });

    async function logAndUndo(server: ReturnType<typeof createFakeServer>, opts: { syncFirst: boolean }) {
      await renderToday();
      await fireEvent.press(await screen.findByRole('button', { name: chipName }));
      await waitFor(() => expect(screen.queryByRole('button', { name: chipName })).toBeNull());
      if (opts.syncFirst) await pull(server);
      await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
      // Back at once, before any sync
      expect(await screen.findByRole('button', { name: chipName })).toBeOnTheScreen();
      await waitFor(() => expect(liveMeals()).toEqual([]));
    }

    it('after the meal synced: the server restores it, and it stays after a pull', async () => {
      const server = createFakeServer();
      const leftover = server.seed('saved-meals', { clientId: globalThis.crypto.randomUUID(), ...LEFTOVER, expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString() });
      await pull(server);
      await logAndUndo(server, { syncFirst: true });
      expect(server.rows('saved-meals').find((r) => r.documentId === leftover.documentId)?.deletedAt).not.toBeNull();
      await pull(server);
      expect(server.rows('saved-meals').find((r) => r.documentId === leftover.documentId)?.deletedAt).toBeNull();
      expect(server.rows('meal-entries').every((m) => m.deletedAt)).toBe(true);
      expect(screen.getByRole('button', { name: chipName })).toBeOnTheScreen();
      expect(server.violations).toEqual([]);
    });

    it('before the meal synced (offline): back at once; on reconnect the server ends with it live', async () => {
      const server = createFakeServer();
      const leftover = server.seed('saved-meals', { clientId: globalThis.crypto.randomUUID(), ...LEFTOVER, expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString() });
      await pull(server);
      server.offline = true;
      await logAndUndo(server, { syncFirst: false });
      server.offline = false;
      await pull(server);
      expect(server.rows('saved-meals').find((r) => r.documentId === leftover.documentId)?.deletedAt).toBeNull();
      expect(server.rows('meal-entries').filter((m) => !m.deletedAt)).toEqual([]);
      expect(screen.getByRole('button', { name: chipName })).toBeOnTheScreen();
      expect(server.violations).toEqual([]);
    });

    it('a leftover never synced: created again as it was', async () => {
      const server = createFakeServer();
      const clientId = globalThis.crypto.randomUUID();
      const expiresAt = new Date(at('10:00') + 48 * 3600_000).toISOString();
      await enqueue(db, { entity: 'saved_meals', clientId, op: 'create', payload: { ...LEFTOVER, expiresAt } });
      await logAndUndo(server, { syncFirst: false });
      await pull(server);
      const live = server.rows('saved-meals').filter((r) => !r.deletedAt);
      expect(live).toEqual([expect.objectContaining({ clientId, name: 'Burrito bowl (½)', kind: 'leftover', expiresAt, calories: 400 })]);
      expect(server.rows('meal-entries').filter((m) => !m.deletedAt)).toEqual([]);
      expect(screen.getByRole('button', { name: chipName })).toBeOnTheScreen();
      expect(server.violations).toEqual([]);
    });

    it.each([
      // A leftover with no description is logged under its own name ("Burrito bowl (½)")
      ['', 0.5, 'Burrito bowl (½)', 'Burrito bowl (¼)'],
      ['Leftover: Burrito bowl (½)', 0.5, 'Burrito bowl (½)', 'Burrito bowl (¼)'],
      ['', 0.6, 'Burrito bowl (40%)', 'Burrito bowl (16%)'],
    ])('the rest of a leftover meal (description %j, eaten %s of %s) is named %s: no prefix, no fraction twice (QA 2 on #279)', async (description, eaten, name, restName) => {
      const server = createFakeServer();
      const leftover = server.seed('saved-meals', {
        clientId: globalThis.crypto.randomUUID(),
        ...LEFTOVER,
        name,
        description,
        expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString(),
      });
      await pull(server);
      const l = db.select().from(savedMeals).where(eq(savedMeals.documentId, leftover.documentId)).get()!;
      const { clientId: mealId } = await logLeftover(db, l as LeftoverRow, { tz: TZ, at: clockMs });
      db.update(mealEntries).set({ servings: eaten }).where(eq(mealEntries.clientId, mealId)).run();
      const meal = db.select().from(mealEntries).where(eq(mealEntries.clientId, mealId)).get()!;
      const rest = await saveRest(db, meal as MealRow, clockMs);
      expect(db.select().from(savedMeals).where(eq(savedMeals.clientId, rest.clientId)).get()?.name).toBe(restName);
    });

    it('a rest saved from that meal goes with it: the restored leftover covers the whole rest (server #272)', async () => {
      const server = createFakeServer();
      const leftover = server.seed('saved-meals', { clientId: globalThis.crypto.randomUUID(), ...LEFTOVER, expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString() });
      await pull(server);
      const l = db.select().from(savedMeals).where(eq(savedMeals.documentId, leftover.documentId)).get()!;
      const { clientId: mealId } = await logLeftover(db, l as LeftoverRow, { tz: TZ, at: clockMs });
      // Half of it eaten, the rest saved for later
      db.update(mealEntries).set({ servings: 0.5 }).where(eq(mealEntries.clientId, mealId)).run();
      const meal = db.select().from(mealEntries).where(eq(mealEntries.clientId, mealId)).get()!;
      const rest = await saveRest(db, meal as MealRow, clockMs);
      await pull(server);
      expect(server.rows('saved-meals').filter((r) => !r.deletedAt).map((r) => r.clientId)).toEqual([rest.clientId]);
      // Half of the (½) leftover: named as a quarter of the original meal, never "(½)" again
      expect(server.rows('saved-meals').find((r) => r.clientId === rest.clientId)?.name).toBe('Burrito bowl (¼)');

      await act(async () => {
        await deleteMeal(db, mealId);
      });
      // At once: the original back, the rest gone
      expect(db.select().from(savedMeals).where(eq(savedMeals.clientId, l.clientId)).get()?.deletedAt).toBeNull();
      expect(db.select().from(savedMeals).where(eq(savedMeals.clientId, rest.clientId)).get()?.deletedAt).not.toBeNull();
      await pull(server);
      expect(server.rows('saved-meals').filter((r) => !r.deletedAt).map((r) => r.documentId)).toEqual([leftover.documentId]);
      expect(server.violations).toEqual([]);
    });

    it('deleting the meal later (not Undo) shows the leftover again too, offline', async () => {
      const server = createFakeServer();
      server.seed('saved-meals', { clientId: globalThis.crypto.randomUUID(), ...LEFTOVER, expiresAt: new Date(at('10:00') + 48 * 3600_000).toISOString() });
      await pull(server);
      await renderToday();
      await fireEvent.press(await screen.findByRole('button', { name: chipName }));
      await waitFor(() => expect(liveMeals()).toHaveLength(1));
      await pull(server);
      server.offline = true;
      await act(async () => {
        await deleteMeal(db, liveMeals()[0].clientId);
      });
      expect(await screen.findByRole('button', { name: chipName })).toBeOnTheScreen();
    });

    it('expired by the time of Undo: the meal goes, the leftover stays gone', async () => {
      const server = createFakeServer();
      server.seed('saved-meals', { clientId: globalThis.crypto.randomUUID(), ...LEFTOVER, expiresAt: new Date(at('10:00') + 60_000).toISOString() });
      await pull(server);
      await renderToday();
      await fireEvent.press(await screen.findByRole('button', { name: chipName }));
      await waitFor(() => expect(liveMeals()).toHaveLength(1));
      await waitFor(() => expect(screen.queryByRole('button', { name: chipName })).toBeNull());
      clockMs = at('10:02');
      await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(liveMeals()).toEqual([]));
      await waitFor(() => expect(screen.queryByRole('button', { name: chipName })).toBeNull());
      expect(db.select().from(savedMeals).get()?.deletedAt).not.toBeNull();
    });
  });

  it('online but the server unreachable shows "Can\'t reach the server · saving here" until a good pass', async () => {
    await seedMeal({ calories: 300 });
    const server = createFakeServer();
    server.offline = true; // expo-network says online; the server can't be reached
    await renderToday();
    await act(async () => {
      await syncAll(db, server.api);
    });
    expect(await screen.findByText("Can't reach the server · saving here")).toBeOnTheScreen();
    expect(screen.queryByText(/^Offline/)).toBeNull();
    server.offline = false;
    await act(async () => {
      await syncAll(db, server.api);
    });
    await waitFor(() => expect(screen.queryByText("Can't reach the server · saving here")).toBeNull());
  });

  it('a 5xx flush also shows the unreachable state', async () => {
    await seedMeal({ calories: 300 });
    const server = createFakeServer();
    server.failNextWrite('server', 503);
    await renderToday();
    await act(async () => {
      await syncAll(db, server.api);
    });
    expect(await screen.findByText("Can't reach the server · saving here")).toBeOnTheScreen();
  });

  it('offline banner shows "Offline · 2 waiting to sync"', async () => {
    useNetwork.setState({ online: false });
    await seedMeal({ calories: 300 });
    await seedMeal({ calories: 200 });
    await renderToday();
    expect(screen.getByText('Offline · 2 waiting to sync')).toBeOnTheScreen();
  });

  it('the failed-ops banner shows the count, and Retry puts the op back in the queue', async () => {
    const a = await seedMeal({ calories: 300 });
    const b = await seedMeal({ calories: 200 });
    db.update(outbox).set({ status: 'failed', failedAt: '2026-11-28T18:00:00.000Z' }).run();
    await renderToday();
    expect(screen.getByText("2 entries couldn't sync · Review")).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: "2 entries couldn't sync · Review" }));
    // Each Retry names its entry, so several rows don't all read "Retry"
    const retry = await screen.findAllByRole('button', { name: /^Retry ./ });
    expect(screen.getAllByRole('button', { name: /^Discard ./ })).toHaveLength(retry.length);
    await fireEvent.press(retry[0]);
    expect(await screen.findByText("1 entry couldn't sync · Review")).toBeOnTheScreen();
    const pending = db.select().from(outbox).where(and(eq(outbox.status, 'pending'))).all();
    expect(pending.map((o) => o.clientId)).toEqual([a]);
    expect(b).toBeDefined();
  });

  it('an estimate arriving via sync updates the row', async () => {
    const server = createFakeServer();
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'turkey sandwich');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(await screen.findByText('Estimating…')).toBeOnTheScreen();
    await act(async () => {
      await syncAll(db, server.api);
    });
    // The create response carries the server's estimate (the fake server estimates 480 / 32 g).
    // The kcal shows once, on the right; the line under the name keeps the protein
    expect(await screen.findByText('~480')).toBeOnTheScreen();
    expect(screen.getByText('32 g protein')).toBeOnTheScreen();
    expect(screen.queryByText('Estimating…')).toBeNull();
    const [row] = server.rows('meal-entries');
    expect(row).toMatchObject({ description: 'turkey sandwich', estimateStatus: 'done' });
    // A later change on the server arrives by pull.
    server.edit('meal-entries', row.documentId, {
      items: [{ name: 'Turkey sandwich', portion: '1', calories: 620, proteinG: 32 }],
      calories: 620,
      proteinG: 32,
      estimateStatus: 'done',
    });
    await act(async () => {
      await syncAll(db, server.api);
    });
    expect(await screen.findByText('~620')).toBeOnTheScreen();
    expect(screen.getByLabelText('940 kcal left')).toBeOnTheScreen();
  });

  it('failed and daily-limit estimates show their status in words', async () => {
    const failed = await seedMeal({ calories: null, description: 'Casserole' });
    const limited = await seedMeal({ calories: null, description: 'Burrito' });
    const low = await seedMeal({ calories: 780, description: 'Thai curry, takeout' });
    db.update(mealEntries).set({ estimateStatus: 'failed', estimateError: 'model' }).where(eq(mealEntries.clientId, failed)).run();
    db.update(mealEntries).set({ estimateStatus: 'failed', estimateError: 'daily_limit' }).where(eq(mealEntries.clientId, limited)).run();
    db.update(mealEntries).set({ estimateStatus: 'low', source: 'ai' }).where(eq(mealEntries.clientId, low)).run();
    await renderToday();
    expect(screen.getByText("Couldn't estimate · add numbers")).toBeOnTheScreen();
    expect(screen.getByText('Daily estimates used up · add numbers')).toBeOnTheScreen();
    expect(screen.getByText('~780')).toBeOnTheScreen();
    expect(screen.getByText('Check items')).toBeOnTheScreen();
  });

  it('a meal row opens its detail; adding numbers to a failed estimate updates the total', async () => {
    const id = await seedMeal({ calories: null, description: 'Casserole' });
    db.update(mealEntries).set({ estimateStatus: 'failed', estimateError: 'model' }).where(eq(mealEntries.clientId, id)).run();
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Casserole/ }));
    expect(screen).toHavePathname(`/meal/${id}`);
    await fireEvent.changeText(await screen.findByLabelText('Calories'), '450');
    await fireEvent.changeText(screen.getByLabelText('Protein in grams'), '30');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    const row = db.select().from(mealEntries).where(eq(mealEntries.clientId, id)).get();
    expect(row).toMatchObject({ calories: 450, proteinG: 30 });
  });

  it('long-press deletes a meal, with Undo', async () => {
    const id = await seedMeal({ calories: 300, description: 'Toast' });
    await renderToday();
    await fireEvent(screen.getByRole('button', { name: /^Toast/ }), 'longPress');
    await waitFor(() => expect(screen.queryByText('Toast')).toBeNull());
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Toast')).toBeOnTheScreen();
    expect(liveMeals().map((m) => m.clientId)).toEqual([id]);
  });

  it('log draft persists across width change', async () => {
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'half a pizza');
    await fireEvent.press(screen.getByRole('button', { name: /^Breakfast · tap to change/ }));
    expect(screen.queryByTestId('today-wide')).toBeNull();
    await act(async () => setDims({ width: 752 }));
    expect(screen.getByTestId('today-wide')).toBeOnTheScreen();
    expect(screen.getByLabelText('What did you eat?').props.value).toBe('half a pizza');
    expect(screen.getByRole('button', { name: /^Lunch · tap to change/ })).toBeOnTheScreen();
    await act(async () => setDims({ width: 360 }));
    expect(screen.getByLabelText('What did you eat?').props.value).toBe('half a pizza');
  });

  it('fontScale 2 renders hero with maxFontSizeMultiplier 1.6', async () => {
    setDims({ fontScale: 2 });
    await seedMeal({ calories: 1000 });
    await renderToday();
    expect(screen.getByTestId('hero-number').props.maxFontSizeMultiplier).toBe(1.6);
    expect(screen.getByText('kcal left').props.maxFontSizeMultiplier).toBe(1.6);
  });

  it('stat chips: steps "—", trend from weigh-ins, next milestone', async () => {
    await renderToday();
    expect(screen.getByLabelText('Steps: not connected')).toBeOnTheScreen();
    // Said on the chip too, not only to screen readers (UX deep dive #6)
    expect(screen.getByTestId('chip-sub-Steps')).toHaveTextContent('Not connected');
    expect(screen.getByLabelText('Trend weight: —')).toBeOnTheScreen();
    // No weigh-in yet: no milestone either (QA nit: never "158.7 · 0.0 to go").
    expect(screen.getByLabelText('Next milestone: —')).toBeOnTheScreen();
    expect(screen.queryByText(/to go/)).toBeNull();
    await act(async () => {
      await enqueue(db, {
        entity: 'weight_entries',
        clientId: globalThis.crypto.randomUUID(),
        op: 'create',
        payload: { measuredAt: '2026-11-28T16:00:00.000Z', localDate: TODAY, weightKg: 71, source: 'manual' },
      });
    });
    expect(await screen.findByLabelText('Trend weight: 156.5 pounds')).toBeOnTheScreen();
    expect(screen.getByLabelText('Next milestone: 155 pounds')).toBeOnTheScreen();
  });

  it('switches to the new day when the app returns on a new local date', async () => {
    // AppState.addEventListener is already a mock here: read its calls from this test on. A spy's
    // mockRestore() would wipe the mock's own implementation, and every later screen's listener
    // would come back undefined (its unmount then throws on sub.remove())
    const addListener = jest.mocked(AppState.addEventListener);
    const from = addListener.mock.calls.length;
    await seedMeal({ calories: 300, description: 'Toast' });
    await renderToday();
    expect(screen.getByText('Toast')).toBeOnTheScreen();
    clockMs = at('09:00', '2026-11-29');
    const handlers = addListener.mock.calls.slice(from).filter(([type]) => type === 'change').map(([, h]) => h);
    expect(handlers.length).toBeGreaterThan(0);
    await act(async () => handlers.forEach((h) => h('active')));
    expect(await screen.findByText('Sunday, Nov 29')).toBeOnTheScreen();
    // Yesterday's toast left today's list; it's only offered again in Recent
    expect(within(screen.getByTestId('recent-meals')).getByText('Toast')).toBeOnTheScreen();
    expect(screen.getAllByText('Toast')).toHaveLength(1);
  });
});

describe('profile cache', () => {
  it('keeps a valid server profile on the device and forgets it on sign-out', () => {
    setProfile({ ...SAM_PROFILE, extra: 'dropped' });
    expect(useProfile.getState().profile).toMatchObject({ timezone: TZ, startWeightKg: 72 });
    expect(JSON.parse(Storage.getItemSync(PROFILE_KEY) ?? 'null')).not.toHaveProperty('extra');
    // An answer that fails the shared schema doesn't replace the cached profile.
    setProfile({ ...SAM_PROFILE, timezone: 'Not/AZone' });
    expect(useProfile.getState().profile?.timezone).toBe(TZ);
    clearProfile();
    expect(useProfile.getState().profile).toBeNull();
    expect(Storage.getItemSync(PROFILE_KEY)).toBeNull();
  });
});

describe('large text and small items on Today (UX deep dive #6)', () => {
  it("the water toast shows at the top, never over the water buttons", async () => {
    await renderToday();
    const add = screen.getAllByTestId(/^water-add-/)[0];
    await fireEvent.press(add);
    const toast = await screen.findByTestId('undo-toast');
    const style = StyleSheet.flatten(toast.props.style);
    expect(style.top).toBe(12);
    expect(style.bottom).toBeUndefined();
  });

  it('a meal toast stays at the bottom', async () => {
    await seedMeal({ calories: 300, description: 'Soup' });
    await renderToday();
    await fireEvent(screen.getByRole('button', { name: /^Soup/ }), 'longPress');
    const toast = await screen.findByTestId('undo-toast');
    expect(StyleSheet.flatten(toast.props.style).top).toBeUndefined();
  });

  it('the Water title never shrinks: at large text the amount wraps instead of breaking the word', async () => {
    setDims({ fontScale: 2 });
    await renderToday();
    const title = within(screen.getByTestId('water-total')).getByText('Water');
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ flexShrink: 0 });
  });

  it('the meal field names its whole box (field, photo, Send) to come clear of the keyboard', async () => {
    const reveal = jest.spyOn(keyboardScroll, 'revealWithField');
    await renderToday();
    const [field, target] = reveal.mock.calls.at(-1)!;
    type Host = { props: { testID?: string; accessibilityLabel?: string } };
    expect((field as unknown as Host).props.accessibilityLabel).toBe('What did you eat?');
    expect((target.current as unknown as Host).props.testID).toBe('log-box');
  });

  it('Send closes the keyboard', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await renderToday();
    await fireEvent.changeText(screen.getByLabelText('What did you eat?'), 'ramen');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(dismiss).toHaveBeenCalled();
  });

  it("a meal row's kcal shows once, on the right; the spoken label still has it", async () => {
    await seedMeal({ calories: 460, proteinG: 50, description: 'Chili' });
    await renderToday();
    const row = screen.getByRole('button', { name: /^Chili/ });
    expect(within(row).getByText('460')).toBeOnTheScreen();
    expect(within(row).getByText('50 g protein')).toBeOnTheScreen();
    expect(within(row).queryByText(/460 kcal/)).toBeNull();
    expect(row.props.accessibilityLabel).toMatch(/460 kcal · 50 g protein/);
  });
});

describe("a weigh-in from Today's weight chip (UX deep dive #4)", () => {
  const weighIns = () =>
    db
      .select()
      .from(outbox)
      .all()
      .filter((o) => o.entity === 'weight_entries')
      .map((o) => o.payload as unknown as { weightKg: number; localDate: string; source: string });

  it('the chip is a button; a tap opens the sheet, and Save logs the weight for today with a notice', async () => {
    await renderToday();
    const chip = screen.getByRole('button', { name: /^Trend weight: / });
    expect(chip).toHaveProp('accessibilityHint', "Log today's weight");
    await fireEvent.press(chip);
    const sheet = screen.getByTestId('weigh-in-sheet');
    expect(within(sheet).getByRole('header')).toHaveTextContent('Weigh-in for today');
    await fireEvent.changeText(within(sheet).getByLabelText('Weight in pounds'), '157.4');
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByTestId('weigh-in-sheet')).toBeNull());
    expect(weighIns()).toEqual([{ ...weighIns()[0], localDate: TODAY, source: 'manual' }]);
    expect(weighIns()[0].weightKg).toBeCloseTo(157.4 * 0.45359237, 2);
    expect(screen.getByText('Weigh-in saved for today')).toBeOnTheScreen();
    // A notice: there's nothing to undo
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('a number that isn\'t a weight says how to write one and saves nothing', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Trend weight: / }));
    const sheet = screen.getByTestId('weigh-in-sheet');
    await fireEvent.changeText(within(sheet).getByLabelText('Weight in pounds'), '9');
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Save' }));
    expect(within(sheet).getByText('Enter a weight like 150.2.')).toBeOnTheScreen();
    expect(weighIns()).toEqual([]);
  });

  it('two presses of Save in one frame log one weigh-in (QA 2 on #739)', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Trend weight: / }));
    const sheet = screen.getByTestId('weigh-in-sheet');
    await fireEvent.changeText(within(sheet).getByLabelText('Weight in pounds'), '157.4');
    const button = within(sheet).getByRole('button', { name: 'Save' });
    // Both through the button's own click handler, inside one act (as the double-Send test)
    const click = () => button.props.onClick({ nativeEvent: {}, stopPropagation: () => {} });
    await act(async () => {
      click();
      click();
    });
    await waitFor(() => expect(screen.queryByTestId('weigh-in-sheet')).toBeNull());
    expect(weighIns()).toHaveLength(1);
  });

  it('a save that fails can be tried again', async () => {
    const real = progressLogic.logWeight;
    const log = jest.spyOn(progressLogic, 'logWeight').mockRejectedValueOnce(new Error('disk full')).mockImplementation(real);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Trend weight: / }));
    const sheet = screen.getByTestId('weigh-in-sheet');
    await fireEvent.changeText(within(sheet).getByLabelText('Weight in pounds'), '157.4');
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Save' }));
    // Still open after the failure, and Save works again
    expect(screen.getByTestId('weigh-in-sheet')).toBeOnTheScreen();
    await fireEvent.press(within(screen.getByTestId('weigh-in-sheet')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByTestId('weigh-in-sheet')).toBeNull());
    expect(log).toHaveBeenCalledTimes(2);
    expect(weighIns()).toHaveLength(1);
  });

  it('closing the sheet saves nothing, and it opens empty again', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: /^Trend weight: / }));
    await fireEvent.changeText(within(screen.getByTestId('weigh-in-sheet')).getByLabelText('Weight in pounds'), '157');
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('weigh-in-sheet')).toBeNull();
    expect(weighIns()).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: /^Trend weight: / }));
    expect(within(screen.getByTestId('weigh-in-sheet')).getByLabelText('Weight in pounds')).toHaveProp('value', '');
  });
});
