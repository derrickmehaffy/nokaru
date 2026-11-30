/**
 * The session review's hook-in on the gym day (agreed with the app session): Finish calls
 * `onSaved(clientId)` last, after the save's cleanup, and the route replaces the gym day with
 * /history/session/[clientId]?done=1. Without the prop the "Session saved" summary stays.
 */
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { setIdSource } from '@/data/ids';
import { resetSyncRuntime } from '@/data/sync';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { sessionById } from '../reviewData';
import { DRAFT_KEY, loadDraft } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** Open a collapsed exercise (gym density A): tap its row, as a user would. Nothing when it's already open. */
async function expand(slot: string) {
  const row = screen.queryByTestId(`row-${slot}`);
  if (row) await fireEvent.press(row);
}


jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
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

const T0 = new Date(2026, 10, 29, 12).getTime();
const ID = (n: number) => `a1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;
let ids: number;

beforeEach(() => {
  setClock(() => T0);
  ids = 0;
  setIdSource(() => ID(++ids));
  resetSyncRuntime();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.getState().setOnline(true);
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  useGymChoice.getState().clear();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Finish')?.onPress?.());
});
afterEach(() => {
  setClock(null);
  setIdSource(null);
  useNetwork.getState().setOnline(null);
  Storage.removeItemSync(DRAFT_KEY);
  jest.restoreAllMocks();
});


/** Opens the gym day (with `onSaved` when given), logs one set and taps Finish. Returns the session's clientId. */
async function finish(onSaved?: (clientId: string) => void) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} onSaved={onSaved} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  const clientId = loadDraft()!.clientId;
  await expand('chest-press');
  await fireEvent.press(screen.getByTestId('toggle-chest-press-0'));
  await fireEvent.press(screen.getByTestId('finish-save'));
  return clientId;
}

it("Finish calls onSaved with the saved session's id, after the save and its cleanup (the review hook-in)", async () => {
  const seen: { clientId: string; saved: boolean; draft: boolean }[] = [];
  const clientId = await finish((id) => seen.push({ clientId: id, saved: sessionById(db, id) !== null, draft: loadDraft() !== null }));
  expect(seen).toEqual([{ clientId, saved: true, draft: false }]);
});

it('without onSaved, Finish still shows the "Session saved" summary', async () => {
  await finish();
  expect(screen.getByTestId('gym-summary')).toBeOnTheScreen();
});

it('the gym day route opens the review after Finish, replacing the gym day, with Done', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const path = jest.requireActual<typeof import('path')>('path');
  const route = fs.readFileSync(path.join(__dirname, '../../../app/gym/day.tsx'), 'utf8');
  expect(route).toContain('onSaved={(clientId) => router.replace(`/history/session/${clientId}?done=1`)}');
});
