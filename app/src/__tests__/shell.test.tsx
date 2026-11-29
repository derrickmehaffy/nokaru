import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { renderRouter, screen, fireEvent, act, within } from 'expo-router/testing-library';

import TabsLayout from '@/app/(tabs)/_layout';
import Today from '@/app/(tabs)/index';
import Move from '@/app/(tabs)/move';
import Progress from '@/app/(tabs)/progress';
import Recipes from '@/app/(tabs)/recipes';
import Settings from '@/app/settings/index';
import { createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { ThemeProvider } from '@/theme/ThemeProvider';

// Today reads the local DB (a memory DB here) and watches the network.
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
setDbChangeSource(() => () => undefined);
const shellDb = createMemoryDb();

// The tests live outside src/app on purpose: every file under src/app is a route.
// A reactive stand-in for useWindowDimensions so the width can change mid-test.
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setWidth(width: number) {
  mockDims.value = { ...mockDims.value, width };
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

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={shellDb}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': Today,
  '(tabs)/move': Move,
  '(tabs)/progress': Progress,
  '(tabs)/recipes': Recipes,
  'settings/index': Settings,
};

describe('navigation shell', () => {
  it('renders bottom tabs Today, Move, Progress, Recipes at width 360', async () => {
    setWidth(360);
    await renderRouter(routes);
    expect(screen.getByTestId('bottom-tabs')).toBeOnTheScreen();
    expect(screen.queryByTestId('nav-rail')).toBeNull();
    for (const name of ['Today', 'Move', 'Progress', 'Recipes']) {
      expect(screen.getByRole('tab', { name })).toBeOnTheScreen();
    }
    expect(screen.getByRole('tab', { name: 'Today' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Move' })).not.toBeSelected();
  });

  it('renders NavRail at width 752', async () => {
    setWidth(752);
    await renderRouter(routes);
    expect(screen.getByTestId('nav-rail')).toBeOnTheScreen();
    expect(screen.queryByTestId('bottom-tabs')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log food' })).toBeOnTheScreen();
    for (const name of ['Today', 'Move', 'Progress', 'Recipes']) {
      expect(screen.getByRole('tab', { name })).toBeOnTheScreen();
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'Move' }));
    expect(screen.getByText('Gym plan arrives in phase 2')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Move' })).toBeSelected();
  });

  it('avatar opens Settings', async () => {
    setWidth(360);
    await renderRouter(routes);
    await fireEvent.press(screen.getByRole('button', { name: 'Settings' }));
    expect(screen).toHavePathname('/settings');
  });

  it('keeps the selected tab when the width changes', async () => {
    setWidth(360);
    await renderRouter(routes);
    await fireEvent.press(screen.getByRole('tab', { name: 'Progress' }));
    expect(screen).toHavePathname('/progress');
    await act(async () => setWidth(752));
    expect(screen.queryByTestId('nav-rail')).not.toBeNull();
    expect(screen.getByRole('tab', { name: 'Progress' })).toBeSelected();
  });

  describe.each([
    ['bottom tabs', 360],
    ['rail', 752],
  ])('%s styling', (_name, width) => {
    it('pill keeps radius 999 and a background in both states, after a tap too', async () => {
      setWidth(width);
      await renderRouter(routes);
      const check = () => {
        const pills = screen.getAllByTestId('nav-pill');
        expect(pills).toHaveLength(4);
        for (const pill of pills) {
          const style = StyleSheet.flatten(pill.props.style);
          expect(style.borderRadius).toBe(999);
          expect(style.backgroundColor).toEqual(expect.any(String));
          expect(pill.props.collapsable).toBe(false);
        }
        return pills.map((p) => StyleSheet.flatten(p.props.style).backgroundColor);
      };
      const before = check();
      expect(before.filter((c) => c === 'transparent')).toHaveLength(3);
      await fireEvent.press(screen.getByRole('tab', { name: 'Move' }));
      const after = check();
      expect(after[1]).not.toBe('transparent');
      expect(after.filter((c) => c === 'transparent')).toHaveLength(3);
    });

    it('labels use Inter SemiBold with no fontWeight', async () => {
      setWidth(width);
      await renderRouter(routes);
      const items = ['Today', 'Move', 'Progress', 'Recipes'].map((name) =>
        screen.getByRole('tab', { name }),
      );
      if (width >= 600) items.push(screen.getByRole('button', { name: 'Log food' }));
      for (const item of items) {
        const style = StyleSheet.flatten(within(item).getByText(/\S/).props.style);
        expect(style.fontFamily).toBe('Inter_600SemiBold');
        expect(style.fontWeight).toBeUndefined();
      }
    });
  });

  it('FAB radius is 14', async () => {
    setWidth(752);
    await renderRouter(routes);
    const fab = screen.getByRole('button', { name: 'Log food' }).children[0];
    expect(StyleSheet.flatten((fab as unknown as { props: { style: object } }).props.style)).toMatchObject({
      width: 56,
      height: 56,
      borderRadius: 14,
    });
  });

  it('header title is Space Grotesk 700', async () => {
    setWidth(360);
    await renderRouter(routes);
    const style = StyleSheet.flatten(screen.getByRole('header', { name: 'Today' }).props.style);
    expect(style.fontFamily).toBe('SpaceGrotesk_700Bold');
    expect(style.fontSize).toBe(26);
  });
});
