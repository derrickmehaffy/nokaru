/**
 * G3: the gym chip, the picker and the trip on Move and in the logger; skipped slots
 * (brief §3.1, §3.4, §5, §6.1–§6.2). End to end through the real routes.
 */
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { Stack, router } from 'expo-router';
import { act, fireEvent, isHiddenFromAccessibility, renderRouter, screen, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { eq } from 'drizzle-orm';
import { PRESETS } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import Today from '@/app/(tabs)/index';
import GymDayRoute from '@/app/gym/day';
import GymPlanRoute from '@/app/gym/plan';
import SessionReviewRoute from '@/app/history/session/[clientId]';
import GymEquipmentRoute from '@/app/settings/gyms/[clientId]/equipment';
import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymsLayout from '@/app/settings/gyms/_layout';
import AddGymRoute from '@/app/settings/gyms/add';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { syncState } from '@/data/schema';
import { createGym, deleteGym, updateGym } from '@/features/gyms/data';
import { gyms, type GymRow } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { nextSequenceNo, saveSession } from '../data';
import { DRAFT_KEY, loadDraft } from '../draft';
import { estimateMinutes } from '../preview';
import { TRIP_COPY } from '../MoveSummary';
import { fitCandidates, fitLine, LABEL_CHAR_DP, lineWith } from '../TodayWorkoutCard';
import { loadTrip, saveTrip, TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { workoutSessions } from '../schema';
import { SheetRoot } from '@/ui/AdaptiveSheet';

/** Finish, with sets left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves. */
async function finishAndSave() {
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}
/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ currencyCode: 'USD' }],
  getCalendars: () => [{ firstWeekday: 1, uses24hourClock: false }],
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `c0000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}`),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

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

let db: Db;
let clockMs: number;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': Today,
  '(tabs)/move': Move,
  'gym/day': GymDayRoute,
  'gym/plan': GymPlanRoute,
  'history/session/[clientId]': SessionReviewRoute,
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/add': AddGymRoute,
  'settings/gyms/[clientId]': GymDetailRoute,
  'settings/gyms/[clientId]/equipment': GymEquipmentRoute,
};

// Sunday, Nov 29 2026, local noon: "today" is the 29th in every zone.
const NOON = new Date(2026, 10, 29, 12).getTime();
const DAY = { open: '06:00', close: '22:00' };
const OPEN_6_TO_10 = { mon: [DAY], tue: [DAY], wed: [DAY], thu: [DAY], fri: [DAY], sat: [DAY], sun: [DAY] };

beforeEach(() => {
  mockUuid = 0;
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = NOON;
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  useGymPickerReturn.getState().clear();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(TRIP_KEY);
  jest.restoreAllMocks();
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}): GymRow => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', isDefault: false, ...over });
};
const withHours = (g: GymRow) => updateGym(db, g.clientId, { hours: OPEN_6_TO_10 });

const chip = () => screen.getByTestId('gym-chip');
/** The chip's words (its icons render as ligature text in tests). */
const chipText = () => screen.getByTestId('gym-chip-text');
const picker = () => screen.getByTestId('gym-picker-panel');

async function openMove() {
  await renderRouter(routes, { initialUrl: '/move' });
}
async function startSession() {
  await fireEvent.press(screen.getByTestId('move-start'));
  expect(screen).toHavePathname('/gym/day');
}

