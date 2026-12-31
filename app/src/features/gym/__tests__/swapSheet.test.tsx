/**
 * H1: the swap sheet with reasons (brief §3.3, §5): the options this gym can do, Busy
 * (session-only), Not at this gym (Remove edits the gym and this session's snapshot),
 * no options left (Skip, Wait), and the cover/inner layouts. Through the real routes.
 */
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { PRESETS } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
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
import { createGym, findGym, updateGym } from '@/features/gyms/data';
import { gyms } from '@/features/gyms/schema';
import { eq } from 'drizzle-orm';
import { listSessions } from '../data';
import { useGymsNotice } from '@/features/gyms/notice';
import type { GymRow } from '@/features/gyms/schema';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy } from '../copy';
import { DRAFT_KEY, loadDraft, setsLeft, slotName } from '../draft';
import { estimateMinutes } from '../preview';
import type { SlotId } from '../library';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  // A finished lift on the cover is folded into one row (task QW): show them first.
  const fold = screen.queryByTestId('fold-done');
  if (!screen.queryByTestId(`row-${slot}`) && fold && fold.props.accessibilityState?.expanded !== true) await fireEvent.press(fold);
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
        {/* As in the root layout: every sheet is drawn by the app's one host. */}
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
  '(tabs)/move': Move,
  'gym/day': GymDayRoute,
  'history/session/[clientId]': SessionReviewRoute,
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/add': AddGymRoute,
  'settings/gyms/[clientId]': GymDetailRoute,
  'settings/gyms/[clientId]/equipment': GymEquipmentRoute,
};

// Sunday, Nov 29 2026, local noon: "today" is the 29th in every zone.
const NOON = new Date(2026, 10, 29, 12).getTime();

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
  useGymsNotice.getState().hide();
  useAddGymDraft.getState().reset();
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


/** Finish, with sets left: it asks in the app's own sheet (ConfirmSheet), and Finish there saves. */
async function finishAndSave() {
  await fireEvent.press(screen.getByTestId('finish-save'));
  await fireEvent.press(within(screen.getByTestId('finish-confirm-panel')).getByRole('button', { name: copy['lift.finish.yes'] }));
}

async function openDay() {
  await renderRouter(routes, { initialUrl: '/move' });
  await fireEvent.press(screen.getByTestId('move-start'));
  expect(screen).toHavePathname('/gym/day');
}
const sheet = (slot: string) => screen.getByTestId(`swap-sheet-${slot}`);
async function openSwap(slot: string) {
  // Swap opens from the card's ⋯ menu (gym density E): ⋯, then Swap.
  await expand(slot);
  await fireEvent.press(screen.getByTestId(`more-${slot}`));
  await fireEvent.press(screen.getByTestId(`swap-open-${slot}`));
  return sheet(slot);
}
/** What the outbox will send for the gym's equipment (an edit before the create is sent joins it). */
const sentEquipment = (g: GymRow) =>
  listOps(db)
    .filter((o) => o.entity === 'gyms' && o.clientId === g.clientId && o.payload && 'equipment' in o.payload)
    .at(-1)?.payload?.equipment;

describe('the options', () => {
  it("are the slot's candidates the snapshot allows, minus the current one, in library order", async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('shoulder-press');
    // The slot's own swaps first, in library order; the lift library's group after them (its own test below)
    const ids = within(s)
      .getAllByTestId(/^swap-shoulder-press-/)
      .map((o) => o.props.testID)
      .filter((id: string) => !id.includes('-lib-'));
    expect(ids).toEqual(['swap-shoulder-press-db-shoulder-press', 'swap-shoulder-press-high-incline-db-press', 'swap-shoulder-press-standing-db-press']);
  });

  it('each option shows its name and "Needs: {equipment}", with no picture box', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    const option = within(s).getByTestId('swap-leg-press-goblet-squat');
    expect(within(option).getByText('Goblet squat to a bench')).toBeOnTheScreen();
    // And what its weight means (1.9.1): one dumbbell, held at the chest
    expect(within(option).getByText('Needs: one dumbbell + bench · dumbbell')).toBeOnTheScreen();
    expect(option.props.accessibilityLabel).toBe('Goblet squat to a bench, Needs: one dumbbell + bench · dumbbell');
    expect(within(option).queryByTestId('swap-image-goblet-squat', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Instead of Leg press')).toBeOnTheScreen();
  });
});

