/**
 * History screens (phase 3 PR 2): the list, a past day, backfill from it (a meal, a weigh-in),
 * its day menu, and a delete from a past day's meal detail with its Undo on that day.
 */
import { logWater } from '@/features/water/data';
import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import HistoryRoute from '@/app/history/index';
import MealRoute from '@/app/meal/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { markDayOff } from '@/features/dayoff/data';
import { TodayScreen } from '@/features/today/TodayScreen';
import * as todayLogic from '@/features/today/logic';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { UNDO_MS } from '@/features/today/UndoToast';
import { historyCopy } from '../copy';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 }, listeners: new Set<() => void>() };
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
const WED = '2026-11-25';
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 68,
  startDate: '2026-11-01',
  calorieTarget: 1860,
  proteinTargetG: 145,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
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
const routes = {
  _layout: Root,
  index: TodayScreen,
  'history/index': HistoryRoute,
  'history/[date]': HistoryDayRoute,
  'meal/[clientId]': MealRoute,
};

async function meal(date: string, calories: number, proteinG: number, hhmm: string, description = 'Meal') {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: new Date(`${date}T${hhmm}:00-08:00`).toISOString(),
      localDate: date,
      slot: 'lunch',
      description,
      calories,
      proteinG,
      source: 'manual',
    },
  });
  return clientId;
}
const live = <T extends { deletedAt: string | null }>(rows: T[]) => rows.filter((r) => r.deletedAt == null);

beforeEach(() => {
  setClock(() => Date.parse(`${TODAY}T10:00:00-08:00`));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  usePendingDelete.setState({ clientId: null, localDate: null, claims: {} });
  mockDims.value = { ...mockDims.value, width: 360, fontScale: 1 };
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.useRealTimers();
});

describe('History list', () => {
  it('shows each day newest first: a logged day, a day off and an empty day, neutral, with the 7-day tiles', async () => {
    await meal(WED, 1180, 48, '12:30');
    await meal(WED, 890, 64, '19:10');
    await meal('2026-11-24', 1720, 140, '12:00');
    await markDayOff(db, '2026-11-26');
    await renderRouter(routes, { initialUrl: '/history' });
    await screen.findByTestId('history-list');

    expect(screen.getByLabelText('Wed, Nov 25. 2,070 · about 210 over. 112 g protein.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Thu, Nov 26. Day off, not counted.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Mon, Nov 23. Nothing logged.')).toBeOnTheScreen();
    expect(screen.getByTestId('history-bar-off')).toBeOnTheScreen();
    // The day off isn't counted: (2,070 + 1,720) / 2; protein day = 120 g: 1 of 2
    expect(screen.getByLabelText('Last 7 days. Avg kcal: 1,895, target 1,860')).toBeOnTheScreen();
    expect(screen.getByLabelText('Protein days: 1 of 2, avg 126 g')).toBeOnTheScreen();
    expect(screen.getByText('Last 7 days. Days off aren’t counted. Tap a day to add or fix something.')).toBeOnTheScreen();
    expect(screen.getByText('Week of Nov 23 · avg 1,895 · protein 1 of 2')).toBeOnTheScreen();
  });

  it('a past day opens its own screen on the cover; today leads to Today', async () => {
    await meal(WED, 1180, 48, '12:30');
    await renderRouter(routes, { initialUrl: '/history' });
    await screen.findByTestId('history-list');
    await fireEvent.press(screen.getByTestId(`history-day-${WED}`));
    expect(await screen.findByTestId('history-day')).toBeOnTheScreen();
    expect(screen.getByText('Wed, Nov 25')).toBeOnTheScreen();
    expect(screen.getByText('Past day')).toBeOnTheScreen();
  });

  it("Today's ⋯ menu leads to History", async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Log for another day' }));
    expect(await screen.findByTestId('history-list')).toBeOnTheScreen();
  });

  it('at 200% font the status gets its own line under the date, never cut (QA on #106)', async () => {
    await meal(WED, 1180, 48, '12:30');
    for (const width of [360, 900]) {
      mockDims.value = { ...mockDims.value, width, fontScale: 2 };
      await renderRouter(routes, { initialUrl: '/history' });
      await screen.findByTestId('history-list');
      const tops = screen.getAllByTestId('history-row-top');
      for (const top of tops) expect(StyleSheet.flatten(top.props.style).flexDirection).not.toBe('row');
      for (const main of screen.getAllByTestId('history-row-main')) {
        expect(main.props.numberOfLines).toBeUndefined();
        expect(StyleSheet.flatten(main.props.style).textAlign).toBe('left');
      }
      expect(screen.getAllByText('Nothing logged').length).toBeGreaterThan(0);
    }
    mockDims.value = { ...mockDims.value, width: 360, fontScale: 1 };
  });

  it('at 100% the status sits on the date line, right-aligned, and still never truncates', async () => {
    await renderRouter(routes, { initialUrl: '/history' });
    await screen.findByTestId('history-list');
    const top = screen.getAllByTestId('history-row-top')[0];
    expect(StyleSheet.flatten(top.props.style).flexDirection).toBe('row');
    expect(screen.getAllByTestId('history-row-main')[0].props.numberOfLines).toBeUndefined();
  });

  it('on the inner screen the list sits beside yesterday', async () => {
    mockDims.value = { ...mockDims.value, width: 900 };
    await renderRouter(routes, { initialUrl: '/history' });
    await screen.findByTestId('history-list');
    expect(screen.getByTestId('split-detail')).toBeOnTheScreen();
    expect(screen.getByText('Fri, Nov 27')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Mark Fri as a day off' })).toBeOnTheScreen();
  });
});

