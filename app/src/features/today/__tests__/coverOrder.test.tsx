import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { resetSyncRuntime } from '@/data/sync';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { setReadiness } from '@/features/gym/readiness';
import { useReminderPrefs } from '@/features/reminders/prefs';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// A reactive stand-in for useWindowDimensions (as in today.test.tsx), so width and font scale can be set.
const mockDims = {
  value: { width: 360, height: 800, scale: 2.5, fontScale: 1 },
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
const at = (hhmm: string, date = TODAY) => Date.parse(`${date}T${hhmm}:00-08:00`);

// The fictional sample user (constraints.md), as in today.test.tsx.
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
  startDate: '2026-11-21',
  calorieTarget: null,
  proteinTargetG: null,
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

async function renderToday() {
  await renderRouter({ _layout: Root, index: TodayScreen }, { initialUrl: '/' });
  await screen.findByTestId('today');
}

async function seedMeal(calories: number, date = TODAY) {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: {
      eatenAt: new Date(at('08:00', date)).toISOString(),
      localDate: date,
      slot: 'lunch',
      description: 'Something',
      calories,
      proteinG: 20,
      source: 'manual',
    },
  });
}

/** "With data": meals today, three past days (the hero's past-7-days line) and a weigh-in. */
async function seedData() {
  for (const d of ['2026-11-27', '2026-11-25', '2026-11-23']) await seedMeal(1500, d);
  await seedMeal(400);
  await seedMeal(350);
  await enqueue(db, {
    entity: 'weight_entries',
    clientId: globalThis.crypto.randomUUID(),
    op: 'create',
    payload: { measuredAt: '2026-11-28T16:00:00.000Z', localDate: TODAY, weightKg: 71, source: 'manual' },
  });
}

/** Today's cards, by testID. */
const BLOCKS = new Set(['hero', 'stat-chips', 'log-box', 'meal-list', 'water-card', 'today-workout', 'start-workout', 'today-session-row']);

/** The cards in the order they render (depth first, so on the cover: top to bottom). */
function blockOrder(): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const n = node as { props?: { testID?: string }; children?: unknown };
    const id = n.props?.testID;
    if (id && BLOCKS.has(id) && !out.includes(id)) out.push(id);
    walk(n.children);
  };
  walk(screen.toJSON());
  return out;
}

/** The cover, top to bottom (the readiness/workout card, "Start a workout" and the gym row keep their old order). */
const COVER_ORDER = ['hero', 'stat-chips', 'log-box', 'meal-list', 'water-card', 'today-workout', 'start-workout'];

/**
 * Card heights in dp at font scale 1.0 on the cover, read from QA 2's UX-audit captures of this
 * screen (Fold cover emulator, 2.5 px per dp). Jest has no layout engine, so the measure below
 * sums these over the cards that actually render above the meal box, in the order they render.
 * A card above the box with no height here fails the test: measure it before moving it up.
 */
const COVER_1X = {
  /** Status bar, the dev-build badge and the "Today" header: where the scroll content starts. */
  contentTop: 163,
  /** The gap between cards (TodayScreen styles.content). */
  gap: 12,
  heroFirstRun: 173,
  /** With the past-7-days line (two lines on the cover). */
  heroWithWeek: 218,
  'stat-chips': 74,
  'water-card': 147,
  'today-workout': 54,
  'start-workout': 62,
  /** Box top to the field's bottom: padding 16, the slot label's 24, gap 8, the 48 dp field. */
  boxToFieldBottom: 16 + 24 + 8 + 48,
  /** The field's bottom to the hint's bottom: gap 8 and one caption line. */
  fieldToHintBottom: 8 + 18,
} as const;

/** 800 dp window, 48 dp tab bar, and 24 dp for the gesture bar to be safe. */
const FIRST_SCREEN_BOTTOM = 800 - 48 - 24;

function fieldAndHintBottom(): { field: number; hint: number } {
  const order = blockOrder();
  let y = COVER_1X.contentTop;
  for (const id of order.slice(0, order.indexOf('log-box'))) {
    const h =
      id === 'hero'
        ? screen.queryByTestId('hero-week')
          ? COVER_1X.heroWithWeek
          : COVER_1X.heroFirstRun
        : (COVER_1X as Record<string, number>)[id];
    if (h === undefined) throw new Error(`no measured height for "${id}" above the meal box`);
    y += h + COVER_1X.gap;
  }
  const field = y + COVER_1X.boxToFieldBottom;
  return { field, hint: field + COVER_1X.fieldToHintBottom };
}