describe('Busy right now', () => {
  it('is the default reason', async () => {
    await openDay();
    const s = await openSwap('leg-press');
    expect(within(s).getByTestId('swap-reason-busy').props.accessibilityState).toMatchObject({ selected: true });
    expect(within(s).getByTestId('swap-reason-missing').props.accessibilityState).toMatchObject({ selected: false });
    expect(within(s).getByText('Busy right now')).toBeOnTheScreen();
    expect(within(s).getByText('Not at this gym')).toBeOnTheScreen();
  });

  it("adds the current exercise to the session's busy list and takes the tapped option", async () => {
    await openDay();
    await openSwap('leg-press');
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    expect(screen.queryByTestId('swap-sheet-leg-press')).toBeNull();
    await expand('leg-press');
    expect(screen.getByTestId('name-leg-press')).toHaveTextContent('Goblet squat to a bench');
    expect(loadDraft()).toMatchObject({ busy: ['leg-press'] });
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ exercise: 'goblet-squat', status: 'swap' });
  });

  it('busy is session-only: the next session at this gym starts with busy []', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    expect(loadDraft()?.busy).toEqual(['chest-press']);
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await finishAndSave();
    await fireEvent.press(await screen.findByTestId('session-review-done'));
    expect(screen).toHavePathname('/move');
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()).toMatchObject({ sequenceNo: 2, busy: [] });
  });

  it('the swap is remembered through swapId: the next session at this gym picks it via lastUsed', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await finishAndSave();
    await fireEvent.press(await screen.findByTestId('session-review-done'));
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()?.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'lastUsed' });
    await expand('chest-press');
    expect(screen.getByTestId('name-chest-press')).toHaveTextContent('Dumbbell bench press');
  });
});