describe('A past day', () => {
  it('"~210 over" against that day\'s target, with protein and an empty weigh-in', async () => {
    await meal(WED, 1180, 48, '12:30');
    await meal(WED, 890, 64, '19:10');
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    expect(screen.getByLabelText('about 210 over')).toBeOnTheScreen();
    expect(screen.getByLabelText('Protein 112 of 145 grams')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Weigh-in: Add' })).toBeOnTheScreen();
  });

  // Owner request: the day's water, and a tap to its drinks
  it("shows the day's water total; a tap lists its drinks, and Remove has Undo", async () => {
    await logWater(db, { ml: 473.2, tz: TZ, at: Date.parse(`${WED}T09:00:00-08:00`) });
    const second = await logWater(db, { ml: 236.6, tz: TZ, at: Date.parse(`${WED}T15:30:00-08:00`) });
    await logWater(db, { ml: 1000, tz: TZ, at: Date.parse('2026-11-26T09:00:00-08:00') }); // another day
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    expect(screen.getByRole('button', { name: 'Water: 24 fluid ounces' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('history-day-water'));
    expect(await screen.findByText('Water on Wed, Nov 25')).toBeOnTheScreen();
    expect(screen.getByText('9:00 AM · 16 fl oz')).toBeOnTheScreen();
    expect(screen.getByText('3:30 PM · 8 fl oz')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`water-day-remove-${second}`));
    expect(await screen.findByText('8 fl oz of water removed')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Water: 16 fluid ounces' })).toBeOnTheScreen());
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Water: 24 fluid ounces' })).toBeOnTheScreen());
  });

  it('a day with no water shows "—", and its list says so', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByRole('button', { name: 'Water: —' }));
    expect(await screen.findByText('No water logged on Wed, Nov 25.')).toBeOnTheScreen();
  });

  it('a forgotten meal is stamped on that day at the slot time in the profile zone, with Undo', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.changeText(screen.getByLabelText('Forgot something on Wed?'), 'chili and cornbread');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));

    const rows = live(db.select().from(mealEntries).all());
    expect(rows).toEqual([
      expect.objectContaining({
        localDate: WED,
        slot: 'dinner',
        description: 'chili and cornbread',
        // 18:30 in Los Angeles (PST, UTC−8)
        eatenAt: '2026-11-26T02:30:00.000Z',
        calories: null,
        source: 'ai',
      }),
    ]);
    expect(await screen.findByText('Added to Wed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(live(db.select().from(mealEntries).all())).toEqual([]));
  });

  it('the slot chip cycles, and breakfast is stamped 08:00', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByRole('button', { name: 'Dinner · tap to change' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Snack · tap to change' }));
    await fireEvent.changeText(screen.getByLabelText('Forgot something on Wed?'), 'oatmeal');
    await fireEvent.press(screen.getByRole('button', { name: 'Log meal' }));
    expect(live(db.select().from(mealEntries).all())[0]).toMatchObject({ slot: 'breakfast', eatenAt: '2026-11-25T16:00:00.000Z' });
  });

  it('the menu logs a weigh-in for that day at 07:00', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Log a weigh-in for Wed' }));
    await fireEvent.changeText(await screen.findByLabelText('Weight in pounds'), '2x');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter a weight like 150.2.')).toBeOnTheScreen();
    expect(db.select().from(weightEntries).all()).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Weight in pounds'), '118.6');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(live(db.select().from(weightEntries).all())).toEqual([
      expect.objectContaining({ localDate: WED, measuredAt: '2026-11-25T15:00:00.000Z', source: 'manual' }),
    ]);
    expect(await screen.findByLabelText('Weigh-in: 118.6 pounds')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Weigh-in: Add' })).toBeNull();
  });

  it('marks the past day off from its menu, and the hint follows the state', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByLabelText('Day menu'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Mark as day off' }));
    expect(await screen.findByText('Day off · not counted')).toBeOnTheScreen();
    expect(live(db.select().from(dayOffs).all())).toEqual([expect.objectContaining({ localDate: WED })]);
    expect(live(db.select().from(dayOffs).all()).some((d) => d.localDate === TODAY)).toBe(false);
  });

  it("a delete from the past day's meal detail shows its Undo on that day, then tombstones it", async () => {
    const id = await meal(WED, 1180, 48, '12:30', 'Burger and fries');
    jest.useFakeTimers({ now: Date.parse(`${TODAY}T10:00:00-08:00`) });
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByText('Burger and fries'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete meal' }));

    expect(await screen.findByText('Meal deleted')).toBeOnTheScreen();
    expect(screen.getByTestId('history-day')).toBeOnTheScreen();
    expect(screen.queryByText('Burger and fries')).toBeNull();
    expect(usePendingDelete.getState().clientId).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(UNDO_MS + 10);
    });
    expect(db.select().from(mealEntries).all().find((m) => m.clientId === id)?.deletedAt).toEqual(expect.any(String));
  });

  it("today's date goes to Today; a future or malformed date goes to the list", async () => {
    await renderRouter(routes, { initialUrl: `/history/${TODAY}` });
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
  });

  it.each(['2026-12-01', 'not-a-date'])('%s goes back to the list', async (d) => {
    await renderRouter(routes, { initialUrl: `/history/${d}` });
    expect(await screen.findByTestId('history-list')).toBeOnTheScreen();
  });
});

