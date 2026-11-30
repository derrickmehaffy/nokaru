/**
 * Settings › Rest alerts on time: shows the current Alarms & reminders state and
 * re-offers the system request (the gym day asks only once).
 */
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { RestAlertsRow } from '../RestAlertsRow';

jest.mock('expo-notifications', () => ({
  getExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestExactAlarmPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));
const notif = jest.requireMock<Record<string, jest.Mock>>('expo-notifications');

let appStateHandler: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  notif.getExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: false });
  notif.requestExactAlarmPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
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
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('RestAlertsRow', () => {
  it('shows Off, opens the request on tap, then shows On', async () => {
    await render(wrap(<RestAlertsRow />));
    await flush();
    const row = screen.getByTestId('rest-alerts-row');
    expect(row.props.accessibilityLabel).toBe('Rest alerts on time, Uses Alarms & reminders, Off');
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true });
    await fireEvent.press(row);
    await flush();
    expect(notif.requestExactAlarmPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rest-alerts-row').props.accessibilityLabel).toMatch(/, On$/);
  });

  it('re-reads the state when the app comes back (changed in system settings)', async () => {
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: true });
    await render(wrap(<RestAlertsRow />));
    await flush();
    expect(screen.getByTestId('rest-alerts-row').props.accessibilityLabel).toMatch(/, On$/);
    notif.getExactAlarmPermissionsAsync.mockResolvedValue({ granted: false });
    await act(async () => appStateHandler?.('active'));
    await flush();
    expect(screen.getByTestId('rest-alerts-row').props.accessibilityLabel).toMatch(/, Off$/);
  });

  it('is hidden off Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await render(wrap(<RestAlertsRow />));
    expect(screen.queryByTestId('rest-alerts-row')).toBeNull();
  });
});
