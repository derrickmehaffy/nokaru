/**
 * Settings › Gym › Added lifts (lift library design §3): the kept lifts with their catalogue name and
 * body area, each with "Stop adding this" (a tombstone, with Undo). The row in Settings › Gym shows
 * only while the server announces `liftLibrary`.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { sql } from 'drizzle-orm';

import AddedLiftsRoute from '@/app/settings/added-lifts';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { DbProvider } from '@/data/DbProvider';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { AddedLiftsRow } from '../AddedLiftsRow';
import { keepLift, liveKeptLifts } from '../keptLifts';

const mockDims = {
  value: { width: 360, height: 800, scale: 2, fontScale: 1 },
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

const AT = '2026-12-13T15:00:00.000Z';
let db: Db;
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function Root() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
const routes = { _layout: Root, 'settings/gym': () => <AddedLiftsRow />, 'settings/added-lifts': AddedLiftsRoute };

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetAppConfig();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('empty: says where kept lifts come from', async () => {
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  expect(screen.getByTestId('added-lifts-empty')).toHaveTextContent('Lifts you choose to keep appear here.');
  expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
});

it('lists each kept lift by its catalogue name and body area, oldest kept first', async () => {
  keepLift(db, 'db-shoulder-press', '2026-12-10T10:00:00.000Z');
  keepLift(db, 'glute-bridge', '2026-12-01T10:00:00.000Z');
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  expect(screen.getAllByTestId('added-lift-row').map((r) => r.props.children[0].props.accessibilityLabel)).toEqual([
    'Glute bridge, Glutes and hips',
    // What its weight means where that doesn't depend on the gym (1.9.1): one of the two dumbbells
    'Seated dumbbell shoulder press, Shoulders · per dumbbell',
  ]);
  expect(screen.queryByTestId('added-lifts-empty')).toBeNull();
});

it('"Stop adding this" removes it at once, and Undo brings it back in its place', async () => {
  keepLift(db, 'glute-bridge', '2026-12-01T10:00:00.000Z');
  keepLift(db, 'db-shoulder-press', '2026-12-10T10:00:00.000Z');
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  await fireEvent.press(screen.getByRole('button', { name: 'Stop adding this: Glute bridge' }));
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['db-shoulder-press']);
  expect(await screen.findByText("Glute bridge won't be added to your sessions")).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop adding this: Glute bridge' })).toBeNull());
  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['glute-bridge', 'db-shoulder-press']);
  expect(await screen.findByRole('button', { name: 'Stop adding this: Glute bridge' })).toBeOnTheScreen();
});

it('a kept id no longer in the catalogue is still listed, so it can be removed', async () => {
  keepLift(db, 'goblet-squat');
  db.run(sql`update kept_lifts set exerciseId = 'retired-lift'`);
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  expect(screen.getByRole('button', { name: 'Stop adding this: A lift no longer in the library' })).toBeOnTheScreen();
});

it('the Settings › Gym row: hidden without liftLibrary; with it, counts and opens the screen', async () => {
  await renderRouter(routes, { initialUrl: '/settings/gym' });
  expect(screen.queryByTestId('added-lifts-row')).toBeNull();
  keepLift(db, 'glute-bridge');
  useAppConfig.setState({ liftLibrary: true });
  expect(await screen.findByRole('button', { name: /^Added lifts/ })).toBeOnTheScreen();
  expect(screen.getByText('1 added to every session')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('added-lifts-row'));
  expect(screen).toHavePathname('/settings/added-lifts');
});

describe('large text (QA 2 on #771: names cut at 2.0)', () => {
  afterEach(() => setDims({ fontScale: 1 }));

  it('a name is never cut to a line count', async () => {
    keepLift(db, 'glute-bridge');
    await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
    expect(screen.getByText('Glute bridge').props.numberOfLines).toBeUndefined();
  });

  it('at 2.0 the button goes under the name; at 1.0 it sits beside it', async () => {
    keepLift(db, 'glute-bridge');
    setDims({ fontScale: 2 });
    await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
    expect(StyleSheet.flatten(screen.getByTestId('added-lift-row').props.style).flexDirection).toBe('column');
    setDims({ fontScale: 1 });
    await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
    expect(StyleSheet.flatten(screen.getByTestId('added-lift-row').props.style).flexDirection).toBe('row');
  });
});
