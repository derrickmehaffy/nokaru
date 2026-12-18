/**
 * Settings › Gym › Rest-end notification (settings audit 2026-12-17, C): the way back after the gym
 * day's "Not now". A tap asks Android again while it will; once it won't, it opens system settings.
 */
import { AppState, Linking, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Storage from 'expo-sqlite/kv-store';

import { NOTIF_NOT_NOW_KEY, shouldAskNotifications } from '@/features/gym/notify';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { RestNotifyRow } from '../RestNotifyRow';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));
const notif = jest.requireMock<Record<string, jest.Mock>>('expo-notifications');

let appStateHandler: ((s: AppStateStatus) => void) | null = null;
let openSettings: jest.SpyInstance;

beforeEach(() => {
  Storage.removeItemSync(NOTIF_NOT_NOW_KEY);
  Storage.removeItemSync('gym.notifAsked');
  notif.getPermissionsAsync.mockReset().mockResolvedValue({ granted: false, canAskAgain: true });
  notif.requestPermissionsAsync.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  // Linking is already a jest mock in the RN preset: spyOn hands back the same fn, so clear its calls
  openSettings = jest.spyOn(Linking, 'openSettings').mockClear().mockResolvedValue(undefined);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler as (s: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => jest.restoreAllMocks());

const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);

async function flush() {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}
const label = () => screen.getByTestId('rest-notify-row').props.accessibilityLabel as string;

describe('RestNotifyRow', () => {
  it('after "Not now" at Start: shows Off, a tap asks Android again, then On', async () => {
    Storage.setItemSync(NOTIF_NOT_NOW_KEY, '1');
    Storage.setItemSync('gym.notifAsked', '1');
    await render(wrap(<RestNotifyRow />));
    await flush();
    expect(label()).toBe('Rest-end notification, A notification when your rest is over, Off');
    notif.requestPermissionsAsync.mockImplementation(async () => {
      notif.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
      return { granted: true, canAskAgain: true };
    });
    await fireEvent.press(screen.getByTestId('rest-notify-row'));
    await flush();
    expect(notif.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(openSettings).not.toHaveBeenCalled();
    expect(label()).toMatch(/, On$/);
    // Granted: the "Not now" is forgotten
    expect(Storage.getItemSync(NOTIF_NOT_NOW_KEY)).toBeNull();
  });

  it('denied for good: says so, and a tap opens the app settings instead of asking', async () => {
    notif.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    await render(wrap(<RestNotifyRow />));
    await flush();
    expect(label()).toBe('Rest-end notification, Off in Android settings · tap to open, Off');
    await fireEvent.press(screen.getByTestId('rest-notify-row'));
    await flush();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('denied at the dialog: stays Off and remembers it was asked; the gym day does not ask again', async () => {
    notif.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    await render(wrap(<RestNotifyRow />));
    await flush();
    await fireEvent.press(screen.getByTestId('rest-notify-row'));
    await flush();
    expect(label()).toMatch(/, Off$/);
    expect(await shouldAskNotifications()).toBe(false);
  });

  it('already on: a tap asks nothing', async () => {
    notif.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await render(wrap(<RestNotifyRow />));
    await flush();
    expect(label()).toMatch(/, On$/);
    await fireEvent.press(screen.getByTestId('rest-notify-row'));
    await flush();
    expect(notif.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(openSettings).not.toHaveBeenCalled();
  });

  it('re-reads on return from system settings', async () => {
    notif.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    await render(wrap(<RestNotifyRow />));
    await flush();
    notif.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await act(async () => appStateHandler?.('active'));
    await flush();
    expect(label()).toMatch(/, On$/);
  });
});
