/**
 * Water on Today (cover screen first) and Settings › Water: the total against the goal, quick adds
 * from My containers in his order (a long press adds half), "Other…", Undo for adds and removes,
 * the day's list, and editing the goal and containers.
 */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import WaterSettingsRoute from '@/app/settings/water';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { reminderCopy } from '@/features/reminders/copy';
import { resetReminderPrefs, setWaterReminderPref, timeLabel, useReminderPrefs } from '@/features/reminders/prefs';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { logWater, totalMl, waterOn } from '../data';
import { addContainer, resetWaterSettingsForTests } from '../settings';
import { unitFor } from '../units';
import { WaterCard } from '../WaterCard';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'UTC';
// The goal goes out at once after Save when online (QA 2 on #296); offline, sync sends it
const mockFlush = jest.fn(async () => ({ result: 'sent' }));
jest.mock('@/features/checkin/profileSync', () => ({ ...jest.requireActual('@/features/checkin/profileSync'), flushProfileNow: () => mockFlush() }));

const DAY = '2026-12-01';
let db: Db;
let units: 'imperial' | 'metric' = 'imperial';

/** Today's water card with Today's own undo toast, as TodayScreen wires it. */
function TodayWater() {
  const { toast, show, undo } = useUndoToast();
  return (
    <>
      <WaterCard db={db} date={DAY} tz={TZ} unit={unitFor(units)} onToast={(m, u) => show(m, u)} />
      <UndoToast toast={toast} onUndo={undo} />
    </>
  );
}
const routes = () => ({
  _layout: () => (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  ),
  index: TodayWater,
  'settings/water': WaterSettingsRoute,
});
const total = () => totalMl(waterOn(db, DAY));

beforeEach(() => {
  setClock(() => Date.parse(`${DAY}T15:00:00.000Z`));
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  units = 'imperial';
  useProfile.setState({ profile: { timezone: TZ, units: 'imperial', theme: 'dark' } as unknown as Profile });
  resetWaterSettingsForTests();
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

it('shows "Water 0 / 64 oz", adds a glass in one tap, and Undo takes it back', async () => {
  await renderRouter(routes(), { initialUrl: '/' });
  expect(screen.getByTestId('water-total')).toHaveTextContent(/Water0 \/ 64 oz/);
  expect(screen.getByTestId('water-total').props.accessibilityLabel).toBe('Water today: 0 ounces of 64 ounces');
  await fireEvent.press(screen.getByRole('button', { name: 'Add Glass, 8 ounces' }));
  expect(await screen.findByText('8 oz of water logged')).toBeOnTheScreen();
  expect(total()).toBe(236.6);
  // Live queries re-run on the next tick
  await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent(/8 \/ 64 oz/));
  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => undefined);
  expect(total()).toBe(0);
});

it('a long press adds half, and the quick adds are the first three containers in his order', async () => {
  addContainer('oz', 'Yeti', 26);
  await renderRouter(routes(), { initialUrl: '/' });
  expect(screen.getAllByTestId(/^water-add-/).map((n) => n.props.accessibilityLabel)).toEqual([
    'Add Glass, 8 ounces',
    'Add Bottle, 16.9 ounces',
    'Add Yeti, 26 ounces',
  ]);
  await fireEvent(screen.getByRole('button', { name: 'Add Yeti, 26 ounces' }), 'longPress');
  expect(await screen.findByText('Half a Yeti logged (13 oz)')).toBeOnTheScreen();
  expect(total()).toBe(384.5);
});

it('"Other…" adds what was typed, in oz', async () => {
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(screen.getByTestId('water-other'));
  expect(screen.getByTestId('water-other-add').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(screen.getByTestId('water-other-input'), '12');
  await fireEvent.press(screen.getByTestId('water-other-add'));
  expect(total()).toBe(354.9);
});

// QA 2 on #240: the 100-drink refusal showed a check icon and an Undo that did nothing.
it('a full day (100 drinks) says so, with no Undo', async () => {
  for (let i = 0; i < 100; i++) await logWater(db, { ml: 10, tz: TZ, at: Date.parse(`${DAY}T15:00:00.000Z`) });
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('button', { name: 'Add Glass, 8 ounces' }));
  expect(await screen.findByText("That's the most one day can hold (100 drinks).")).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(waterOn(db, DAY)).toHaveLength(100);
});

it("the day's list removes one drink, with Undo", async () => {
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('button', { name: 'Add Bottle, 16.9 ounces' }));
  await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent(/16\.9 \/ 64 oz/));
  await fireEvent.press(screen.getByTestId('water-total'));
  const [row] = waterOn(db, DAY);
  expect(screen.getByTestId(`water-entry-${row.clientId}`)).toHaveTextContent(/16\.9 oz/);
  await fireEvent.press(screen.getByTestId(`water-remove-${row.clientId}`));
  expect(total()).toBe(0);
  expect(await screen.findByText('16.9 oz of water removed')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
  await act(async () => undefined);
  expect(total()).toBe(499.8);
});