beforeEach(() => {
  setClock(() => at('10:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: SAM_PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  // "Start a workout" shows (the server announces activities), so its place is checked too
  useAppConfig.setState({ activities: true });
  setDims({ width: 360, height: 800, fontScale: 1 });
  // TODAY is a Saturday, not a default gym day (Mon / Wed / Fri): the card keeps its old place
  setReadiness(null);
});

afterEach(() => {
  useAppConfig.setState({ activities: false });
  setClock(null);
  setDbChangeSource(null);
});

describe('Today on the cover: the meal box right after the numbers (QA 2 audit N3/T3)', () => {
  it.each([1, 1.3, 2])('at %s: hero, tiles, meal box, Today\'s meals, water, readiness/workout, the rest', async (fontScale) => {
    setDims({ fontScale });
    await seedData();
    await renderToday();
    expect(screen.queryByTestId('today-wide')).toBeNull();
    expect(blockOrder()).toEqual(COVER_ORDER);
  });

  it('first run: the same order, with nothing logged yet', async () => {
    await renderToday();
    expect(blockOrder()).toEqual(COVER_ORDER);
  });

  it('at 1.0, first run: the field and its hint are in the first screen', async () => {
    await renderToday();
    expect(screen.getByTestId('log-hint')).toBeOnTheScreen();
    const { field, hint } = fieldAndHintBottom();
    expect(field).toBe(163 + 173 + 12 + 74 + 12 + 96); // 530
    expect(hint).toBeLessThanOrEqual(FIRST_SCREEN_BOTTOM);
  });

  it('at 1.0, with data: the field and its hint are in the first screen', async () => {
    await seedData();
    await renderToday();
    expect(screen.getByTestId('hero-week')).toBeOnTheScreen();
    const { field, hint } = fieldAndHintBottom();
    expect(field).toBe(163 + 218 + 12 + 74 + 12 + 96); // 575
    expect(hint).toBeLessThanOrEqual(FIRST_SCREEN_BOTTOM);
    // Room to spare for one banner over the hero (a check-in or the targets offer, ~64 dp)
    expect(hint + 64).toBeLessThanOrEqual(FIRST_SCREEN_BOTTOM);
  });
});

describe('gym first on the cover (UI/UX deep dive #1)', () => {
  const CLEARED = { tier: 'start', date: TODAY, cleared: true, notes: { disease: false, joint: false } } as const;
  const gymDays = (days: number[]) =>
    useReminderPrefs.setState((s) => ({ prefs: { ...s.prefs, gym: { ...s.prefs.gym, days } } }));
  // 2026-11-28 is a Saturday (6)
  afterEach(() => gymDays([1, 3, 5]));

  it.each([1, 2])('at %s, on a gym day with the readiness check cleared: the workout card goes above the numbers', async (fontScale) => {
    setDims({ fontScale });
    setReadiness(CLEARED);
    gymDays([6]);
    await seedData();
    await renderToday();
    expect(blockOrder()).toEqual(['today-workout', 'hero', 'stat-chips', 'log-box', 'meal-list', 'water-card', 'start-workout']);
  });

  it('not on a gym day: the old order', async () => {
    setReadiness(CLEARED);
    await renderToday();
    expect(blockOrder()).toEqual(COVER_ORDER);
  });

  it('a gym day before the readiness check: the old order (the check is Move\'s way in)', async () => {
    gymDays([6]);
    await renderToday();
    expect(blockOrder()).toEqual(COVER_ORDER);
  });

  it('unfolded on a gym day: unchanged, top right', async () => {
    setReadiness(CLEARED);
    gymDays([6]);
    setDims({ width: 752 });
    await seedData();
    await renderToday();
    expect(blockOrder()).toEqual(['hero', 'stat-chips', 'water-card', 'today-workout', 'start-workout', 'log-box', 'meal-list']);
  });
});

describe('Today unfolded: two columns, unchanged', () => {
  it('left: hero, tiles, water; right: readiness/workout, Start a workout, the gym row, meal box, Today\'s meals', async () => {
    setDims({ width: 752 });
    await seedData();
    await renderToday();
    expect(screen.getByTestId('today-wide')).toBeOnTheScreen();
    expect(blockOrder()).toEqual(['hero', 'stat-chips', 'water-card', 'today-workout', 'start-workout', 'log-box', 'meal-list']);
  });
});

describe('the Water card on Today', () => {
  it('its header line is centred in its 48 dp row, with no empty band under it (QA 2: ~100 px on the cover)', async () => {
    await renderToday();
    await act(async () => undefined);
    const head = StyleSheet.flatten(screen.getByTestId('water-total').props.style) as Record<string, unknown>;
    expect(head.minHeight).toBe(48);
    // A wrapping row puts its line at the top of the minHeight unless alignContent centres it
    expect(head.flexWrap === 'wrap' ? head.alignContent : 'center').toBe('center');
  });
});
