/**
 * Add a gym, screen 1 (task D3; phase 2 brief §1.3, §2.1): a name, the five preset cards
 * and the default switch. Save is a local row plus one outbox op, then back to where the
 * flow started.
 */
import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { PRESETS } from '@nokaru/shared';

import { ApiError } from '@/api/client';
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
import * as data from '@/features/gyms/data';
import { createGym, listGyms } from '@/features/gyms/data';
import { useAddGymDraft } from '@/state/addGymDraft';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));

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
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/add': AddGymRoute,
  'settings/gyms/[clientId]': GymDetailRoute,
};

const markPulled = () => db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  markPulled();
  useAddGymDraft.getState().reset();
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', ...over });
};
/** Opens My gyms, then Add from the list, so Back has somewhere to return to. */
async function openAdd() {
  await renderRouter(routes, { initialUrl: '/settings/gyms' });
  await pressAdd();
}
async function pressAdd() {
  const add = await screen.findByRole('button', { name: /^(Add a gym|Add your gym)$/ });
  await fireEvent.press(add);
  expect(await screen.findByRole('header', { name: 'Add a gym' })).toBeOnTheScreen();
}
const nameField = () => screen.getByLabelText('Name');
const saveButton = () => screen.getByRole('button', { name: 'Save' });
const defaultSwitch = () => screen.getByRole('switch', { name: /^Make this my default/ });
const presetCard = (label: string) => screen.getByRole('radio', { name: new RegExp(`^${label.replace('+', '\\+')},`) });