describe('Not at this gym', () => {
  it('asks "Remove {family} from {gym}?"; Remove edits the gym and this session\'s snapshot', async () => {
    const g = addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    expect(within(s).getByText('Remove leg press machine from Downtown?')).toBeOnTheScreen();
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    expect(findGym(db, g.clientId)!.equipment).not.toHaveProperty('leg-press');
    expect(sentEquipment(g)).not.toHaveProperty('leg-press');
    expect(sentEquipment(g)).toHaveProperty('chest-press');
    const d = loadDraft()!;
    expect(d.equipment).not.toHaveProperty('leg-press');
    expect(d.exercises['leg-press']).toMatchObject({ exercise: 'goblet-squat' });
    // Not busy: the machine just isn't here.
    expect(d.busy).toEqual([]);
    expect(screen.queryByTestId('swap-sheet-leg-press')).toBeNull();
  });

  it('Remove re-selects later slots that needed that family and leaves logged slots alone', async () => {
    const g = addGym('Hotel', { preset: 'hotel', isDefault: true });
    await openDay();
    expect(loadDraft()?.exercises['seated-row'].exercise).toBe('db-row');
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    const s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByTestId('swap-family-dumbbells'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    const d = loadDraft()!;
    expect(d.exercises['leg-press'].exercise).toBe('goblet-squat');
    expect(d.exercises['chest-press'].exercise).toBe('incline-pushup');
    expect(d.exercises['seated-row']).toMatchObject({ exercise: null, status: 'skip' });
    expect(screen.getByTestId('skipped-seated-row')).toBeOnTheScreen();
    expect(findGym(db, g.clientId)!.equipment).toEqual({ ...PRESETS.hotel, dumbbells: undefined });
  });

  it('with two needed families asks which one isn\'t here', async () => {
    addGym('Hotel', { preset: 'hotel', isDefault: true });
    await openDay();
    const s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    expect(within(s).getByText("Which one isn't here?")).toBeOnTheScreen();
    expect(within(s).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(within(s).getByTestId('swap-family-dumbbells')).toHaveTextContent(/Dumbbells$/);
    await fireEvent.press(within(s).getByTestId('swap-family-bench'));
    expect(within(s).getByText('Remove weight bench from Hotel?')).toBeOnTheScreen();
    expect(within(s).getByTestId('swap-family-bench').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('Keep changes nothing on the gym', async () => {
    const g = addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Keep' }));
    expect(within(s).queryByText('Remove leg press machine from Downtown?')).toBeNull();
    expect(findGym(db, g.clientId)!.equipment).toEqual(PRESETS['big-box']);
    expect(loadDraft()!.equipment).toEqual(PRESETS['big-box']);
    expect(sentEquipment(g)).toEqual(PRESETS['big-box']);
    // A swap after Keep is a plain swap: nothing joins the busy list.
    await fireEvent.press(within(s).getByTestId('swap-leg-press-box-squat-bw'));
    expect(loadDraft()).toMatchObject({ busy: [], exercises: { 'leg-press': { exercise: 'box-squat-bw' } } });
  });

  it('with zero gyms, Not at this gym offers equip.notHere.addGym and opens Add with the edit applied', async () => {
    await openDay();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    expect(within(s).queryByRole('button', { name: 'Remove' })).toBeNull();
    await fireEvent.press(within(s).getByRole('button', { name: 'Set up your gym so Nokaru remembers this.' }));
    expect(screen).toHavePathname('/settings/gyms/add');
    expect(useAddGymDraft.getState().equipment).not.toHaveProperty('leg-press');
    expect(useAddGymDraft.getState().equipment).toHaveProperty('chest-press');
    // This session takes it too.
    expect(loadDraft()?.equipment).not.toHaveProperty('leg-press');
    expect(useGymPickerReturn.getState().host).toBe('session');
  });

  it('the removal toast reads "Updated {gym}."', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    expect(screen.getByTestId('toast')).toHaveTextContent('Updated Downtown.');
  });
});

describe('no options left', () => {
  it('shows lift.swap.none with Skip and Wait', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    expect(within(s).getByText('Nothing else free here right now. Skip this one for today.')).toBeOnTheScreen();
    expect(within(s).getByRole('button', { name: 'Skip' })).toBeOnTheScreen();
    expect(within(s).getByRole('button', { name: 'Wait' })).toBeOnTheScreen();
    expect(within(s).queryAllByTestId(/^swap-leg-press-/)).toEqual([]);
  });

  it("Skip marks the slot skipped for this session only, and it isn't counted", async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openDay();
    // The estimate is the plan preview's (estimateMinutes): a skipped lift takes its minutes off.
    const before = estimateMinutes(loadDraft()!);
    expect(screen.getByText(`~${before} min · 3 lifts`)).toBeOnTheScreen();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByRole('button', { name: 'Skip' }));
    expect(screen.getByText(`~${estimateMinutes(loadDraft()!)} min · 2 lifts`)).toBeOnTheScreen();
    expect(estimateMinutes(loadDraft()!)).toBeLessThanOrEqual(before);
    expect(screen.getByTestId('skipped-leg-press')).toBeOnTheScreen();
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ skippedForSession: true, sets: [] });
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await finishAndSave();
    // The review lists the 4 slots with nothing done here (3 not possible at home, and the skipped one)
    await screen.findByTestId('session-review');
    expect(screen.queryAllByTestId(/^review-skipped-/)).toHaveLength(4);
    expect(screen.getByTestId('review-skipped-leg-press')).toHaveTextContent(/Skipped$/);
    await fireEvent.press(screen.getByTestId('session-review-done'));
    // For this session only: the next one does the box squat again.
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ exercise: 'box-squat-bw' });
    expect(loadDraft()?.exercises['leg-press'].skippedForSession).toBeUndefined();
  });

  it('Wait keeps the row open and the busy list unchanged; finishing without it counts its sets as left', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openDay();
    const before = setsLeft(loadDraft()!);
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByRole('button', { name: 'Wait' }));
    expect(screen.queryByTestId('swap-sheet-leg-press')).toBeNull();
    expect(screen.getByTestId('machine-leg-press')).toBeOnTheScreen();
    expect(loadDraft()).toMatchObject({ busy: [], exercises: { 'leg-press': { exercise: 'box-squat-bw' } } });
    expect(setsLeft(loadDraft()!)).toBe(before);
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(within(screen.getByTestId('finish-confirm-panel')).getByText(`${before} sets left. End workout anyway?`)).toBeOnTheScreen();
  });
});

