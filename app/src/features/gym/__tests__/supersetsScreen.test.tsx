/**
 * Supersets on the gym day (supersets.md §3, #956): the card's ⋯ offers "Pair with next lift" and
 * "Unpair" (only with app-config `supersets`), a paired card says who it's paired with, and the
 * list names the pair once above its first lift. Synthetic data.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { NO_FLAGS, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy, fmt } from '../copy';
import { createDraft, DRAFT_KEY, loadDraft, slotName } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import type { SlotId } from '../library';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const fresh = () => createDraft({ clientId: 'c0000000-0000-4000-8000-000000000001', sequenceNo: 1, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  useAppConfig.setState({ ...NO_FLAGS });
});

const openDay = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

it('without app-config supersets: no Pair or Unpair in the menu', async () => {
  await openDay();
  await fireEvent.press(screen.getByTestId('more-leg-press'));
  expect(screen.getByTestId('more-later-leg-press')).toBeOnTheScreen();
  expect(screen.queryByTestId('more-pair-leg-press')).toBeNull();
  expect(screen.queryByTestId('more-unpair-leg-press')).toBeNull();
});

it('Pair with next lift pairs it for this session and the card says so; Unpair undoes it', async () => {
  useAppConfig.setState({ supersets: true });
  const partner = slotName(fresh(), 'chest-press');
  await openDay();
  await fireEvent.press(screen.getByTestId('more-leg-press'));
  const pair = screen.getByTestId('more-pair-leg-press');
  expect(pair.props.accessibilityLabel).toBe(copy['lift.more.pair']);
  expect(pair.props.accessibilityHint).toBe(fmt('lift.more.pair.a11y.hint', { partner }));
  expect(screen.queryByTestId('more-unpair-leg-press')).toBeNull();
  await fireEvent.press(pair);
  expect(loadDraft()?.groups?.map((g) => g.lifts)).toEqual([['leg-press', 'chest-press']]);
  expect(screen.getByTestId('paired-leg-press')).toHaveTextContent(fmt('lift.paired', { partner }));
  // The list names the pair once, above its first lift
  expect(screen.getByTestId('superset-leg-press')).toHaveTextContent(fmt('lift.superset', { lifts: `${slotName(fresh(), 'leg-press')} and ${partner}` }));
  expect(screen.queryByTestId('superset-chest-press')).toBeNull();

  await fireEvent.press(screen.getByTestId('more-leg-press'));
  expect(screen.queryByTestId('more-pair-leg-press')).toBeNull();
  await fireEvent.press(screen.getByTestId('more-unpair-leg-press'));
  expect(loadDraft()?.groups).toBeUndefined();
  expect(screen.queryByTestId('paired-leg-press')).toBeNull();
  expect(screen.queryByTestId('superset-leg-press')).toBeNull();
});
