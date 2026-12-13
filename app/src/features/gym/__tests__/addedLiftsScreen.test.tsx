/**
 * Settings › Gym › Added lifts (lift library design §3): the kept lifts with their catalogue name and
 * body area, each with "Stop adding this" (a tombstone, with Undo). The row in Settings › Gym shows
 * only while the server announces `liftLibrary`.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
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

jest.mock('@nokaru/shared', () => jest.requireActual<typeof import('./keptLiftsTestCatalog')>('./keptLiftsTestCatalog').mockCatalog());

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
  keepLift(db, 'cat-face-pull', '2026-12-10T10:00:00.000Z');
  keepLift(db, 'cat-hip-thrust', '2026-12-01T10:00:00.000Z');
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  expect(screen.getAllByTestId('added-lift-row').map((r) => r.props.children[0].props.accessibilityLabel)).toEqual([
    'Hip thrust, Glutes and hips',
    'Face pull, Shoulders',
  ]);
  expect(screen.queryByTestId('added-lifts-empty')).toBeNull();
});

it('"Stop adding this" removes it at once, and Undo brings it back in its place', async () => {
  keepLift(db, 'cat-hip-thrust', '2026-12-01T10:00:00.000Z');
  keepLift(db, 'cat-face-pull', '2026-12-10T10:00:00.000Z');
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  await fireEvent.press(screen.getByRole('button', { name: 'Stop adding this: Hip thrust' }));
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['cat-face-pull']);
  expect(await screen.findByText("Hip thrust won't be added to your sessions")).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop adding this: Hip thrust' })).toBeNull());
  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  expect(liveKeptLifts(db).map((r) => r.exerciseId)).toEqual(['cat-hip-thrust', 'cat-face-pull']);
  expect(await screen.findByRole('button', { name: 'Stop adding this: Hip thrust' })).toBeOnTheScreen();
});

it('a kept id no longer in the catalogue is still listed, so it can be removed', async () => {
  keepLift(db, 'cat-calf-raise');
  db.run(sql`update kept_lifts set exerciseId = 'retired-lift'`);
  await renderRouter(routes, { initialUrl: '/settings/added-lifts' });
  expect(screen.getByRole('button', { name: 'Stop adding this: A lift no longer in the library' })).toBeOnTheScreen();
});

it('the Settings › Gym row: hidden without liftLibrary; with it, counts and opens the screen', async () => {
  await renderRouter(routes, { initialUrl: '/settings/gym' });
  expect(screen.queryByTestId('added-lifts-row')).toBeNull();
  keepLift(db, 'cat-hip-thrust');
  useAppConfig.setState({ liftLibrary: true });
  expect(await screen.findByRole('button', { name: /^Added lifts/ })).toBeOnTheScreen();
  expect(screen.getByText('1 added to every session')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('added-lifts-row'));
  expect(screen).toHavePathname('/settings/added-lifts');
});