describe('layout', () => {
  it('cover: a bottom sheet; 752: a side sheet over the right pane with the slot list visible', async () => {
    await openDay();
    await openSwap('leg-press');
    const cover = StyleSheet.flatten(screen.getByTestId('swap-sheet-leg-press-panel').props.style);
    expect(cover).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
    await act(async () => setDims({ width: 752, height: 835 }));
    const inner = StyleSheet.flatten(screen.getByTestId('swap-sheet-leg-press-panel').props.style);
    expect(inner).toMatchObject({ position: 'absolute', right: 0, top: 0, bottom: 0, width: 360 });
    expect(inner.left).toBeUndefined();
    // The slots stay on the screen beside it, but a screen reader stays in the sheet (no native
    // Modal, so the gym day behind it is hidden from accessibility while it's open).
    const hidden = { includeHiddenElements: true };
    expect(screen.getByTestId('machine-chest-press', hidden)).toBeOnTheScreen();
    expect(screen.getByTestId('machine-leg-press', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('machine-chest-press')).toBeNull();
    expect(screen.getByTestId('sheet-root-content', hidden).props.importantForAccessibility).toBe('no-hide-descendants');
    expect(within(screen.getByTestId('swap-sheet-leg-press-panel')).getAllByRole('button').length).toBeGreaterThan(0);
  });

  it("the sheet's targets are at least 56 dp (gym mode)", async () => {
    addGym('Hotel', { preset: 'hotel', isDefault: true });
    setDims({ width: 360, fontScale: 2 });
    await openDay();
    const s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByTestId('swap-family-dumbbells'));
    const targets = within(s).getAllByRole('button');
    expect(targets.length).toBeGreaterThanOrEqual(7);
    for (const b of targets) {
      const st = StyleSheet.flatten(typeof b.props.style === 'function' ? b.props.style({ pressed: false }) : b.props.style);
      expect(st.height).toBeUndefined();
      expect(st.minHeight as number).toBeGreaterThanOrEqual(56);
    }
    for (const t of within(s).getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
  });
});

describe('review fixes: logged sets are never lost', () => {
  it('Skip is not offered once the slot has a logged set; logged sets are saved', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openDay();
    await expand('leg-press');
    await fireEvent.changeText(screen.getByTestId('weight-leg-press'), '25');
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-1'));
    const s = await openSwap('leg-press');
    expect(within(s).getByText("You've logged sets here. Finish this one, or do it later.")).toBeOnTheScreen();
    expect(within(s).queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(within(s).getByRole('button', { name: 'Wait' })).toBeOnTheScreen();
    expect(within(s).getByRole('button', { name: 'Do later' })).toBeOnTheScreen();
    await fireEvent.press(within(s).getByRole('button', { name: 'Wait' }));
    await finishAndSave();
    const [row] = listSessions(db, 1);
    const leg = row.sets.filter((x) => x.exerciseId === 'leg-press');
    expect(leg.find((x) => x.setIndex === 1)).toMatchObject({ done: true, weight: 25, swapId: 'box-squat-bw' });
  });

  it('a slot with a done set offers no swap through any path, and its sets save unchanged', async () => {
    addGym('Hotel', { preset: 'hotel', isDefault: true });
    await openDay();
    await expand('chest-press');
    await fireEvent.changeText(screen.getByTestId('weight-chest-press'), '40');
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    const before = loadDraft()!.exercises['chest-press'];
    // A busy reason on another slot doesn't touch it.
    let s = await openSwap('leg-press');
    await fireEvent.press(screen.getByTestId('swap-leg-press-box-squat-bw'));
    expect(loadDraft()!.exercises['chest-press']).toEqual(before);
    // The sheet: no reasons, no options.
    s = await openSwap('chest-press');
    expect(within(s).queryByTestId('swap-reason-busy')).toBeNull();
    expect(within(s).queryByTestId('swap-reason-missing')).toBeNull();
    expect(within(s).queryAllByTestId(/^swap-chest-press-/)).toEqual([]);
    await fireEvent.press(within(s).getByRole('button', { name: 'Wait' }));
    // Not here from another slot removes its family: the logged slot stays on what was done.
    s = await openSwap('seated-row');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByTestId('swap-family-dumbbells'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    expect(loadDraft()!.equipment).not.toHaveProperty('dumbbells');
    expect(loadDraft()!.exercises['chest-press']).toEqual(before);
    // The gym is locked after a set (gym density G; on this visit the chip stays where it was, read-only).
    await fireEvent.press(screen.getByTestId('gym-chip'));
    expect(screen.getByTestId('gym-locked-hint')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-picker-panel')).toBeNull();
    expect(loadDraft()!.exercises['chest-press']).toEqual(before);
    await expand('chest-press');
    expect(screen.getByTestId('weight-chest-press').props.value).toBe('40');
    await finishAndSave();
    const chest = listSessions(db, 1)[0].sets.filter((x) => x.exerciseId === 'chest-press');
    expect(chest.every((x) => x.swapId === 'db-bench')).toBe(true);
    // Its working sets keep the lift's weight; its warm-ups (the first lift's, warm-up ramp) have
    // their own: 50% and 75% of 40 lb (30 is two 5 lb steps above 20, so the ramp applies).
    expect(chest.filter((x) => !x.warmup).every((x) => x.weight === 40)).toBe(true);
    expect(chest.filter((x) => x.warmup).map((x) => x.weight)).toEqual([20, 30]);
    expect(chest.some((x) => x.done)).toBe(true);
  });

  it('two Removes in one visit leave both families absent, in the row and in the sent op', async () => {
    const g = addGym('Hotel', { preset: 'hotel', isDefault: true });
    await openDay();
    let s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByTestId('swap-family-bench'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    s = await openSwap('shoulder-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    for (const eq of [findGym(db, g.clientId)!.equipment, sentEquipment(g), loadDraft()!.equipment]) {
      expect(eq).not.toHaveProperty('bench');
      expect(eq).not.toHaveProperty('dumbbells');
      expect(eq).toHaveProperty('treadmill');
    }
  });

  it("a gym that can't be saved: this session still takes the edit, and the toast says it wasn't saved", async () => {
    const g = addGym('Hotel', { preset: 'hotel', isDefault: true });
    // A stored value the shared schema refuses (an unknown family is accepted on purpose, brief
    // §6.5, so an out-of-range incline stands in): the update op can't be validated.
    db.update(gyms)
      .set({ equipment: { ...PRESETS.hotel, treadmill: { maxInclinePct: 99 } } as GymRow['equipment'] })
      .where(eq(gyms.clientId, g.clientId))
      .run();
    await openDay();
    const s = await openSwap('seated-row');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByTestId('swap-family-dumbbells'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    expect(screen.getByTestId('toast')).toHaveTextContent(/^Couldn't save that\./);
    expect(screen.queryByText('Updated Hotel.')).toBeNull();
    expect(findGym(db, g.clientId)!.equipment).toHaveProperty('dumbbells');
    expect(loadDraft()!.equipment).not.toHaveProperty('dumbbells');
  });

  it('Remove when the gym already lacks the family: no write and no toast', async () => {
    const g = addGym('Downtown', { isDefault: true });
    await openDay();
    // Edited elsewhere mid-session: the frozen snapshot still has the leg press.
    const { ['leg-press']: _gone, ...rest } = PRESETS['big-box'] as Record<string, unknown>;
    updateGym(db, g.clientId, { equipment: rest as GymRow['equipment'] });
    const opsBefore = listOps(db).length;
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByTestId('swap-reason-missing'));
    await fireEvent.press(within(s).getByRole('button', { name: 'Remove' }));
    expect(listOps(db).length).toBe(opsBefore);
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(loadDraft()!.equipment).not.toHaveProperty('leg-press');
    expect(loadDraft()!.exercises['leg-press'].exercise).toBe('goblet-squat');
  });
});

describe('QA polish from #70: "Next:" names the swapped exercise', () => {
  const notifications = () => jest.requireMock('expo-notifications') as { scheduleNotificationAsync: jest.Mock };
  /** The body of the latest "Rest done" notification scheduled. */
  async function lastNotificationBody() {
    for (let i = 0; i < 5; i++) await act(async () => undefined);
    const calls = notifications().scheduleNotificationAsync.mock.calls;
    return (calls.at(-1)?.[0] as { content: { body: string } } | undefined)?.content.body;
  }
  const restPanel = () => screen.getByTestId('rest-panel');
  /** Ticks every set of `slot`, the last one starting the rest before the next slot. */
  async function finishSlot(slot: string) {
    await expand(slot);
    const toggles = screen.getAllByTestId(new RegExp(`^toggle-${slot}-\\d+$`));
    for (const t of toggles) await fireEvent.press(t);
  }

  beforeEach(() => notifications().scheduleNotificationAsync.mockClear());

  it('the rest after the last set of a slot names the next slot by its swap, in the panel and the notification', async () => {
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    await finishSlot('leg-press');
    expect(within(restPanel()).getByText(/Next: Dumbbell bench press$/)).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe('Next: Dumbbell bench press');
  });

  it('a rest within a swapped slot names that swap, not the machine', async () => {
    await openDay();
    await openSwap('leg-press');
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(within(restPanel()).getByText(/Next: Goblet squat to a bench$/)).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe('Next: Goblet squat to a bench');
  });

  it('swapping the next slot during the rest updates the panel and reschedules the notification', async () => {
    await openDay();
    await finishSlot('leg-press');
    expect(within(restPanel()).getByText(/Next: Chest press$/)).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe('Next: Chest press');
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    expect(within(restPanel()).getByText(/Next: Dumbbell bench press$/)).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe('Next: Dumbbell bench press');
    expect(loadDraft()?.rest?.nextLabel).toBe('Dumbbell bench press');
  });

  /** The name the logger shows for `slot` (its swap when swapped), from the draft (the slot may be a collapsed row). */
  const nameOf = (slot: string) => slotName(loadDraft()!, slot as SlotId);

  it('Skip of the next slot during the rest moves "Next:" on to the slot after it (review M2)', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    await openDay();
    await finishSlot('leg-press');
    expect(within(restPanel()).getByText(new RegExp(`Next: ${nameOf('chest-press')}$`))).toBeOnTheScreen();
    const after = nameOf('seated-leg-curl');
    const s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByRole('button', { name: 'Skip' }));
    expect(within(restPanel()).getByText(new RegExp(`Next: ${after}$`))).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe(`Next: ${after}`);
  });

  it('Do later of the next slot during the rest moves "Next:" on to the slot after it (review M2)', async () => {
    await openDay();
    await finishSlot('leg-press');
    expect(within(restPanel()).getByText(/Next: Chest press$/)).toBeOnTheScreen();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-later'));
    expect(within(restPanel()).getByText(new RegExp(`Next: ${nameOf('seated-row')}$`))).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe(`Next: ${nameOf('seated-row')}`);
  });

  it('Do later of the slot being rested on (sets logged) names the slot after it (review M2)', async () => {
    await openDay();
    await expand('leg-press');
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(within(restPanel()).getByText(/Next: Leg press$/)).toBeOnTheScreen();
    await openSwap('leg-press');
    await fireEvent.press(screen.getByTestId('swap-later'));
    expect(loadDraft()?.order?.at(-1)).toBe('leg-press');
    expect(within(restPanel()).getByText(/Next: Chest press$/)).toBeOnTheScreen();
    expect(await lastNotificationBody()).toBe('Next: Chest press');
  });
});

// Owner feedback 2026-12-16: one set of seated leg curls, one lying, within the one slot.
describe('mixed variants on the card', () => {
  const SLOT = 'seated-leg-curl';
  const workingRows = () =>
    loadDraft()!
      .exercises[SLOT].sets.map((s, i) => [s, i] as const)
      .filter(([s]) => !s.warmup)
      .map(([, i]) => i);

  it('after a set is done, the next set offers the slot variants; Lying is logged as lying, and the review names both', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    await expand(SLOT);
    const [r1] = workingRows();
    // Before any set: no choice yet
    expect(screen.queryByTestId(`variants-${SLOT}-${r1}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r1}`));
    await expand(SLOT);
    // Week 1 has one working set here: a second one with "+ set"
    if (workingRows().length < 2) await fireEvent.press(screen.getByTestId(`add-set-${SLOT}`));
    const r2 = workingRows()[1];
    const group = screen.getByTestId(`variants-${SLOT}-${r2}`);
    // The last variant used is chosen; each choice is a 56 dp radio
    expect(within(group).getByRole('radio', { name: 'Seated leg curl' })).toHaveProp('accessibilityState', { checked: true });
    const lying = within(group).getByTestId(`variant-${SLOT}-${r2}-lying-leg-curl`);
    expect(StyleSheet.flatten(lying.props.style).minHeight).toBeGreaterThanOrEqual(56);
    const leftBefore = setsLeft(loadDraft()!);
    await fireEvent.press(lying);
    expect(loadDraft()!.exercises[SLOT].sets[r2].variant).toBe('lying-leg-curl');
    // Choosing never changes the count
    expect(setsLeft(loadDraft()!)).toBe(leftBefore);
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r2}`));
    await expand(SLOT);
    expect(screen.getByTestId(`set-variant-${SLOT}-${r2}`)).toHaveTextContent('Lying leg curl');
    await finishAndSave();
    const sets = listSessions(db)[0].sets.filter((s) => s.exerciseId === SLOT && s.done && !s.warmup);
    expect(sets.map((s) => s.swapId ?? s.exerciseId)).toEqual(['seated-leg-curl', 'lying-leg-curl']);
    expect(await screen.findByText('Seated leg curl + Lying leg curl')).toBeOnTheScreen();
  });

  it('a set with no variant of its own after a lying set is done as lying: the card shows it and the tap logs it', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    await expand(SLOT);
    const [r1] = workingRows();
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r1}`));
    await expand(SLOT);
    if (workingRows().length < 2) await fireEvent.press(screen.getByTestId(`add-set-${SLOT}`));
    const r2 = workingRows()[1];
    await fireEvent.press(screen.getByTestId(`variant-${SLOT}-${r2}-lying-leg-curl`));
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r2}`));
    await expand(SLOT);
    // Set 1 unticked: undone, no variant of its own, after a lying set
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r1}`));
    await expand(SLOT);
    expect(loadDraft()!.exercises[SLOT].sets[r1]).toMatchObject({ done: false });
    expect(loadDraft()!.exercises[SLOT].sets[r1].variant).toBeUndefined();
    expect(within(screen.getByTestId(`variants-${SLOT}-${r1}`)).getByRole('radio', { name: 'Lying leg curl' })).toHaveProp('accessibilityState', { checked: true });
    await fireEvent.press(screen.getByTestId(`toggle-${SLOT}-${r1}`));
    expect(loadDraft()!.exercises[SLOT].sets[r1]).toMatchObject({ done: true, variant: 'lying-leg-curl' });
  });
});

