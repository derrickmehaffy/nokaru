import { Stack } from 'expo-router';
import { renderRouter, screen, fireEvent, act } from 'expo-router/testing-library';

import TabsLayout from '@/app/(tabs)/_layout';
import Today from '@/app/(tabs)/index';
import Move from '@/app/(tabs)/move';
import Progress from '@/app/(tabs)/progress';
import Recipes from '@/app/(tabs)/recipes';
import Settings from '@/app/settings/index';
import { ThemeProvider } from '@/theme/ThemeProvider';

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
      <Stack screenOptions={{ headerShown: false }} />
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
});