describe('backfill is bounded to the last 365 days (the server refuses older new records, #245)', () => {
  it('canBackfill: 365 days back is still in; 366 is out; today is in', () => {
    const { canBackfill } = jest.requireActual<typeof import('../logic')>('../logic');
    expect(canBackfill('2025-11-28', '2026-11-28')).toBe(true);
    expect(canBackfill('2025-11-27', '2026-11-28')).toBe(false);
    expect(canBackfill('2026-11-28', '2026-11-28')).toBe(true);
  });

  it('a day over a year ago can be looked at, not added to: no log box, no day menu, a note', async () => {
    await meal('2025-06-01', 500, 30, '12:30', 'Old lunch');
    await renderRouter(routes, { initialUrl: '/history/2025-06-01' });
    expect(await screen.findByText('Old lunch')).toBeOnTheScreen();
    expect(screen.getByTestId('history-too-old')).toHaveTextContent('Days more than a year ago can be looked at, but not added to.');
    expect(screen.queryByLabelText('Day menu')).toBeNull();
    expect(screen.queryByPlaceholderText(historyCopy['day.forgot.placeholder'].replace('{day}', 'Sun'))).toBeNull();
    expect(screen.queryAllByPlaceholderText(/./)).toHaveLength(0);
    // The empty weigh-in chip reads "—", not "Add", and isn't a button (QA 2 on #258)
    expect(screen.getByLabelText('Weigh-in: —')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Weigh-in/ })).toBeNull();
  });

  // (A recent day's button on a wide screen: 'on the inner screen the list sits beside yesterday')
  it('on a wide screen, an old day has no "Mark as a day off" button', async () => {
    mockDims.value = { ...mockDims.value, width: 900 };
    // The split view shows a day only from the profile's start date on
    useProfile.setState({ profile: { ...PROFILE, startDate: '2025-01-01' } });
    await meal('2025-06-01', 500, 30, '12:30', 'Old lunch');
    await renderRouter(routes, { initialUrl: '/history/2025-06-01' });
    expect(await screen.findByText('Old lunch')).toBeOnTheScreen();
    expect(screen.getByTestId('split-detail')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /as a day off$/ })).toBeNull();
  });

  it('within the year, adding works as before', async () => {
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    expect(screen.queryByTestId('history-too-old')).toBeNull();
    expect(screen.getByLabelText('Day menu')).toBeOnTheScreen();
    expect(screen.queryAllByPlaceholderText(/./).length).toBeGreaterThan(0);
  });
});