it('metric: ml everywhere (250 / 500 ml, a 1,900 ml goal)', async () => {
  units = 'metric';
  await renderRouter(routes(), { initialUrl: '/' });
  expect(screen.getByTestId('water-total')).toHaveTextContent(/0 \/ 1,900 ml/);
  await fireEvent.press(screen.getByRole('button', { name: 'Add Bottle, 500 millilitres' }));
  expect(total()).toBe(500);
});

// QA 2 on #252: a window that ends before it starts was refused with no word
it('Settings › Water reminder: an end before the start is refused and says so; a good end clears it', async () => {
  resetReminderPrefs();
  setWaterReminderPref({ on: true, from: '20:45', to: '21:00' });
  await renderRouter(routes(), { initialUrl: '/settings/water' });
  expect(screen.getByText(/^Around every 2 hours/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('water-reminder-to'));
  await fireEvent.press(await screen.findByRole('radio', { name: timeLabel('20:30') }));
  expect(await screen.findByTestId('water-reminder-backwards')).toHaveTextContent(reminderCopy['water.backwards']);
  expect(useReminderPrefs.getState().prefs.water).toMatchObject({ from: '20:45', to: '21:00' });
  await fireEvent.press(screen.getByTestId('water-reminder-to'));
  await fireEvent.press(await screen.findByRole('radio', { name: timeLabel('22:00') }));
  expect(screen.queryByTestId('water-reminder-backwards')).toBeNull();
  expect(useReminderPrefs.getState().prefs.water.to).toBe('22:00');
  resetReminderPrefs();
});

it('Settings › Water: a saved goal is sent at once when online, and left to sync when offline', async () => {
  mockFlush.mockClear();
  useNetwork.setState({ online: true });
  await renderRouter(routes(), { initialUrl: '/settings/water' });
  await fireEvent.changeText(screen.getByTestId('water-goal-input'), '80');
  await fireEvent.press(screen.getByTestId('water-goal-save'));
  expect(mockFlush).toHaveBeenCalledTimes(1);
  useNetwork.setState({ online: false });
  await fireEvent.changeText(screen.getByTestId('water-goal-input'), '70');
  await fireEvent.press(screen.getByTestId('water-goal-save'));
  expect(mockFlush).toHaveBeenCalledTimes(1);
  // A refused goal sends nothing
  useNetwork.setState({ online: true });
  await fireEvent.changeText(screen.getByTestId('water-goal-input'), '5');
  await fireEvent.press(screen.getByTestId('water-goal-save'));
  expect(mockFlush).toHaveBeenCalledTimes(1);
  useNetwork.setState({ online: null });
});

it('Settings › Water: set the goal, add "Yeti, 26 oz", and move it first', async () => {
  await renderRouter(routes(), { initialUrl: '/settings/water' });
  // What the goal is (Research #522 W1): a habit goal, and what changes how much you need
  expect(screen.getByTestId('water-goal-info')).toHaveTextContent('A habit goal for drinks. Food adds water too, and you need more in heat or after exercise. Thirst is a good guide.');
  // The profile's bounds, in his unit (500–6,000 ml)
  await fireEvent.changeText(screen.getByTestId('water-goal-input'), '250');
  await fireEvent.press(screen.getByTestId('water-goal-save'));
  expect(screen.getByTestId('water-goal-note')).toHaveTextContent('Enter 17 to 202 oz.');
  await fireEvent.changeText(screen.getByTestId('water-goal-input'), '80');
  await fireEvent.press(screen.getByTestId('water-goal-save'));
  expect(screen.getByTestId('water-goal-note')).toHaveTextContent('Goal saved');
  await fireEvent.press(screen.getByTestId('water-container-add'));
  await fireEvent.changeText(screen.getByTestId('water-container-name'), 'Yeti');
  await fireEvent.changeText(screen.getByTestId('water-container-amount'), '26');
  await fireEvent.press(screen.getByTestId('water-container-save'));
  expect(screen.getByTestId('water-container-2')).toHaveTextContent(/Yeti26 oz/);
  await fireEvent.press(screen.getByRole('button', { name: 'Move Yeti up' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Move Yeti up' }));
  expect(screen.getByTestId('water-container-0')).toHaveTextContent(/Yeti/);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit Yeti, 26 ounces' }));
  await fireEvent.changeText(screen.getByTestId('water-container-name'), ' ');
  await fireEvent.press(screen.getByTestId('water-container-save'));
  expect(screen.getByTestId('water-container-error')).toHaveTextContent('Give it a name.');
});
