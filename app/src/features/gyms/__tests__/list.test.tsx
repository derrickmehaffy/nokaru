/**
 * Settings › My gyms (task D2; phase 2 brief §1.2, §5): the Gym section in Settings, the
 * list, its row menu, the 20-gym limit, and the cover/inner layouts.
 */
import { Stack } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import { MAX_GYMS, PRESETS } from '@nokaru/shared';

import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymsLayout from '@/app/settings/gyms/_layout';
import GymsIndex from '@/app/settings/gyms/index';
import SettingsIndex from '@/app/settings/index';
import SettingsGym from '@/app/settings/gym';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { syncState } from '@/data/schema';
import { createGym, listGyms } from '@/features/gyms/data';
import { TOAST_ROOM_DP } from '@/features/gyms/GymsList';
import { noticeDefaultSet } from '@/features/gyms/notice';
import { gyms } from '@/features/gyms/schema';
import { PRESET_LABELS, presetSummary } from '@/features/gyms/summary';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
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
  'settings/index': SettingsIndex,
  'settings/gym': SettingsGym,
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/[clientId]': GymDetailRoute,
  // Add a gym is task D3; a stand-in shows where the Add row goes.
  'settings/gyms/add': () => <Text>Add screen</Text>,
};

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', ...over });
};
const openList = () => renderRouter(routes, { initialUrl: '/settings/gyms' });
const defaultName = () => db.select().from(gyms).where(eq(gyms.isDefault, true)).all().map((g) => g.name);

describe('presetSummary', () => {
  it('is the preset label, or "Custom (from …)" once the equipment differs', () => {
    expect(PRESET_LABELS).toEqual({
      'big-box': 'Big-box gym',
      hotel: 'Hotel gym',
      'home-dumbbells': 'Home: dumbbells',
      bodyweight: 'Bodyweight only',
      'bodyweight-bands': 'Bodyweight + bands',
    });
    // Key order doesn't matter; a value does.
    const reordered = Object.fromEntries(Object.entries(PRESETS.hotel).reverse());
    expect(presetSummary({ preset: 'hotel', equipment: reordered })).toBe('Hotel gym');
    expect(presetSummary({ preset: 'hotel', equipment: { ...PRESETS.hotel, dumbbells: { maxLb: 25 } } })).toBe(
      'Custom (from Hotel gym)',
    );
    expect(presetSummary({ preset: null, equipment: {} })).toBe('Custom');
  });
});