// QA 1's mutants on #660: the row stays hidden as the delete commits, and comes back if the delete fails
describe("a past day's meal delete, when the Undo window ends (#660)", () => {
  const mealRow = (id: string) => db.select().from(mealEntries).all().find((m) => m.clientId === id);
  async function deleteBurger() {
    const id = await meal(WED, 1180, 48, '12:30', 'Burger and fries');
    jest.useFakeTimers({ now: Date.parse(`${TODAY}T10:00:00-08:00`) });
    await renderRouter(routes, { initialUrl: `/history/${WED}` });
    await screen.findByTestId('history-day');
    await fireEvent.press(screen.getByText('Burger and fries'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete meal' }));
    expect(await screen.findByText('Meal deleted')).toBeOnTheScreen();
    expect(screen.queryByText('Burger and fries')).toBeNull();
    return id;
  }
  const endWindow = async () => {
    await act(async () => {
      jest.advanceTimersByTime(UNDO_MS + 100);
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('the row stays hidden while the delete commits (no flash back)', async () => {
    const id = await deleteBurger();
    // Hold the list as it is: an un-hide before the live read drops the row would show it again
    setDbChangeSource(() => () => undefined);
    await endWindow();
    expect(screen.queryByText('Meal deleted')).toBeNull();
    expect(mealRow(id)?.deletedAt).toEqual(expect.any(String));
    expect(screen.queryByText('Burger and fries')).toBeNull();
  });

  it('a failed delete brings the row back', async () => {
    const del = jest.spyOn(todayLogic, 'deleteMeal').mockRejectedValueOnce(new Error('disk full'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const id = await deleteBurger();
      await endWindow();
      expect(del).toHaveBeenCalledWith(expect.anything(), id);
      expect(screen.getByText('Burger and fries')).toBeOnTheScreen();
      expect(mealRow(id)?.deletedAt).toBeNull();
    } finally {
      del.mockRestore();
      warn.mockRestore();
    }
  });
});