// The PM, 2026-12-16 (owner at the gym): Chest press couldn't be swapped for a barbell bench press.
// After the slot's own swaps, the sheet offers catalogue lifts for the same movement and body area.
describe('swaps from the lift library', () => {
  const BENCH = 'swap-chest-press-lib-barbell-bench-press';
  const withBarbell = (safeties: boolean) => ({ ...PRESETS['big-box'], barbell: {}, rack: { safeties } }) as never;

  it('a gym without a barbell and rack lists no barbell bench, but other chest presses from the library', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('chest-press');
    expect(within(s).queryByTestId(BENCH)).toBeNull();
    expect(within(s).getByTestId('swap-library')).toBeOnTheScreen();
    // Same movement and body area only: no rear-shoulder pulls under a row, no shoulder presses here
    expect(within(s).queryByTestId('swap-chest-press-lib-face-pull')).toBeNull();
  });

  it('with a barbell and a rack it lists Bench press (barbell); a rack not known to catch the bar asks first, and Yes swaps it in', async () => {
    const g = addGym('Downtown', { isDefault: true, equipment: withBarbell(false) });
    await openDay();
    let s = await openSwap('chest-press');
    await fireEvent.press(within(s).getByTestId(BENCH));
    // The rack question (the lift picker's), not a swap yet
    expect(screen.getByTestId('swap-safeties')).toBeOnTheScreen();
    expect(loadDraft()!.exercises['chest-press'].exercise).toBe('chest-press');
    // No: back to the list, nothing taken
    await fireEvent.press(screen.getByTestId('swap-safeties-no'));
    s = sheet('chest-press');
    expect(within(s).getByTestId(BENCH)).toBeOnTheScreen();
    expect(loadDraft()!.exercises['chest-press'].exercise).toBe('chest-press');
    // Yes: swapped in, and the rack is marked as catching the bar for the gym and this session
    await fireEvent.press(within(s).getByTestId(BENCH));
    await fireEvent.press(screen.getByTestId('swap-safeties-yes'));
    const d = loadDraft()!;
    expect(d.exercises['chest-press']).toMatchObject({ exercise: 'barbell-bench-press', status: 'swap' });
    expect(slotName(d, 'chest-press')).toBe('Bench press (barbell)');
    expect((d.equipment as { rack?: { safeties?: boolean } }).rack?.safeties).toBe(true);
    expect((findGym(db, g.clientId)!.equipment as { rack?: { safeties?: boolean } }).rack?.safeties).toBe(true);
  });

  // QA 2 on #816: a library row says what its weight means too, on screen and spoken
  // QA 2 on #1193: it names the bar as the card does
  it('a library row says what its weight means: barbell bench is "incl. 45 lb bar"', async () => {
    addGym('Downtown', { isDefault: true, equipment: withBarbell(true) });
    await openDay();
    const s = await openSwap('chest-press');
    const row = within(s).getByTestId(BENCH);
    expect(within(row).getByText(/ · incl\. 45 lb bar$/)).toBeOnTheScreen();
    expect(row.props.accessibilityLabel).toMatch(/^Bench press \(barbell\), Needs: .* · incl\. 45 lb bar$/);
  });

  // QA 2 on 1.9.1: with no history it started blank and +5 gave "5 lb with the bar"
  it('swapped in with no history it starts at the empty bar, and the card stepper never goes below it', async () => {
    addGym('Downtown', { isDefault: true, equipment: withBarbell(true) });
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId(BENCH));
    expect(loadDraft()!.exercises['chest-press']).toMatchObject({ exercise: 'barbell-bench-press', weightText: '45', unit: 'lb' });
    await expand('chest-press');
    await fireEvent.press(screen.getByLabelText('Bench press (barbell) weight down 5 pounds'));
    expect(loadDraft()!.exercises['chest-press'].weightText).toBe('45');
    await fireEvent.press(screen.getByLabelText('Bench press (barbell) weight up 5 pounds'));
    expect(loadDraft()!.exercises['chest-press'].weightText).toBe('50');
  });

  it('a rack known to catch the bar: picked at once; the slot keeps its sets, and re-picking the machine goes back', async () => {
    addGym('Downtown', { isDefault: true, equipment: withBarbell(true) });
    await openDay();
    const before = loadDraft()!.exercises['chest-press'].sets.length;
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId(BENCH));
    expect(screen.queryByTestId('swap-safeties')).toBeNull();
    expect(loadDraft()!.exercises['chest-press']).toMatchObject({ exercise: 'barbell-bench-press' });
    expect(loadDraft()!.exercises['chest-press'].sets).toHaveLength(before);
    // Busy right now (the default reason): the machine joins the busy list, as for any swap
    expect(loadDraft()!.busy).toEqual(['chest-press']);
    // The card names it
    await expand('chest-press');
    expect(screen.getAllByText('Bench press (barbell)').length).toBeGreaterThan(0);
    // Re-pick: the machine again
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-machine'));
    expect(loadDraft()!.exercises['chest-press']).toMatchObject({ exercise: 'chest-press', status: 'main' });
  });

  it('on a caution day its tier note comes first; Add it swaps it in, Pick another reopens the swap sheet', async () => {
    setReadiness({ tier: 'caution', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
    addGym('Downtown', { isDefault: true, equipment: withBarbell(true) });
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId(BENCH));
    expect(screen.getByTestId('tier-note-body')).toBeOnTheScreen();
    expect(loadDraft()!.exercises['chest-press'].exercise).toBe('chest-press');
    await fireEvent.press(screen.getByTestId('tier-note-other'));
    expect(sheet('chest-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(BENCH));
    await fireEvent.press(screen.getByTestId('tier-note-add'));
    expect(loadDraft()!.exercises['chest-press']).toMatchObject({ exercise: 'barbell-bench-press' });
  });

  it('saved as a swap of the chest press slot: its sets carry swapId barbell-bench-press', async () => {
    addGym('Downtown', { isDefault: true, equipment: withBarbell(true) });
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId(BENCH));
    await expand('chest-press');
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await finishAndSave();
    const sets = listSessions(db)[0].sets.filter((x) => x.exerciseId === 'chest-press' && !x.warmup);
    expect(sets.length).toBeGreaterThan(0);
    expect(sets.every((x) => x.swapId === 'barbell-bench-press')).toBe(true);
  });
});
