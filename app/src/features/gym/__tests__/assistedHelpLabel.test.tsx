/**
 * An assisted lift's number is the help (#1125, owner feedback 2026-12-21): its weight field on the
 * card and a set's sheet say "Help · lb", spoken too, never "Weight". A loaded lift's stay "Weight".
 * Synthetic data.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { NO_FLAGS, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { fmt } from '../copy';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SetWeightSheet } from '../SetWeightSheet';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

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
});

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);

it('the card: an assisted lift says "Help · lb" (and "Help · pounds"); a loaded one "Weight · lb"', async () => {
  const first = await render(wrap(<GymDayScreen db={db} />));
  // The label, then (on some lifts) its basis line
  expect(screen.getByTestId('weight-label-leg-press')).toHaveTextContent(new RegExp(`^${fmt('lift.weight', { unit: 'lb' })}`));
  await act(async () => first.unmount());
  const d = loadDraft()!;
  // Paired too (supersets): the card is the same, and still says Help
  useAppConfig.setState({ supersets: true });
  saveDraft({
    ...d,
    exercises: { ...d.exercises, 'lat-pulldown': { ...d.exercises['lat-pulldown'], exercise: 'assisted-pullup', status: 'swap', weightText: '40' } },
    groups: [{ lifts: ['lat-pulldown', 'seated-leg-curl'], restBetweenSec: 0, restAfterSec: 90 }],
  });
  await render(wrap(<GymDayScreen db={db} />));
  const row = screen.queryByTestId('row-lat-pulldown');
  if (row) await fireEvent.press(row);
  const label = screen.getByTestId('weight-label-lat-pulldown');
  expect(label).toHaveTextContent(/^Help · lb/);
  expect(label.props.accessibilityLabel).toMatch(/^Help · pounds/);
  expect(screen.getByTestId('paired-lat-pulldown')).toBeOnTheScreen();
  // Spoken too: the steppers, the field and a set row say help (QA 2 on #1145)
  expect(screen.getAllByLabelText(/ help down /).length).toBeGreaterThan(0);
  expect(screen.getAllByLabelText(/ help up /).length).toBeGreaterThan(0);
  expect(screen.queryAllByLabelText(/ weight (down|up) /)).toHaveLength(0);
  expect(screen.getByLabelText(/ help in pounds$/)).toBeOnTheScreen();
  const working = loadDraft()!.exercises['lat-pulldown'].sets.findIndex((x) => !x.warmup);
  expect(screen.getByTestId(`row-weight-lat-pulldown-${working}`).props.accessibilityLabel).toMatch(/, change help$/);
  useAppConfig.setState({ ...NO_FLAGS });
});

it('a set\'s sheet: label, field and note say "help" on an assisted lift; "weight" otherwise', async () => {
  const props = { machine: 'Assisted pull-up', n: 1, weight: 40, unit: 'lb' as const, lift: 40, onStep: jest.fn(), onType: jest.fn(), onClose: jest.fn() };
  const view = await render(wrap(<SetWeightSheet {...props} assisted />));
  expect(screen.getByTestId('set-weight-sheet-label')).toHaveTextContent('Help · lb');
  expect(screen.getByTestId('set-weight-sheet-label').props.accessibilityLabel).toBe('Help · pounds');
  expect(screen.getByLabelText('Set 1 help in pounds')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Set 1 help down /)).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Set 1 help up /)).toBeOnTheScreen();
  expect(screen.getByTestId('set-weight-sheet-note')).toHaveTextContent("Changes this set only. The lift's help stays 40 lb.");
  await act(async () => view.unmount());
  await render(wrap(<SetWeightSheet {...props} machine="Leg press" />));
  expect(screen.getByTestId('set-weight-sheet-label')).toHaveTextContent('Weight · lb');
  expect(screen.getByLabelText('Set 1 weight in pounds')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Set 1 weight down /)).toBeOnTheScreen();
});
