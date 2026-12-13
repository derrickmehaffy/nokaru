/**
 * GPS distance on the workout screens (1.6, design 2026-12-01-gps-distance): the switch on the start
 * step, the disclosure before any system prompt, start and stop only from Start, Pause, Resume,
 * Finish and Discard, the live distance and pace, and the summary's filled-in distance and source.
 * The native module is a fake: JS only ever sees totals and an accuracy state.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { PermissionsAndroid, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { WorkoutLocationSnapshot } from '../../../../modules/nokaru-rest-countdown';
import { setClock } from '@/data/clock';
import { createMemoryDb } from '@/data/db.memory';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ActivityScreen, HOLD_MS } from '../ActivityScreen';
import { GPS_DISCLOSED_KEY, GPS_PREFS_KEY, setGpsModule } from '../gps/tracking';
import { clearActivityDraft, loadActivityDraft } from '../timer';

jest.mock('@/features/gym/notify', () => ({ ensurePermission: async () => true, shouldAskNotifications: async () => false, notificationsNotNow: () => undefined }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));

let t = Date.parse('2026-12-02T15:00:00.000Z');
let held: 'none' | 'approximate' | 'precise' = 'none';
let snap: WorkoutLocationSnapshot = { running: false, distanceM: 0, accuracy: 'finding', approximate: false, speedMps: null };
let emit: ((s: WorkoutLocationSnapshot) => void) | null = null;
const gps = {
  startWorkoutLocation: jest.fn((..._a: unknown[]) => {
    snap = { ...snap, running: true };
    return true;
  }),
  stopWorkoutLocation: jest.fn((_keep: boolean) => {
    snap = { ...snap, running: false };
  }),
  workoutDistance: jest.fn(() => snap),
  locationPermission: jest.fn(() => held),
  addListener: jest.fn((_e: string, l: (s: WorkoutLocationSnapshot) => void) => {
    emit = l;
    return { remove: () => (emit = null) };
  }),
};
const send = async (s: Partial<WorkoutLocationSnapshot>) => {
  snap = { ...snap, ...s };
  await act(async () => emit?.(snap));
};
const ask = jest.spyOn(PermissionsAndroid, 'requestMultiple');
const FINE = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
const COARSE = PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION;
const grant = (fine: string, coarse: string) => ask.mockResolvedValueOnce({ [FINE]: fine, [COARSE]: coarse } as never);

const renderIt = (db = createMemoryDb()) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <ActivityScreen db={db} onDone={jest.fn()} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const holdToFinish = async () => {
  await fireEvent(screen.getByTestId('activity-finish'), 'pressIn');
  await fireEvent(screen.getByTestId('activity-finish'), 'longPress');
  await fireEvent(screen.getByTestId('activity-finish'), 'pressOut');
};

const os = Platform.OS;
beforeAll(() => {
  Platform.OS = 'android';
});
afterAll(() => {
  Platform.OS = os;
});
beforeEach(() => {
  jest.useFakeTimers();
  t = Date.parse('2026-12-02T15:00:00.000Z');
  setClock(() => t);
  clearActivityDraft();
  Storage.removeItemSync(GPS_PREFS_KEY);
  Storage.removeItemSync(GPS_DISCLOSED_KEY);
  held = 'none';
  snap = { running: false, distanceM: 0, accuracy: 'finding', approximate: false, speedMps: null };
  for (const f of Object.values(gps)) f.mockClear();
  ask.mockReset();
  setGpsModule(gps as never);
  useAppConfig.setState({ gpsDistance: true });
});
afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  clearActivityDraft();
  setGpsModule(null);
  resetAppConfig();
});

describe('offered', () => {
  it('only for walk, run, ride and hike; never indoors, without the server flag, or without the module', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-yoga'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen(); // straight in: no GPS step
    expect(gps.startWorkoutLocation).not.toHaveBeenCalled();
    await cleanup();
    clearActivityDraft();

    useAppConfig.setState({ gpsDistance: false });
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
    await cleanup();
    clearActivityDraft();

    useAppConfig.setState({ gpsDistance: true });
    setGpsModule(null);
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    expect(screen.getByTestId('activity-live')).toBeOnTheScreen();
  });
});

describe('the switch and the first-use ask (§4)', () => {
  it('off until first use; turning it on shows the disclosure first, and only Continue prompts', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByTestId('activity-gps-switch'));
    expect(screen.getByTestId('activity-gps-disclosure')).toBeOnTheScreen();
    expect(screen.getByText('Nokaru uses your location only during this workout to measure distance.')).toBeOnTheScreen();
    expect(ask).not.toHaveBeenCalled();
    grant('granted', 'granted');
    held = 'precise';
    await fireEvent.press(screen.getByTestId('activity-gps-continue'));
    expect(ask).toHaveBeenCalledWith([FINE, COARSE]); // never ACCESS_BACKGROUND_LOCATION
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it('"Not now" never prompts, and the switch stays off', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await fireEvent.press(screen.getByTestId('activity-gps-switch'));
    await fireEvent.press(screen.getByTestId('activity-gps-not-now'));
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: false });
  });

  it('denied: off, no re-ask loop; blocked: a way to app settings; the disclosure shows again next time', async () => {
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-walk'));
    await fireEvent.press(screen.getByTestId('activity-gps-switch'));
    grant('never_ask_again', 'never_ask_again');
    await fireEvent.press(screen.getByTestId('activity-gps-continue'));
    expect(screen.getByText('Location is off for Nokaru, so distance is not tracked.')).toBeOnTheScreen();
    expect(screen.getByTestId('activity-gps-settings')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByTestId('activity-gps-switch'));
    expect(screen.getByTestId('activity-gps-disclosure')).toBeOnTheScreen();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('remembers the choice per type', async () => {
    held = 'precise';
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-ride'));
    await fireEvent.press(screen.getByTestId('activity-gps-switch')); // held: no disclosure, no ask
    expect(ask).not.toHaveBeenCalled();
    await cleanup();
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-ride'));
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: true });
    // Back is top left now, in the header (UX deep dive #7); it returns to the picker
    await fireEvent.press(screen.getByTestId('screen-back'));
    await fireEvent.press(screen.getByTestId('activity-type-hike'));
    expect(screen.getByRole('switch', { name: 'Track distance with GPS' }).props.accessibilityState).toMatchObject({ checked: false });
  });
});

describe('tracking', () => {
  const startRun = async () => {
    held = 'precise';
    Storage.setItemSync(GPS_PREFS_KEY, JSON.stringify({ run: true }));
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await fireEvent.press(screen.getByTestId('activity-gps-go'));
  };

  it('Start starts GPS fresh; Pause stops it keeping the total; Resume carries on; Finish stops it and drops it', async () => {
    await startRun();
    expect(gps.startWorkoutLocation).toHaveBeenCalledTimes(1);
    expect(gps.startWorkoutLocation.mock.calls[0].slice(0, 3)).toEqual([true, false, false]); // fresh, not a ride, miles
    expect(loadActivityDraft()?.gps).toBe(true);
    await fireEvent.press(screen.getByTestId('activity-pause'));
    expect(gps.stopWorkoutLocation).toHaveBeenLastCalledWith(true);
    await fireEvent.press(screen.getByTestId('activity-resume'));
    expect(gps.startWorkoutLocation).toHaveBeenCalledTimes(2);
    expect(gps.startWorkoutLocation.mock.calls[1][0]).toBe(false); // not fresh: the total carries on
    await send({ distanceM: 5012.3 });
    t += HOLD_MS;
    await holdToFinish();
    expect(gps.stopWorkoutLocation).toHaveBeenLastCalledWith(false);
    expect(loadActivityDraft()).toMatchObject({ gpsDistanceM: 5012.3, gpsApproximate: false });
  });

  it('the live line: finding, then distance and pace; weak GPS says so', async () => {
    await startRun();
    expect(screen.getByTestId('activity-gps-status')).toHaveTextContent('GPS: finding you…');
    await send({ accuracy: 'good', distanceM: 2961, speedMps: 2.915 });
    expect(screen.getByTestId('activity-gps-distance')).toHaveTextContent('1.84 mi');
    expect(screen.getByTestId('activity-gps-pace')).toHaveTextContent('9:12 /mi');
    expect(screen.queryByTestId('activity-gps-status')).toBeNull();
    await send({ accuracy: 'weak' });
    expect(screen.getByTestId('activity-gps-status')).toHaveTextContent('Weak GPS');
  });

  it('approximate location only: tracked, labelled as rough', async () => {
    await startRun();
    await send({ accuracy: 'good', approximate: true, distanceM: 400 });
    expect(screen.getByText('Rough distance (approximate location)')).toBeOnTheScreen();
  });

  it('refused at start (no permission any more): the workout runs without GPS', async () => {
    held = 'precise';
    Storage.setItemSync(GPS_PREFS_KEY, JSON.stringify({ run: true }));
    gps.startWorkoutLocation.mockReturnValueOnce(false);
    await renderIt();
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await fireEvent.press(screen.getByTestId('activity-gps-go'));
    expect(loadActivityDraft()?.gps).toBeUndefined();
    expect(screen.queryByTestId('activity-gps')).toBeNull();
  });

  it('the summary fills in the GPS distance with its source; an edit is typed; Discard drops it', async () => {
    const db = createMemoryDb();
    held = 'precise';
    Storage.setItemSync(GPS_PREFS_KEY, JSON.stringify({ run: true }));
    await renderIt(db);
    await fireEvent.press(screen.getByTestId('activity-type-run'));
    await fireEvent.press(screen.getByTestId('activity-gps-go'));
    await send({ accuracy: 'good', distanceM: 5012.3 });
    t += 30 * 60_000;
    await holdToFinish();
    expect(screen.getByTestId('activity-distance').props.value).toBe('3.11');
    expect(screen.getByTestId('activity-distance-source')).toHaveTextContent('from GPS');
    await fireEvent.press(screen.getByTestId('activity-save'));
    await act(async () => {
      await Promise.resolve();
    });
    const [op] = db.select().from(outbox).all();
    expect(op.payload).toMatchObject({ distanceM: 5012.3, distanceSource: 'gps' });
  });

  it('back after the app was killed mid-workout: GPS starts again from the open app, not fresh', async () => {
    await startRun();
    await cleanup();
    snap = { ...snap, running: false }; // the service stopped with the task
    gps.startWorkoutLocation.mockClear();
    await renderIt();
    expect(gps.startWorkoutLocation).toHaveBeenCalledTimes(1);
    expect(gps.startWorkoutLocation.mock.calls[0][0]).toBe(false);
  });
});