describe('the Move card', () => {
  it('shows "At {gym} · Open until 10 pm" for the default gym', async () => {
    withHours(addGym('Downtown', { isDefault: true }));
    await openMove();
    expect(chipText()).toHaveTextContent('At Downtown · Open until 10 pm');
  });

  it('with zero gyms the chip reads "Add your gym" and Start still works', async () => {
    await openMove();
    expect(chipText()).toHaveTextContent('Add your gym');
    await startSession();
    expect(loadDraft()).toMatchObject({ gymClientId: null, equipment: PRESETS['big-box'] });
  });

  it('the picker lists the gyms default first, then + Add a gym and No gym set', async () => {
    const a = addGym('Annex');
    const d = addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel');
    await openMove();
    await fireEvent.press(chip());
    const rows = within(picker()).getAllByTestId(/^gym-pick-/).map((r) => r.props.testID);
    expect(rows).toEqual([`gym-pick-${d.clientId}`, `gym-pick-${a.clientId}`, `gym-pick-${h.clientId}`, 'gym-pick-add', 'gym-pick-none']);
    expect(within(picker()).getByText('Where are you training today?')).toBeOnTheScreen();
    expect(within(picker()).getByText('No gym set')).toBeOnTheScreen();
    // The pre-selected gym is marked in words for screen readers, not by colour alone.
    expect(within(picker()).getByTestId(`gym-pick-${d.clientId}`).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("the picker's sheet is drawn inside its own Modal window, not by the app's host under it", async () => {
    addGym('Downtown', { isDefault: true });
    await openMove();
    await fireEvent.press(chip());
    const hidden = { includeHiddenElements: true };
    // Two hosts: the app's, and the picker's own inside its Modal (which is inside the app's
    // content). The panel is drawn by the inner one, so it sits in the Modal's window.
    const contents = screen.getAllByTestId('sheet-root-content', hidden);
    expect(contents).toHaveLength(2);
    const [app] = contents;
    const layers = screen.getAllByTestId('sheet-root-layer', hidden);
    expect(layers).toHaveLength(1);
    expect(app).toContainElement(layers[0]);
    expect(layers[0]).toContainElement(picker());
    // The app's host draws nothing over the main window (the Modal's window covers it already).
    expect(app.props.importantForAccessibility).toBe('auto');
  });

  it('picking a non-default gym asks "Use {gym} for:" This session or Until {date}', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    expect(within(picker()).getByText('Use Hotel for:')).toBeOnTheScreen();
    expect(within(picker()).getByRole('button', { name: 'Until Dec 6' })).toBeOnTheScreen();
    await fireEvent.press(within(picker()).getByRole('button', { name: 'This session' }));
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    expect(chipText()).toHaveTextContent('At Hotel');
    expect(loadTrip()).toBeNull();
    // The pick is the next session's gym only.
    await startSession();
    expect(loadDraft()).toMatchObject({ gymClientId: h.clientId, equipment: PRESETS.hotel });
  });

  it('Until sets a trip; the Move card shows "Using {gym} until {date} · End trip"; End trip clears it', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    await fireEvent.press(within(picker()).getByRole('button', { name: 'Until Dec 6' }));
    expect(loadTrip()).toEqual({ gymClientId: h.clientId, until: '2026-12-06' });
    // Device storage only: nothing for the server.
    expect(listOps(db).filter((o) => o.entity === 'gyms' && o.op === 'update')).toEqual([]);
    expect(chipText()).toHaveTextContent('At Hotel');
    expect(within(screen.getByTestId('gym-trip')).getByText('Using Hotel until Dec 6')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'End trip' }));
    expect(loadTrip()).toBeNull();
    expect(screen.queryByTestId('gym-trip')).toBeNull();
    expect(chipText()).toHaveTextContent('At Downtown');
  });

  it('+ Add a gym from the picker returns to the picker with the new gym selected', async () => {
    addGym('Downtown', { isDefault: true });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId('gym-pick-add'));
    expect(screen).toHavePathname('/settings/gyms/add');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Hotel');
    await fireEvent.press(screen.getByRole('radio', { name: /^Hotel gym,/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen).toHavePathname('/move');
    const hotel = db.select().from(gyms).where(eq(gyms.name, 'Hotel')).get()!;
    // Back in the picker, on the new gym: its trip question is open.
    expect(within(picker()).getByTestId(`gym-pick-${hotel.clientId}`).props.accessibilityState).toMatchObject({ selected: false, expanded: true });
    await fireEvent.press(within(picker()).getByRole('button', { name: 'Until Dec 6' }));
    expect(loadTrip()).toEqual({ gymClientId: hotel.clientId, until: '2026-12-06' });
    expect(chipText()).toHaveTextContent('At Hotel');
  });

  it('leaving Add a gym without saving drops the wait: a gym added later elsewhere opens no picker', async () => {
    addGym('Downtown', { isDefault: true });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId('gym-pick-add'));
    await act(async () => router.back());
    expect(screen).toHavePathname('/move');
    expect(useGymPickerReturn.getState().host).toBeNull();
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
  });

  it('the asked-about gym is only expanded: the check and selected stay on the actual choice (review L4)', async () => {
    const d = addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    const hotelRow = within(picker()).getByTestId(`gym-pick-${h.clientId}`);
    const downtownRow = within(picker()).getByTestId(`gym-pick-${d.clientId}`);
    expect(hotelRow.props.accessibilityState).toEqual({ selected: false, expanded: true });
    expect(downtownRow.props.accessibilityState).toEqual({ selected: true, expanded: false });
    const hidden = { includeHiddenElements: true };
    expect(within(hotelRow).queryByText('check_circle', hidden)).toBeNull();
    expect(within(hotelRow).getByText('radio_button_unchecked', hidden)).toBeTruthy();
    expect(within(downtownRow).getByText('check_circle', hidden)).toBeTruthy();
    // Tapping it again folds the question away.
    await fireEvent.press(hotelRow);
    expect(within(picker()).getByTestId(`gym-pick-${h.clientId}`).props.accessibilityState).toEqual({ selected: false, expanded: false });
    expect(within(picker()).queryByTestId('gym-usefor')).toBeNull();
  });

  it('session.gym.trip is split once into a line and End trip; the visible text is unchanged (review L5)', async () => {
    expect(TRIP_COPY).toEqual({ line: 'Using {gym} until {date}', action: 'End trip' });
    expect(TRIP_COPY.line).toContain('{gym}');
    expect(TRIP_COPY.line).toContain('{date}');
    expect(TRIP_COPY.action.length).toBeGreaterThan(0);
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel · North', { preset: 'hotel' });
    saveTrip({ gymClientId: h.clientId, until: '2026-12-06' });
    await openMove();
    const trip = screen.getByTestId('gym-trip');
    expect(within(trip).getByText('Using Hotel · North until Dec 6')).toBeOnTheScreen();
    expect(within(trip).getByRole('button', { name: 'End trip' })).toBeOnTheScreen();
  });

  it('across midnight the chip re-reads the new day on return to the app (review L3)', async () => {
    const handlers: ((s: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') handlers.push(handler as (s: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    const o = addGym('Office', { preset: 'bodyweight' });
    // Late on the 29th: a "This session" pick of the Office, and a trip to Hotel that ends today.
    clockMs = new Date(2026, 10, 29, 23, 50).getTime();
    useGymChoice.getState().set(o.clientId, '2026-11-29');
    saveTrip({ gymClientId: h.clientId, until: '2026-11-29' });
    await openMove();
    expect(chipText()).toHaveTextContent('At Office');
    expect(screen.getByTestId('gym-trip')).toBeOnTheScreen();
    // The phone is put away and picked up after midnight: the pick and the trip were for yesterday.
    clockMs = new Date(2026, 10, 30, 7, 0).getTime();
    await act(async () => handlers.forEach((fn) => fn('active')));
    expect(chipText()).toHaveTextContent('At Downtown');
    expect(screen.queryByTestId('gym-trip')).toBeNull();
    // And Start uses the same gym the chip shows.
    await startSession();
    expect(loadDraft()?.gymClientId).toBe(db.select().from(gyms).where(eq(gyms.name, 'Downtown')).get()!.clientId);
  });

  it('recent sessions show the gym name, "No gym set", or "A gym you removed" after the first gyms pull', async () => {
    const d = addGym('Downtown', { isDefault: true });
    const gone = addGym('Old place');
    const session = (n: number, gymId: string | null) =>
      saveSession(db, {
        clientId: `b0000000-0000-4000-8000-00000000000${n}`,
        localDate: `2026-11-2${n}`,
        startedAt: `2026-11-2${n}T18:00:00.000Z`,
        endedAt: `2026-11-2${n}T18:50:00.000Z`,
        sequenceNo: n,
        sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true }],
        cardio: [],
        gymId,
      });
    session(1, gone.clientId);
    session(2, null);
    session(3, d.clientId);
    deleteGym(db, gone.clientId);
    await openMove();
    // A session with no gym has no gym line (UX deep dive 2026-12-07: no "No gym set")
    expect(screen.getAllByTestId('move-recent-gym').map((r) => r.props.children)).toEqual(['Downtown', 'A gym you removed']);
  });

  it("a session from another device whose gym isn't pulled yet has no gym line until the gyms pull completes", async () => {
    db.delete(syncState).run();
    // A pulled session naming a gym documentId this device hasn't seen.
    db.insert(workoutSessions)
      .values({
        clientId: 'b0000000-0000-4000-8000-000000000009',
        documentId: 'doc-session',
        localDate: '2026-11-28',
        startedAt: '2026-11-28T18:00:00.000Z',
        endedAt: '2026-11-28T18:50:00.000Z',
        sequenceNo: 1,
        planWeek: 1,
        sets: [],
        cardio: [],
        gymId: 'doc-unpulled-gym',
        updatedAt: '2026-11-28T18:50:00.000Z',
      } as typeof workoutSessions.$inferInsert)
      .run();
    await openMove();
    expect(screen.queryByTestId('move-recent-gym')).toBeNull();
    // The gyms pull completes (it brings the gym): the row names it.
    const { notifySessionsChanged } = jest.requireActual<typeof import('../data')>('../data');
    await act(async () => {
      db.insert(gyms)
        .values({ clientId: 'a1000000-0000-4000-8000-000000000077', documentId: 'doc-unpulled-gym', name: 'Their gym', equipment: {}, isDefault: false, updatedAt: '2026-11-28T10:00:00.000Z' } as typeof gyms.$inferInsert)
        .run();
      db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
      notifySessionsChanged();
    });
    expect(screen.getByTestId('move-recent-gym')).toHaveTextContent('Their gym');
  });

  it('cover: the picker is a bottom sheet; 752: an anchored menu with the trip choice inline', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await fireEvent.press(chip());
    let panel = StyleSheet.flatten(picker().props.style);
    expect(panel).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
    await fireEvent.press(screen.getByTestId('gym-picker-scrim', { includeHiddenElements: true }));

    await act(async () => setDims({ width: 752, height: 835 }));
    await fireEvent.press(chip());
    panel = StyleSheet.flatten(picker().props.style);
    expect(panel).toMatchObject({ position: 'absolute', width: 280 });
    expect(panel.bottom).toBeUndefined();
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    // Inline, under the gym's own row, in the same menu.
    const row = within(picker()).getByTestId(`gym-pick-${h.clientId}`);
    expect(within(picker()).getByTestId('gym-usefor')).toBeOnTheScreen();
    const items = within(picker()).getAllByTestId(/^gym-pick-|^gym-usefor$/).map((r) => r.props.testID);
    expect(items.indexOf('gym-usefor')).toBe(items.indexOf(row.props.testID) + 1);
  });

  it('picker targets are 56 dp or more (gym mode)', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel');
    await openMove();
    expect(StyleSheet.flatten(chip().props.style).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    for (const b of within(picker()).getAllByRole('button')) {
      if (b.props.testID === 'gym-picker-scrim') continue;
      const s = StyleSheet.flatten(b.props.style);
      expect(typeof s.minHeight).toBe('number');
      expect(s.minHeight as number).toBeGreaterThanOrEqual(56);
    }
  });
});