describe('Add a gym', () => {
  it('Save is disabled until the name has a non-space character, and a blank submit shows gyms.name.error', async () => {
    await openAdd();
    expect(nameField().props.placeholder).toBe('e.g. "Downtown" or "Hotel"');
    expect(saveButton()).toBeDisabled();
    await fireEvent.changeText(nameField(), '   ');
    expect(saveButton()).toBeDisabled();
    await fireEvent(nameField(), 'submitEditing');
    expect(await screen.findByText('Give it a name so you can tell it apart.')).toBeOnTheScreen();
    expect(listGyms(db)).toEqual([]);
    await fireEvent.changeText(nameField(), ' Downtown ');
    expect(saveButton()).toBeEnabled();
    // Typing a name clears the error.
    expect(screen.queryByText('Give it a name so you can tell it apart.')).toBeNull();
  });

  it('big-box is pre-selected; Make this my default is on for the first gym and off otherwise', async () => {
    await openAdd();
    expect(presetCard('Big-box gym').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getAllByRole('radio').filter((r) => r.props.accessibilityState?.checked)).toHaveLength(1);
    expect(defaultSwitch().props.accessibilityState).toMatchObject({ checked: true });
  });

  it('Make this my default is off when a gym already exists', async () => {
    addGym('Downtown');
    await openAdd();
    expect(defaultSwitch().props.accessibilityState).toMatchObject({ checked: false });
  });

  it('before the first gyms pull the switch starts off, and turns on when the pull completes if untouched', async () => {
    db.delete(syncState).run();
    await openAdd();
    expect(defaultSwitch().props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {
      markPulled();
    });
    await waitFor(() => expect(defaultSwitch().props.accessibilityState).toMatchObject({ checked: true }));
  });

  it('before the first gyms pull an untouched switch saves isDefault false; turning it on saves true', async () => {
    db.delete(syncState).run();
    await openAdd();
    await fireEvent.changeText(nameField(), 'Downtown');
    await fireEvent.press(saveButton());
    expect(listOps(db)[0].payload).toMatchObject({ name: 'Downtown', isDefault: false });

    await pressAdd();
    await fireEvent.changeText(nameField(), 'Hotel');
    await fireEvent.press(defaultSwitch());
    expect(defaultSwitch().props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(saveButton());
    expect(listGyms(db).find((g) => g.name === 'Hotel')?.isDefault).toBe(true);
  });

  it("the five preset cards show the brief's labels, descriptions and plan lines", async () => {
    await openAdd();
    expect(screen.getByText("What's there")).toBeOnTheScreen();
    const cards = screen.getAllByRole('radio');
    expect(cards.map((c) => c.props.accessibilityLabel)).toEqual([
      'Big-box gym, Machines, cables, dumbbells, cardio, All 6 lifts on their usual machines',
      'Hotel gym, Dumbbells, a flat bench, a bike or treadmill, All 6 lifts, using dumbbell versions',
      'Home: dumbbells, Dumbbells and an adjustable bench, All 6 lifts, using dumbbell versions',
      'Bodyweight only, Floor and a sturdy chair or wall, 3 of 6 lifts; the rest are skipped',
      'Bodyweight + bands, Resistance bands with a door anchor, All 6 lifts, using bodyweight and bands',
    ]);
    const hotel = presetCard('Hotel gym');
    expect(within(hotel).getByText('Hotel gym')).toBeOnTheScreen();
    expect(within(hotel).getByText('Dumbbells, a flat bench, a bike or treadmill')).toBeOnTheScreen();
    expect(within(hotel).getByText('All 6 lifts, using dumbbell versions')).toBeOnTheScreen();
    await fireEvent.press(hotel);
    expect(presetCard('Hotel gym').props.accessibilityState).toMatchObject({ checked: true });
    expect(presetCard('Big-box gym').props.accessibilityState).toMatchObject({ checked: false });
  });

  it('Save writes name, preset, PRESETS[preset] and isDefault, then returns to where the flow started', async () => {
    addGym('Downtown');
    await openAdd();
    await fireEvent.changeText(nameField(), '  Hotel by the station ');
    await fireEvent.press(presetCard('Hotel gym'));
    await fireEvent.press(saveButton());
    const saved = listGyms(db).find((g) => g.name === 'Hotel by the station')!;
    expect(saved).toMatchObject({ preset: 'hotel', equipment: PRESETS.hotel, isDefault: false });
    // Back on the list it was opened from.
    expect(await screen.findByRole('header', { name: 'My gyms' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/settings/gyms');
    // The form starts fresh next time.
    expect(useAddGymDraft.getState()).toMatchObject({ name: '', preset: 'big-box', isDefault: null });
  });

  it('Save works offline: the row shows in the list at once and one create waits in the outbox', async () => {
    await openAdd();
    await fireEvent.changeText(nameField(), 'Downtown');
    await fireEvent.press(saveButton());
    const row = await screen.findByRole('button', { name: 'Downtown, default, Big-box gym' });
    expect(row).toBeOnTheScreen();
    const ops = listOps(db);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'gyms', op: 'create', status: 'pending' });
    expect(ops[0].payload).toMatchObject({ name: 'Downtown', preset: 'big-box', equipment: PRESETS['big-box'], isDefault: true });
  });

  it('a 400 after local checks keeps the form and shows gyms.saveFailed', async () => {
    await openAdd();
    jest.spyOn(data, 'createGym').mockImplementation(() => {
      throw new ApiError('invalid', { message: 'bad', issues: [{ code: 'custom', path: ['name'], message: 'bad' }] });
    });
    await fireEvent.changeText(nameField(), 'Downtown');
    await fireEvent.press(saveButton());
    expect(await screen.findByText("Couldn't save that. Check the highlighted field and try again.")).toBeOnTheScreen();
    expect(nameField().props.value).toBe('Downtown');
    // The name field is the highlighted one.
    expect(nameField().props.accessibilityHint).toBe("Couldn't save that. Check the highlighted field and try again.");
    expect(screen.getByRole('header', { name: 'Add a gym' })).toBeOnTheScreen();
    expect(listGyms(db)).toEqual([]);
  });

  it('at 20 live gyms the add screen says gyms.limit and Save stays off', async () => {
    for (let i = 0; i < 20; i++) addGym(`Gym ${i}`);
    await renderRouter(routes, { initialUrl: '/settings/gyms/add' });
    expect(await screen.findByText("You've reached 20 gyms. Delete one to add another.")).toBeOnTheScreen();
    await fireEvent.changeText(nameField(), 'One more');
    expect(saveButton()).toBeDisabled();
  });

  it('the add screen has no hours, membership, check-in or location fields', async () => {
    await openAdd();
    expect(screen.getAllByLabelText(/./).filter((n) => n.props.onChangeText)).toHaveLength(1);
    for (const word of [/hours/i, /membership/i, /check.?in/i, /location/i, /cost/i, /renew/i, /notes/i]) {
      expect(screen.queryByText(word)).toBeNull();
    }
  });

  // E2: at 752 Add is one two-column screen (brief §5), so the list pane steps aside.
  it('at 752 it is its own two-column screen, and keeps its state across an unfold', async () => {
    addGym('Downtown');
    await openAdd();
    await fireEvent.changeText(nameField(), 'Hotel');
    await fireEvent.press(presetCard('Hotel gym'));
    await act(async () => setDims({ width: 752, height: 835 }));
    expect(await screen.findByTestId('equipment-checklist')).toBeOnTheScreen();
    expect(screen.queryByTestId('gyms-list-pane')).toBeNull();
    expect(nameField().props.value).toBe('Hotel');
    expect(presetCard('Hotel gym').props.accessibilityState).toMatchObject({ checked: true });
  });

  it('renders without clipping at 360 dp and fontScale 2', async () => {
    setDims({ width: 360, fontScale: 2 });
    await openAdd();
    for (const card of screen.getAllByRole('radio')) {
      const style = StyleSheet.flatten(card.props.style);
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      for (const t of within(card).getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
    }
    expect(StyleSheet.flatten(defaultSwitch().props.style).minHeight).toBeGreaterThanOrEqual(48);
    expect(saveButton()).toBeOnTheScreen();
  });
});