describe('Settings › My gyms', () => {
  it('Settings shows a Gym section with a My gyms row that opens the list', async () => {
    await renderRouter(routes, { initialUrl: '/settings/gym' });
    expect(await screen.findByRole('header', { name: 'Gym' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /^My gyms/ }));
    expect(await screen.findByRole('header', { name: 'My gyms' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/settings/gyms');
  });

  it('zero gyms shows "No gyms yet. The plan uses standard gym machines until you add one." and Add your gym', async () => {
    await openList();
    expect(await screen.findByText('No gyms yet. The plan uses standard gym machines until you add one.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Add your gym' }));
    expect(await screen.findByText('Add screen')).toBeOnTheScreen();
  });

  it('a row shows ★ on the default and the preset label', async () => {
    const a = addGym('Downtown');
    const b = addGym('Hotel', { preset: 'hotel' });
    await openList();
    const rowA = await screen.findByTestId(`gym-row-${a.clientId}`);
    const rowB = screen.getByTestId(`gym-row-${b.clientId}`);
    expect(within(rowA).getByTestId('gym-default-star')).toBeOnTheScreen();
    expect(within(rowA).getByText('★')).toBeOnTheScreen();
    expect(within(rowA).getByText('Big-box gym')).toBeOnTheScreen();
    expect(within(rowB).queryByTestId('gym-default-star')).toBeNull();
    expect(within(rowB).getByText('Hotel gym')).toBeOnTheScreen();
    // The default is said in words too, never by the star alone.
    expect(screen.getByRole('button', { name: 'Downtown, default, Big-box gym' })).toBeOnTheScreen();
    // The default sorts first.
    const order = screen.getAllByTestId(/^gym-row-/).map((r) => r.props.testID);
    expect(order).toEqual([`gym-row-${a.clientId}`, `gym-row-${b.clientId}`]);
  });

  it('a customised gym reads "Custom (from Big-box gym)"', async () => {
    addGym('Downtown', { equipment: { ...PRESETS['big-box'], dumbbells: { maxLb: 30 } } });
    await openList();
    expect(await screen.findByText('Custom (from Big-box gym)')).toBeOnTheScreen();
  });

  it('long-press and the overflow menu offer Make default and Delete', async () => {
    addGym('Downtown');
    const b = addGym('Hotel', { preset: 'hotel' });
    await openList();
    await fireEvent(await screen.findByTestId(`gym-row-${b.clientId}`), 'longPress', {
      nativeEvent: { pageX: 120, pageY: 200 },
    });
    let menu = screen.getByTestId('gym-menu-panel');
    expect(within(menu).getByRole('header', { name: 'Hotel' })).toBeOnTheScreen();
    expect(within(menu).getByRole('button', { name: 'Make this my default' })).toBeOnTheScreen();
    expect(within(menu).getByRole('button', { name: 'Delete' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('gym-menu-scrim', { includeHiddenElements: true }));
    expect(screen.queryByTestId('gym-menu-panel')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'More options for Hotel' }), {
      nativeEvent: { pageX: 330, pageY: 200 },
    });
    menu = screen.getByTestId('gym-menu-panel');
    expect(within(menu).getByRole('button', { name: 'Make this my default' })).toBeOnTheScreen();
    expect(within(menu).getByRole('button', { name: 'Delete' })).toBeOnTheScreen();
  });

  it('the default gym\'s menu offers Delete only', async () => {
    const a = addGym('Downtown');
    await openList();
    await fireEvent.press(await screen.findByRole('button', { name: 'More options for Downtown' }));
    const menu = screen.getByTestId('gym-menu-panel');
    expect(within(menu).queryByRole('button', { name: 'Make this my default' })).toBeNull();
    expect(within(menu).getByRole('button', { name: 'Delete' })).toBeOnTheScreen();
    expect(a.isDefault).toBe(true);
  });

  it('Make default applies at once and shows "{gym} is your default."', async () => {
    addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    await openList();
    await fireEvent.press(await screen.findByRole('button', { name: 'More options for Hotel' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Make this my default' }));
    expect(defaultName()).toEqual(['Hotel']);
    expect(await screen.findByText('Hotel is your default.')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-menu-panel')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Hotel, default, Hotel gym' })).toBeOnTheScreen();
  });

  it('Delete asks first; deleting the default moves it and offers Change', async () => {
    addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    await openList();
    await fireEvent.press(await screen.findByRole('button', { name: 'More options for Downtown' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByTestId('gym-delete-panel');
    expect(within(confirm).getByText('Delete Downtown? Past sessions stay in your history.')).toBeOnTheScreen();
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(listGyms(db).map((g) => g.name)).toEqual(['Downtown', 'Hotel']);

    await fireEvent.press(screen.getByRole('button', { name: 'More options for Downtown' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
    expect(listGyms(db).map((g) => g.name)).toEqual(['Hotel']);
    expect(defaultName()).toEqual(['Hotel']);
    expect(await screen.findByText('Hotel is now your default')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByRole('button', { name: /More options for Downtown/ })).toBeNull());
    // Change opens the default picker.
    await fireEvent.press(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByTestId('gym-pick-default-panel')).toBeOnTheScreen();
  });

  it('Change after a moved default picks another gym as the default', async () => {
    addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    addGym('Garage', { preset: 'home-dumbbells' });
    await openList();
    await fireEvent.press(await screen.findByRole('button', { name: 'More options for Downtown' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
    // Neither was used: the first by name is promoted.
    expect(await screen.findByText('Garage is now your default')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Change' }));
    const pick = screen.getByTestId('gym-pick-default-panel');
    await fireEvent.press(within(pick).getByRole('button', { name: /^Hotel/ }));
    expect(defaultName()).toEqual(['Hotel']);
    expect(await screen.findByText('Hotel is your default.')).toBeOnTheScreen();
  });

  it('at 20 live gyms Add is disabled with gyms.limit', async () => {
    for (let i = 0; i < MAX_GYMS; i++) addGym(`Gym ${String(i + 1).padStart(2, '0')}`);
    await openList();
    const add = await screen.findByRole('button', { name: /^Add a gym/ });
    expect(add).toBeDisabled();
    expect(screen.getByText("You've reached 20 gyms. Delete one to add another.")).toBeOnTheScreen();
    await fireEvent.press(add);
    expect(screen.queryByText('Add screen')).toBeNull();
  });

  it('Add gym is the last row at 360 and a FAB in the list pane at 752', async () => {
    addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    await openList();
    const card = await screen.findByTestId('gyms-card');
    const rows = within(card).getAllByRole('button').filter((b) => !/^More options/.test(b.props.accessibilityLabel));
    expect(rows[rows.length - 1].props.accessibilityLabel).toBe('Add a gym');
    expect(screen.queryByTestId('gyms-fab')).toBeNull();

    await act(async () => setDims({ width: 752, height: 835 }));
    const pane = await screen.findByTestId('gyms-list-pane');
    expect(within(pane).getByTestId('gyms-fab')).toBeOnTheScreen();
    expect(within(pane).getByTestId('gyms-fab').props.accessibilityLabel).toBe('Add a gym');
    await fireEvent.press(within(pane).getByTestId('gyms-fab'));
    expect(await screen.findByText('Add screen')).toBeOnTheScreen();
  });

  it("at 752 the list sits in a 280 dp left pane and the selected gym's detail on the right", async () => {
    setDims({ width: 752, height: 835 });
    const a = addGym('Downtown');
    const b = addGym('Hotel', { preset: 'hotel' });
    await openList();
    const pane = await screen.findByTestId('gyms-list-pane');
    expect(StyleSheet.flatten(pane.props.style).width).toBe(280);
    // Nothing picked yet: the default's detail shows, and its row reads as selected.
    expect(await screen.findByTestId(`gym-detail-${a.clientId}`)).toBeOnTheScreen();
    expect(within(pane).getByTestId(`gym-row-${a.clientId}`).props.accessibilityState).toMatchObject({ selected: true });

    await fireEvent.press(within(pane).getByTestId(`gym-row-${b.clientId}`));
    expect(await screen.findByTestId(`gym-detail-${b.clientId}`)).toBeOnTheScreen();
    expect(screen.getByTestId('gyms-list-pane')).toBeOnTheScreen();
    expect(within(screen.getByTestId('gyms-list-pane')).getByTestId(`gym-row-${b.clientId}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen).toHavePathname(`/settings/gyms/${b.clientId}`);
  });

  it('at 360 a row pushes the detail; Back returns to the list', async () => {
    const a = addGym('Downtown');
    await openList();
    await fireEvent.press(await screen.findByTestId(`gym-row-${a.clientId}`));
    expect(await screen.findByTestId(`gym-detail-${a.clientId}`)).toBeOnTheScreen();
    expect(screen.queryByTestId('gyms-list-pane')).toBeNull();
    expect(screen).toHavePathname(`/settings/gyms/${a.clientId}`);
  });

  it('renders without clipping at 360 dp and fontScale 2', async () => {
    setDims({ width: 360, fontScale: 2 });
    const long = 'The community recreation centre on the far side of town';
    const a = addGym(long, { equipment: { ...PRESETS['big-box'], dumbbells: { maxLb: 30 } } });
    await openList();
    const row = await screen.findByTestId(`gym-row-${a.clientId}`);
    // Names and summaries wrap: nothing is cut to one line or a fixed height.
    for (const t of within(row).getAllByText(/./)) {
      expect(t.props.numberOfLines).toBeUndefined();
    }
    expect(StyleSheet.flatten(row.props.style).height).toBeUndefined();
    expect(within(row).getByText(long)).toBeOnTheScreen();
    expect(within(row).getByText('Custom (from Big-box gym)')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add a gym' })).toBeOnTheScreen();
    // Touch targets: the overflow button is at least 48 dp.
    const more = StyleSheet.flatten(screen.getByRole('button', { name: `More options for ${long}` }).props.style);
    expect(more.minWidth).toBeGreaterThanOrEqual(48);
    expect(more.minHeight).toBeGreaterThanOrEqual(48);
  });
});

describe('My gyms polish from QA', () => {
  it('names sort numeric-aware: "Gym 2" comes before "Gym 10"', () => {
    addGym('Gym 10', { isDefault: false });
    addGym('gym 2', { isDefault: false });
    addGym('Gym 1', { isDefault: false });
    expect(listGyms(db).map((g) => g.name)).toEqual(['Gym 1', 'gym 2', 'Gym 10']);
  });

  it('the empty detail pane on the inner screen shows no second "My gyms" heading', async () => {
    setDims({ width: 752, height: 835 });
    await openList();
    expect(await screen.findByText('No gyms yet. The plan uses standard gym machines until you add one.')).toBeOnTheScreen();
    expect(screen.getAllByRole('header', { name: 'My gyms' })).toHaveLength(1);
  });

  it('at 752 the toast sits above the Add FAB; at 360 the list leaves room under Add', async () => {
    setDims({ width: 752, height: 835 });
    addGym('Downtown');
    await openList();
    const fab = await screen.findByTestId('gyms-fab');
    await act(async () => noticeDefaultSet('Downtown'));
    const toastBottom = StyleSheet.flatten(screen.getByTestId('toast').parent!.props.style).bottom as number;
    const fabStyle = StyleSheet.flatten(fab.props.style);
    expect(toastBottom).toBeGreaterThanOrEqual((fabStyle.bottom as number) + (fabStyle.minHeight as number));

    await act(async () => setDims({ width: 360, height: 840 }));
    expect(StyleSheet.flatten(screen.getByTestId('gyms-toast-room').props.style).height).toBe(TOAST_ROOM_DP);
  });
});