describe('the logger', () => {
  it('the gym can change before the first set; after it the gym is named in the header, read-only, and long-press shows session.gym.locked', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await startSession();
    expect(chipText()).toHaveTextContent('At Downtown');
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    await fireEvent.press(within(picker()).getByRole('button', { name: 'This session' }));
    expect(chipText()).toHaveTextContent('At Hotel');
    expect(loadDraft()?.gymClientId).toBe(h.clientId);

    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    // Gym density G: once a set is logged the gym is fixed. On this visit the chip stays where it
    // was, read-only (taking it out moved the list under the finger, task GD4); the header names
    // it from the next visit (layoutDensity's G test).
    const lockedChip = () => screen.getByTestId('gym-chip');
    expect(chipText()).toHaveTextContent('At Hotel');
    expect(lockedChip().props.accessibilityHint).toBe("The gym is set once you've logged a set.");
    expect(screen.queryByTestId('gym-header-gym')).toBeNull();
    await fireEvent(lockedChip(), 'longPress');
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    expect(screen.getByTestId('gym-locked-hint')).toHaveTextContent("The gym is set once you've logged a set.");
    await fireEvent.press(lockedChip());
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    expect(loadDraft()?.gymClientId).toBe(h.clientId);
  });

  it('+ Add a gym from the logger\'s picker returns to it; Until moves this session there too', async () => {
    addGym('Downtown', { isDefault: true });
    await openMove();
    await startSession();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId('gym-pick-add'));
    expect(screen).toHavePathname('/settings/gyms/add');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Hotel');
    await fireEvent.press(screen.getByRole('radio', { name: /^Hotel gym,/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen).toHavePathname('/gym/day');
    const hotel = db.select().from(gyms).where(eq(gyms.name, 'Hotel')).get()!;
    expect(within(picker()).getByTestId(`gym-pick-${hotel.clientId}`).props.accessibilityState).toMatchObject({ selected: false, expanded: true });
    await fireEvent.press(within(picker()).getByRole('button', { name: 'Until Dec 6' }));
    expect(loadTrip()).toEqual({ gymClientId: hotel.clientId, until: '2026-12-06' });
    expect(loadDraft()).toMatchObject({ gymClientId: hotel.clientId, equipment: PRESETS.hotel });
    expect(chipText()).toHaveTextContent('At Hotel');
  });

  it('changing the gym before the first set re-selects every slot from the new snapshot', async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await startSession();
    await expand('chest-press');
    expect(screen.getByTestId('name-chest-press')).toHaveTextContent('Chest press');
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    await fireEvent.press(within(picker()).getByRole('button', { name: 'This session' }));
    const d = loadDraft()!;
    expect(d.equipment).toEqual(PRESETS.hotel);
    await expand('chest-press');
    expect(screen.getByTestId('name-chest-press')).toHaveTextContent('Dumbbell bench press');
    await expand('leg-press');
    expect(screen.getByTestId('name-leg-press')).toHaveTextContent('Goblet squat to a bench');
    expect(Object.values(d.exercises).every((e) => e.exercise !== null && e.exercise !== undefined)).toBe(true);
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'swap' });
  });

  it('a skipped slot shows "{machine} · not possible here" with Change equipment', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    const row = screen.getByTestId('skipped-seated-row');
    expect(within(row).getByText('Seated row · not possible here')).toBeOnTheScreen();
    expect(within(row).getByRole('button', { name: 'Change equipment' })).toBeOnTheScreen();
    expect(screen.queryByTestId('machine-seated-row')).toBeNull();
  });

  it('Change equipment opens the gym\'s equipment editor and the session keeps its snapshot', async () => {
    const home = addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    await fireEvent.press(within(screen.getByTestId('skipped-seated-row')).getByRole('button', { name: 'Change equipment' }));
    expect(screen).toHavePathname(`/settings/gyms/${home.clientId}/equipment`);
    expect(await screen.findByTestId(`gym-equipment-${home.clientId}`)).toBeOnTheScreen();
    // The gym gains a cable stack while the session is open: the session keeps its snapshot.
    updateGym(db, home.clientId, { equipment: { ...PRESETS['big-box'] } });
    await act(async () => router.back());
    expect(screen).toHavePathname('/gym/day');
    expect(loadDraft()?.equipment).toEqual(PRESETS.bodyweight);
    expect(screen.getByTestId('skipped-seated-row')).toBeOnTheScreen();
  });

  it('the header counts possible lifts: a bodyweight gym shows 3 lifts', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    // The estimate is the plan preview's (estimateMinutes): it counts the lifts possible here.
    expect(screen.getByText(`~${estimateMinutes(loadDraft()!)} min · 3 lifts`)).toBeOnTheScreen();
  });

  it('a big-box session still shows 6 lifts', async () => {
    await openMove();
    await startSession();
    expect(screen.getByText('~40 min · 6 lifts')).toBeOnTheScreen();
  });

  it('finish confirm counts sets in non-skipped slots only', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    const d = loadDraft()!;
    const expected = Object.values(d.exercises)
      .filter((e) => e.exercise !== null)
      .reduce((n, e) => n + e.sets.filter((s) => !s.warmup).length, 0);
    expect(expected).toBeGreaterThan(0);
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(within(screen.getByTestId('finish-confirm-panel')).getByText(`${expected} sets left. End workout anyway?`)).toBeOnTheScreen();
  });

  it('the review shows the slot not possible here as "Skipped", in words, with no icon or colour', async () => {
    // Big-box without the row machine, the cable stack and dumbbells: only the seated row is skipped.
    const equipment = { ...PRESETS['big-box'] } as Record<string, unknown>;
    for (const family of ['seated-row', 'cable', 'dumbbells']) delete equipment[family];
    addGym('Studio', { equipment: equipment as GymRow['equipment'], preset: null, isDefault: true });
    await openMove();
    await startSession();
    const skipped = Object.values(loadDraft()!.exercises).filter((e) => e.exercise === null).length;
    expect(skipped).toBe(1);
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await finishAndSave();
    // After Finish the session's review replaces the gym day (the "Session saved" summary)
    const line = await screen.findByTestId('review-skipped-seated-row');
    expect(line).toHaveTextContent(/Skipped$/);
    expect(screen.queryAllByTestId(/^review-skipped-/)).toHaveLength(1);
    // Plain muted text: no icon beside it.
    expect(within(line).queryAllByText(/^[a-z_]+$/)).toEqual([]);
  });

  it('a session with nothing skipped shows no skipped slot in its review', async () => {
    await openMove();
    await startSession();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await finishAndSave();
    expect(await screen.findByTestId('session-review')).toBeOnTheScreen();
    expect(screen.queryAllByTestId(/^review-skipped-/)).toEqual([]);
  });

  it("skipped slots don't move sequenceNo or planWeek", async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    expect(loadDraft()?.sequenceNo).toBe(1);
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    await finishAndSave();
    const [row] = db.select().from(workoutSessions).all();
    // Session 1, week 1, exactly as in phase 1; the next session is 2.
    expect(row).toMatchObject({ sequenceNo: 1, planWeek: 1 });
    expect(row.sets.map((s) => s.exerciseId)).not.toContain('seated-row');
    expect(nextSequenceNo(db)).toBe(2);
  });

  it('the logger renders without clipping at 360 dp and fontScale 2 with a skipped row', async () => {
    setDims({ width: 360, fontScale: 2 });
    addGym('The community recreation centre on the far side of town', { preset: 'bodyweight', isDefault: true });
    await openMove();
    await startSession();
    const day = screen.getByTestId('gym-day');
    // Nothing is cut, except the lines kept to one on purpose (task COVER): the top bar's title, the
    // one-line header and the card's name, each said whole elsewhere or to the screen reader.
    // The title wraps to two lines at most (deep dive #6)
    const oneLine = /^(gym-header|gym-now|name-.+)$/;
    for (const t of within(day).getAllByText(/./)) if (!oneLine.test(String(t.props.testID ?? ''))) expect(t.props.numberOfLines).toBeUndefined();
    expect(chipText()).toHaveTextContent('At The community recreation centre on the far side of town');
    const row = screen.getByTestId('skipped-seated-row');
    expect(StyleSheet.flatten(row.props.style).height).toBeUndefined();
    // The gym is small inline text in the strip now, a 48 dp target (task COVER, PM); the skipped
    // row's button keeps 56.
    for (const [b, min] of [[chip(), 48], [within(row).getByRole('button', { name: 'Change equipment' }), 56]] as const) {
      const s = StyleSheet.flatten(b.props.style);
      expect(s.height).toBeUndefined();
      expect(s.minHeight as number).toBeGreaterThanOrEqual(min);
    }
  });
});

