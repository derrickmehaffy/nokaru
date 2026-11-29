/**
 * H1: the swap sheet with reasons (brief §3.3, §5): the options this gym can do, Busy
 * (session-only), Not at this gym (Remove edits the gym and this session's snapshot),
 * no options left (Skip, Wait), and the cover/inner layouts. Through the real routes.
 */
import { Alert, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { PRESETS } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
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
import { createGym, findGym } from '@/features/gyms/data';
import { useGymsNotice } from '@/features/gyms/notice';
import type { GymRow } from '@/features/gyms/schema';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useGymChoice } from '@/state/gymChoice';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft, setsLeft } from '../draft';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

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
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/move': Move,
  'gym/day': GymDayRoute,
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


const finishOnConfirm = () =>
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Finish')?.onPress?.());

async function openDay() {
  await renderRouter(routes, { initialUrl: '/move' });
  await fireEvent.press(screen.getByTestId('move-start'));
  expect(screen).toHavePathname('/gym/day');
}
const sheet = (slot: string) => screen.getByTestId(`swap-sheet-${slot}`);
async function openSwap(slot: string) {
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
    const ids = within(s).getAllByTestId(/^swap-shoulder-press-/).map((o) => o.props.testID);
    expect(ids).toEqual(['swap-shoulder-press-db-shoulder-press', 'swap-shoulder-press-high-incline-db-press', 'swap-shoulder-press-standing-db-press']);
  });

  it('each option shows its name, "Needs: {equipment}" and an image placeholder', async () => {
    addGym('Downtown', { isDefault: true });
    await openDay();
    const s = await openSwap('leg-press');
    const option = within(s).getByTestId('swap-leg-press-goblet-squat');
    expect(within(option).getByText('Goblet squat to a bench')).toBeOnTheScreen();
    expect(within(option).getByText('Needs: one dumbbell + bench')).toBeOnTheScreen();
    expect(within(option).getByTestId('swap-image-goblet-squat-placeholder', { includeHiddenElements: true })).toBeTruthy();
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
    expect(screen.getByTestId('name-leg-press')).toHaveTextContent('Goblet squat to a bench');
    expect(loadDraft()).toMatchObject({ busy: ['leg-press'] });
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ exercise: 'goblet-squat', status: 'swap' });
  });

  it('busy is session-only: the next session at this gym starts with busy []', async () => {
    addGym('Downtown', { isDefault: true });
    finishOnConfirm();
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    expect(loadDraft()?.busy).toEqual(['chest-press']);
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await fireEvent.press(screen.getByTestId('finish-save'));
    await fireEvent.press(screen.getByTestId('summary-done'));
    expect(screen).toHavePathname('/move');
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()).toMatchObject({ sequenceNo: 2, busy: [] });
  });

  it('the swap is remembered through swapId: the next session at this gym picks it via lastUsed', async () => {
    addGym('Downtown', { isDefault: true });
    finishOnConfirm();
    await openDay();
    await openSwap('chest-press');
    await fireEvent.press(screen.getByTestId('swap-chest-press-db-bench'));
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await fireEvent.press(screen.getByTestId('finish-save'));
    await fireEvent.press(screen.getByTestId('summary-done'));
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()?.exercises['chest-press']).toMatchObject({ exercise: 'db-bench', status: 'lastUsed' });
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
    finishOnConfirm();
    await openDay();
    expect(screen.getByText('Full body · ~50 min · 3 lifts')).toBeOnTheScreen();
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('Full body · ~50 min · 2 lifts')).toBeOnTheScreen();
    expect(screen.getByTestId('skipped-leg-press')).toBeOnTheScreen();
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ skippedForSession: true, sets: [] });
    await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(screen.getByTestId('summary-skipped')).toHaveTextContent('4 lifts not possible here');
    await fireEvent.press(screen.getByTestId('summary-done'));
    // For this session only: the next one does the box squat again.
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()?.exercises['leg-press']).toMatchObject({ exercise: 'box-squat-bw' });
    expect(loadDraft()?.exercises['leg-press'].skippedForSession).toBeUndefined();
  });

  it('Wait keeps the row open and the busy list unchanged; finishing without it counts its sets as left', async () => {
    addGym('Home', { preset: 'bodyweight', isDefault: true });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openDay();
    const before = setsLeft(loadDraft()!);
    const s = await openSwap('leg-press');
    await fireEvent.press(within(s).getByRole('button', { name: 'Wait' }));
    expect(screen.queryByTestId('swap-sheet-leg-press')).toBeNull();
    expect(screen.getByTestId('machine-leg-press')).toBeOnTheScreen();
    expect(loadDraft()).toMatchObject({ busy: [], exercises: { 'leg-press': { exercise: 'box-squat-bw' } } });
    expect(setsLeft(loadDraft()!)).toBe(before);
    await fireEvent.press(screen.getByTestId('finish-save'));
    expect(alert.mock.calls[0][0]).toBe(`${before} sets left. Finish anyway?`);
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
    // The slots stay on the screen beside it.
    expect(screen.getByTestId('machine-chest-press')).toBeOnTheScreen();
    expect(screen.getByTestId('machine-leg-press')).toBeOnTheScreen();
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