describe('the Today card: the next session (4b) and Resume', () => {
  const card = () => screen.getByTestId('today-workout');
  /** The gym button's words on the next-session card (line 2). */
  const todayGym = () => within(card()).getByTestId('today-gym-text');
  /** Resume: the open session's gym, read-only. */
  const todayChip = () => within(card()).getByTestId('today-gym-chip-text');
  async function openToday() {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getByTestId('today')).toBeOnTheScreen();
  }
  /** Three sessions of every lift (the next is Full body · Week 2): leg press 90 × 12, 12 goes up
   * to 95, chest press 60 × 12, 10 stays at 60. */
  function trainWeek1(unit: 'lb' | 'kg' = 'lb', legPress = 90) {
    const lift = (exerciseId: string, weight: number, reps: number[]) =>
      reps.map((r, i) => ({ exerciseId, setIndex: i + 1, warmup: false, weight, unit, reps: r, done: true }));
    for (let n = 1; n <= 3; n++)
      saveSession(db, {
        clientId: `b1000000-0000-4000-8000-00000000000${n}`,
        localDate: `2026-11-2${n}`,
        startedAt: `2026-11-2${n}T18:00:00.000Z`,
        endedAt: `2026-11-2${n}T18:50:00.000Z`,
        sequenceNo: n,
        sets: [
          ...lift('leg-press', legPress, [12, 12]),
          ...lift('chest-press', 60, [12, 10]),
          ...lift('seated-row', 70, [12, 12]),
          ...lift('lat-pulldown', 70, [12, 12]),
          ...lift('seated-leg-curl', 50, [12, 12]),
          ...lift('shoulder-press', 40, [12, 12]),
        ],
        cardio: [],
        gymId: null,
      });
  }

  it('three lines: the session, "Full body · {gym}", and the lifts, minutes and first weights', async () => {
    withHours(addGym('Big-box gym', { isDefault: true }));
    trainWeek1();
    await openToday();
    expect(within(card()).getByTestId('today-next-title')).toHaveTextContent('Full body · Week 2');
    // Line 2 is the gym alone: the title already says "Full body" (deep dive #3)
    expect(within(card()).queryByText(/^Full body ·$/)).toBeNull();
    expect(todayGym()).toHaveTextContent('Big-box gym');
    expect(within(card()).getByTestId('today-next-line')).toHaveTextContent('6 lifts · ~50 min · Leg press 95 · Chest press 60 lb · +4');
    // One line each for the title, the gym and line 3 (cut, never wrapped); no boxed icon tile.
    for (const id of ['today-next-title', 'today-gym-text', 'today-next-line']) expect(within(card()).getByTestId(id).props.numberOfLines).toBe(1);
    expect(within(card()).queryByText('fitness_center')).toBeNull();
    // 16 dp padding like the other Today cards, the chevron centred on the card.
    expect(StyleSheet.flatten(card().props.style)).toMatchObject({ padding: 16, alignItems: 'center' });
  });

  it.each(['lb', 'kg'] as const)('line 3 names only the lifts that fit its width, unit included, so "+N" is never cut (%s)', (unit) => {
    const n = {
      title: '',
      summary: '6 lifts · ~50 min',
      names: ['Leg press 95', 'Chest press 60'],
      units: [unit, unit],
      lifts: 6,
      line: '',
      said: '',
    };
    n.line = lineWith(n, 2);
    // The unit once, after the last weight shown (PM), then "+N".
    expect(n.line).toBe(`6 lifts · ~50 min · Leg press 95 · Chest press 60 ${unit} · +4`);
    // Unmeasured, or room for all: both names. The cover's ~260 dp: one, with the unit, then "+5".
    expect(fitLine(n, null)).toBe(n.line);
    expect(fitLine(n, 400)).toBe(n.line);
    expect(fitLine(n, 260)).toBe(`6 lifts · ~50 min · Leg press 95 ${unit} · +5`);
    // The unit counts, and goes before the name does (PM): a width that fits the name alone but
    // not with its unit keeps the name without the unit; narrower still, the lifts and minutes.
    const bare = '6 lifts · ~50 min · Leg press 95 · +5'.length * LABEL_CHAR_DP;
    expect(fitLine(n, bare)).toBe('6 lifts · ~50 min · Leg press 95 · +5');
    expect(fitLine(n, bare - 1)).toBe('6 lifts · ~50 min');
    // Mixed units shown together never drop theirs: one name fewer, with its unit, instead.
    const both = '6 lifts · ~50 min · Leg press 95 · Chest press 60 · +4'.length * LABEL_CHAR_DP;
    expect(fitLine(n, both)).toBe('6 lifts · ~50 min · Leg press 95 · Chest press 60 · +4');
    expect(fitLine({ ...n, units: ['lb', 'kg'] }, both)).toBe('6 lifts · ~50 min · Leg press 95 lb · +5');
    // Not even one name: the lifts and minutes alone. Larger text needs more room.
    expect(fitLine(n, 120)).toBe('6 lifts · ~50 min');
    expect(fitLine(n, 260, 1.3)).toBe('6 lifts · ~50 min');
  });

  it('on the cover (260 dp), a half-step kg weight drops the unit and keeps the name: "Leg press 92.5 · +5"', () => {
    const n = { title: '', summary: '6 lifts · ~50 min', names: ['Leg press 92.5', 'Chest press 60'], units: ['kg' as const, 'kg' as const], lifts: 6, line: '', said: '' };
    n.line = lineWith(n, 2);
    // "… · Leg press 92.5 kg · +5" is 42 characters, about 260.4 dp: just over the cover's room.
    expect(lineWith(n, 1).length * LABEL_CHAR_DP).toBeGreaterThan(260);
    expect(fitLine(n, 260)).toBe('6 lifts · ~50 min · Leg press 92.5 · +5');
    // With room for the unit, it shows.
    expect(fitLine(n, 270)).toBe('6 lifts · ~50 min · Leg press 92.5 kg · +5');
  });

  it('line 3: no weight shown, no unit; a name without a weight after one keeps the unit on the weight', () => {
    const base = { summary: '6 lifts · ~40 min', lifts: 6 };
    expect(lineWith({ ...base, names: ['Leg press', 'Chest press'], units: [null, null] }, 2)).toBe('6 lifts · ~40 min · Leg press · Chest press · +4');
    expect(lineWith({ ...base, names: ['Chest press 60', 'Seated row'], units: ['kg', null] }, 2)).toBe(
      '6 lifts · ~40 min · Chest press 60 kg · Seated row · +4',
    );
    // Mixed units keep each weight's own.
    expect(lineWith({ ...base, names: ['Leg press 95', 'Chest press 25'], units: ['lb', 'kg'] }, 2)).toBe(
      '6 lifts · ~40 min · Leg press 95 lb · Chest press 25 kg · +4',
    );
  });

  it.each(['lb', 'kg'] as const)('on the cover (360 dp), line 3 fits its measured width with the unit and "+N" (%s)', async (unit) => {
    setDims({ width: 360, fontScale: 1 });
    addGym('Big-box gym', { isDefault: true });
    // Leg press goes up a step: 90 to 95 lb, or 87.5 to 90 kg.
    trainWeek1(unit, unit === 'lb' ? 90 : 87.5);
    await openToday();
    const line = within(card()).getByTestId('today-next-line');
    const leg = unit === 'lb' ? '95' : '90';
    expect(line).toHaveTextContent(`6 lifts · ~50 min · Leg press ${leg} · Chest press 60 ${unit} · +4`);
    // The cover's room: 360 less the screen's and the card's padding and the chevron.
    await act(async () => fireEvent(line, 'layout', { nativeEvent: { layout: { width: 260, height: 18, x: 0, y: 0 } } }));
    expect(line).toHaveTextContent(`6 lifts · ~50 min · Leg press ${leg} ${unit} · +5`);
    // Spoken as before: the units in words on each weight.
    const word = unit === 'lb' ? 'pounds' : 'kilograms';
    expect(card().props.accessibilityLabel).toContain(`Leg press ${leg} ${word}, Chest press 60 ${word}, and 4 more`);
  });

  it('line 3 fits by measurement: QA\'s 5.8 dp a character keeps "Chest press 45 kg" on the cover, a wider one drops the unit', () => {
    const n = { title: '', summary: '6 lifts · ~40 min', names: ['Chest press 45', 'Leg press 60'], units: ['kg' as const, 'kg' as const], lifts: 6, line: '', said: '' };
    n.line = lineWith(n, 2);
    // The fit order (PM): both names with the unit, without it, one name with it, without it.
    expect(fitCandidates(n)).toEqual([
      '6 lifts · ~40 min · Chest press 45 · Leg press 60 kg · +4',
      '6 lifts · ~40 min · Chest press 45 · Leg press 60 · +4',
      '6 lifts · ~40 min · Chest press 45 kg · +5',
      '6 lifts · ~40 min · Chest press 45 · +5',
    ]);
    // "+N" is never cut: every candidate ends with it whole; the summary is the only line without one.
    for (const line of fitCandidates(n)) expect(line).toMatch(/ · \+\d$/);
    // The estimate (6.2 dp) puts "… · Chest press 45 kg · +5" at 260.4 dp, 0.4 over the cover's
    // 260, and drops the unit. Measured at QA's 5.8 dp a character (243.6 dp), the unit stays.
    const one = '6 lifts · ~40 min · Chest press 45 kg · +5';
    expect(fitLine(n, 260)).toBe('6 lifts · ~40 min · Chest press 45 · +5');
    expect(fitLine(n, 260, 1, (line) => line.length * 5.8)).toBe(one);
    // A measured width just over the room drops the unit, and keeps the name.
    expect(fitLine(n, 260, 1, (line) => (line === one ? 260.5 : line.length * 5.8))).toBe('6 lifts · ~40 min · Chest press 45 · +5');
    // Nothing measured fits: the lifts and minutes alone, never a cut "+N".
    expect(fitLine(n, 260, 1, () => 999)).toBe('6 lifts · ~40 min');
    // Until every candidate is measured, the first frame uses the estimate.
    expect(fitLine(n, 260, 1, (line) => (line === one ? 200 : undefined))).toBe('6 lifts · ~40 min · Chest press 45 · +5');
    expect(fitLine(n, null, 1, (line) => line.length * 5.8)).toBe(n.line);
  });

  it('on the cover, line 3 measures its candidates in a hidden row: the estimate first, then the measured fit (kg)', async () => {
    setDims({ width: 360, fontScale: 1 });
    addGym('Big-box gym', { isDefault: true });
    trainWeek1('kg', 87.5);
    await openToday();
    const line = within(card()).getByTestId('today-next-line');
    const hidden = { includeHiddenElements: true };
    const measurer = (i: number) => screen.getByTestId(`today-next-measure-${i}`, hidden);
    const layout = (el: ReturnType<typeof measurer>, width: number) =>
      act(async () => fireEvent(el, 'layout', { nativeEvent: { layout: { width, height: 18, x: 0, y: 0 } } }));
    // The candidates, in fit order, each laid out uncut.
    expect([0, 1, 2, 3].map((i) => measurer(i))).toHaveLength(4);
    expect(measurer(2)).toHaveTextContent('6 lifts · ~50 min · Leg press 90 kg · +5');
    expect(screen.queryByTestId('today-next-measure-4', hidden)).toBeNull();
    // Room for 230 dp, nothing measured yet: the estimate (6.2 dp a character) drops the unit.
    await layout(line, 230);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 · \+5$/);
    // Measured, "Leg press 90 kg" fits (225 dp): the unit is kept.
    for (const [i, w] of [[0, 300], [1, 280], [2, 225], [3, 205]] as const) await layout(measurer(i), w);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 kg · \+5$/);
    // A wider measure (231 dp, just over the room): the unit goes, the name stays.
    await layout(measurer(2), 231);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 · \+5$/);
    // More room: both names; less than any candidate: the lifts and minutes, never a cut "+N".
    await layout(line, 300);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 · Chest press 60 kg · \+4$/);
    await layout(line, 200);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min$/);
    // A new text size re-measures: the old widths no longer count, so the estimate is back until then.
    setDims({ width: 360, fontScale: 1.2 });
    await layout(line, 300);
    // 6.2 × 1.2 a character: "… · Leg press 90 kg · +5" (40) is 297.6 dp, both names (50) are 372.
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 kg · \+5$/);
    for (const [i, w] of [[0, 299], [1, 290], [2, 260], [3, 240]] as const) await layout(measurer(i), w);
    expect(line).toHaveTextContent(/^6 lifts · ~50 min · Leg press 90 · Chest press 60 kg · \+4$/);
  });

  it('line 3\'s measuring row is never spoken or touched, and the card says the same', async () => {
    setDims({ width: 360, fontScale: 1 });
    addGym('Big-box gym', { isDefault: true });
    trainWeek1('kg', 87.5);
    await openToday();
    const row = screen.getByTestId('today-next-measure', { includeHiddenElements: true });
    expect(isHiddenFromAccessibility(row)).toBe(true);
    expect(isHiddenFromAccessibility(screen.getByTestId('today-next-measure-0', { includeHiddenElements: true }))).toBe(true);
    expect(row.props).toMatchObject({ pointerEvents: 'none', importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true });
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({ position: 'absolute', opacity: 0 });
    // In the accessibility tree, only the line shown: none of the candidates.
    const whole = '6 lifts · ~50 min · Leg press 90 · Chest press 60 kg · +4';
    expect(screen.getAllByText(whole)).toEqual([within(card()).getByTestId('today-next-line')]);
    expect(screen.getAllByText(whole, { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.queryByText('6 lifts · ~50 min · Leg press 90 kg · +5')).toBeNull();
    // Spoken as before.
    expect(card().props.accessibilityLabel).toContain('Leg press 90 kilograms, Chest press 60 kilograms, and 4 more');
  });

  it('above 1.3× text there is nothing to measure: "K lifts · ~X min" only', async () => {
    setDims({ width: 360, fontScale: 1.31 });
    addGym('Big-box gym', { isDefault: true });
    trainWeek1('kg', 87.5);
    await openToday();
    expect(screen.queryByTestId('today-next-measure', { includeHiddenElements: true })).toBeNull();
    const line = within(card()).getByTestId('today-next-line');
    await act(async () => fireEvent(line, 'layout', { nativeEvent: { layout: { width: 600, height: 24, x: 0, y: 0 } } }));
    expect(line).toHaveTextContent(/^6 lifts · ~50 min$/);
  });

  it('uses the same estimate as the gym day; week 1 is "Full body · Week 1" (one line)', async () => {
    addGym('Downtown', { isDefault: true });
    await openToday();
    expect(within(card()).getByTestId('today-next-title')).toHaveTextContent(/^Full body · Week 1$/);
    // A first time has no starting weight: the lifts are named without one.
    expect(within(card()).getByTestId('today-next-line')).toHaveTextContent('6 lifts · ~40 min · Leg press · Chest press · +4');
  });

  it.each([
    [1, true],
    [1.3, true],
    [1.31, false],
    [2, false],
  ])('at %s× text the names are %s', async (fontScale, names) => {
    setDims({ width: 360, fontScale });
    addGym('Big-box gym', { isDefault: true });
    trainWeek1();
    await openToday();
    expect(within(card()).getByTestId('today-next-line')).toHaveTextContent(names ? '6 lifts · ~50 min · Leg press 95 · Chest press 60 lb · +4' : /^6 lifts · ~50 min$/);
  });

  it('a tap on the card opens the plan preview', async () => {
    addGym('Downtown', { isDefault: true });
    await openToday();
    await fireEvent.press(card());
    expect(screen).toHavePathname('/gym/plan');
    expect(loadDraft()).toBeNull();
  });

  it('the gym is its own small button: it opens the picker, never the preview, and a pick re-runs the card', async () => {
    addGym('Downtown', { isDefault: true });
    addGym('Home', { preset: 'bodyweight' });
    await openToday();
    const gymButton = within(card()).getByTestId('today-gym');
    // A 48 dp target: its own row height (no vertical hitSlop, see the next test).
    expect(StyleSheet.flatten(gymButton.props.style).minHeight).toBeGreaterThanOrEqual(48);
    await fireEvent.press(gymButton);
    expect(screen).toHavePathname('/');
    await fireEvent.press(within(picker()).getByText('Home'));
    await fireEvent.press(within(picker()).getByRole('button', { name: 'This session' }));
    expect(screen).toHavePathname('/');
    expect(todayGym()).toHaveTextContent('Home');
    // At a bodyweight gym the plan is what's possible there, with no weights (as the preview says).
    expect(within(card()).getByTestId('today-next-line')).toHaveTextContent('3 lifts · ~25 min · Bodyweight box squat · Incline push-up · +1');
  });

  it('the gym is a real 48 dp row: no vertical hitSlop, so lines 1 and 3 open the preview, not the picker', async () => {
    addGym('Downtown', { isDefault: true });
    trainWeek1();
    await openToday();
    const row = within(card()).getByTestId('today-gym-row');
    const gymButton = within(card()).getByTestId('today-gym');
    const slop = gymButton.props.hitSlop as { top: number; bottom: number; left: number; right: number };
    expect([slop.top, slop.bottom]).toEqual([0, 0]);
    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(48);
    expect(StyleSheet.flatten(gymButton.props.style).minHeight).toBeGreaterThanOrEqual(48);
    // Lines 1 and 3 are outside the gym row (and so outside the button's touch area).
    for (const id of ['today-next-title', 'today-next-line']) {
      expect(row).not.toContainElement(within(card()).getByTestId(id));
      expect(gymButton).not.toContainElement(within(card()).getByTestId(id));
    }
    // A press on line 1 or line 3 is the card's: it opens the preview.
    await fireEvent.press(within(card()).getByTestId('today-next-title'));
    expect(screen).toHavePathname('/gym/plan');
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    await act(async () => router.back());
    await fireEvent.press(within(card()).getByTestId('today-next-line'));
    expect(screen).toHavePathname('/gym/plan');
  });

  it('a loaded lift at 0 is never named "… 0" on line 3: the next lift is named, it counts in "+N"', async () => {
    addGym('Big-box gym', { isDefault: true });
    saveSession(db, {
      clientId: 'b2000000-0000-4000-8000-000000000001',
      localDate: '2026-11-21',
      startedAt: '2026-11-21T18:00:00.000Z',
      endedAt: '2026-11-21T18:50:00.000Z',
      sequenceNo: 1,
      sets: [
        { exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 0, unit: 'lb', reps: 10, done: true },
        { exerciseId: 'chest-press', setIndex: 1, warmup: false, weight: 60, unit: 'lb', reps: 10, done: true },
      ],
      cardio: [],
      gymId: null,
    });
    await openToday();
    const line = within(card()).getByTestId('today-next-line');
    expect(line).toHaveTextContent('6 lifts · ~40 min · Chest press 60 lb · Seated row · +4');
    expect(line).not.toHaveTextContent(/Leg press 0/);
    expect(card().props.accessibilityLabel).not.toMatch(/\b0 pounds\b/);
  });

  it('speaks as one card, plus the gym button\'s own label', async () => {
    withHours(addGym('Big-box gym', { isDefault: true }));
    trainWeek1();
    await openToday();
    expect(card().props.accessibilityLabel).toBe(
      'Next session, Full body · Week 2. 6 lifts, about 50 minutes. Leg press 95 pounds, Chest press 60 pounds, and 4 more',
    );
    const gymButton = within(card()).getByTestId('today-gym');
    expect(gymButton.props.accessibilityRole).toBe('button');
    expect(gymButton.props.accessibilityLabel).toBe('At Big-box gym · Open until 10 pm');
    expect(gymButton.props.accessibilityHint).toBe('Choose the gym');
    // Never "lb" or "kg" in what the card says.
    expect(card().props.accessibilityLabel).not.toMatch(/\b(lb|kg)\b/);
  });

  it('follows a trip and a "This session" pick like the Move card, and "Add your gym" with none', async () => {
    await openToday();
    expect(todayGym()).toHaveTextContent('Add your gym');
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    const o = addGym('Office', { preset: 'bodyweight' });
    saveTrip({ gymClientId: h.clientId, until: '2026-12-06' });
    await act(async () => useGymChoice.getState().set(null, '2026-11-29'));
    // "No gym set" for this session wins over the trip, as on Move.
    expect(todayGym()).toHaveTextContent('No gym set');
    await act(async () => useGymChoice.getState().clear());
    expect(todayGym()).toHaveTextContent('Hotel');
    await act(async () => useGymChoice.getState().set(o.clientId, '2026-11-29'));
    expect(todayGym()).toHaveTextContent('Office');
  });

  it('uses the same date handling: across midnight it re-reads the new day on return to the app', async () => {
    const handlers: ((s: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') handlers.push(handler as (s: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    clockMs = new Date(2026, 10, 29, 23, 50).getTime();
    saveTrip({ gymClientId: h.clientId, until: '2026-11-29' });
    await openToday();
    expect(todayGym()).toHaveTextContent('Hotel');
    clockMs = new Date(2026, 10, 30, 7, 0).getTime();
    await act(async () => handlers.forEach((fn) => fn('active')));
    expect(todayGym()).toHaveTextContent('Downtown');
  });

  it("while a session is open it reads Resume and that session's gym, with no next-session line, and opens the session (deep dive #1)", async () => {
    addGym('Downtown', { isDefault: true });
    const h = addGym('Hotel', { preset: 'hotel' });
    await openMove();
    await fireEvent.press(chip());
    await fireEvent.press(within(picker()).getByTestId(`gym-pick-${h.clientId}`));
    await fireEvent.press(within(picker()).getByRole('button', { name: 'This session' }));
    await startSession();
    await act(async () => router.replace('/'));
    expect(within(card()).getByText('Resume workout')).toBeOnTheScreen();
    expect(todayChip()).toHaveTextContent('At Hotel');
    expect(within(card()).queryByTestId('today-next-line')).toBeNull();
    expect(within(card()).queryByTestId('today-gym')).toBeNull();
    await fireEvent.press(card());
    // The session itself, not Move's second Resume
    expect(screen).toHavePathname('/gym/day');
    expect(await screen.findByTestId('gym-day')).toBeOnTheScreen();
    expect(screen.queryByTestId('plan-preview')).toBeNull();
  });

  it('before the readiness check, or while the plan is held, only the way in: no next-session line, no gym', async () => {
    resetReadinessCache();
    setReadiness(null);
    addGym('Downtown', { isDefault: true });
    await openToday();
    expect(within(card()).getByText('Start with a quick readiness check')).toBeOnTheScreen();
    expect(within(card()).queryByTestId('today-next-line')).toBeNull();
    expect(within(card()).queryByTestId('today-gym')).toBeNull();
    expect(within(card()).queryByTestId('today-gym-chip-text')).toBeNull();
    await fireEvent.press(card());
    expect(screen).toHavePathname('/move');
    await act(async () => screen.unmount());
    resetReadinessCache();
    setReadiness({ tier: 'hold', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    await openToday();
    expect(within(card()).queryByTestId('today-next-line')).toBeNull();
    expect(within(card()).queryByTestId('today-gym')).toBeNull();
  });

  it('at 360 dp and fontScale 2 nothing is clipped: only the three one-line ids are cut', async () => {
    setDims({ width: 360, fontScale: 2 });
    withHours(addGym('A gym with a rather long name', { isDefault: true }));
    await openToday();
    const style = StyleSheet.flatten(card().props.style);
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    const oneLine = /^(today-next-title|today-gym-text|today-next-line)$/;
    for (const t of within(card()).getAllByText(/./)) if (!oneLine.test(String(t.props.testID ?? ''))) expect(t.props.numberOfLines).toBeUndefined();
  });
});

