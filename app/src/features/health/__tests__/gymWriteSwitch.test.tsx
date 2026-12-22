/**
 * "Save gym sessions to Health Connect" (gym.md, #168): off by default; turning it on asks for
 * WRITE_EXERCISE only, there and then; denied stays off; revoked later shows as off and says why;
 * turning it off asks nothing. Plus the Connect line and the account-delete line. Fake client.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DELETE_HC_LINE, DeleteAccountScreen } from '@/features/settings/DeleteAccountScreen';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { healthCopy } from '../copy';
import { GymWriteSwitch } from '../GymWriteSwitch';
import { setHcForTests } from '../hc';
import { GYM_WRITE_KEY, readGymWriteState, resetGymWriteForTests, setGymWriteOn, markMineToWrite, setMineEntry, useGymWriteState } from '../gymWrite/store';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock('@/data/DbProvider', () => ({ useDb: () => ({}), useOptionalDb: () => ({}) }));

let granted: boolean;
let grant: boolean;
let asks: number;

beforeEach(() => {
  Storage.removeItemSync(GYM_WRITE_KEY);
  resetGymWriteForTests();
  granted = false;
  grant = true;
  asks = 0;
  setHcForTests({
    hcStatus: async () => 'available',
    hasExerciseWritePermission: async () => granted,
    requestExerciseWritePermission: async () => {
      asks++;
      granted = grant;
      return grant;
    },
    openHcSettings: async () => undefined,
  });
});
afterEach(() => setHcForTests(null));

const ui = () => render(<ThemeProvider><GymWriteSwitch /></ThemeProvider>);
const sw = () => screen.getByTestId('health-gym-write-switch');

describe('Save gym sessions to Health Connect', () => {
  it('is off by default and asks nothing when shown', async () => {
    await ui();
    expect(screen.getByText(healthCopy['health.gymWrite.title'])).toBeTruthy();
    expect(sw().props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {});
    expect(asks).toBe(0);
    expect(readGymWriteState().on).toBe(false);
  });

  it('turning it on asks for the write there and then; granted, it is on', async () => {
    await ui();
    await fireEvent.press(sw());
    expect(asks).toBe(1);
    await waitFor(() => expect(sw().props.accessibilityState).toMatchObject({ checked: true }));
    expect(readGymWriteState().on).toBe(true);
    expect(screen.getByTestId('health-gym-write-off-note')).toHaveTextContent(healthCopy['health.gymWrite.off']);
  });

  it('denied: stays off, says so with a way to Health Connect, no re-ask loop', async () => {
    grant = false;
    // Never on, not even for a moment: the revoked check would hide a brief on (QA 1's M16 on #730)
    const seen: boolean[] = [];
    const off = useGymWriteState.subscribe((st) => seen.push(st.on));
    await ui();
    await fireEvent.press(sw());
    expect(readGymWriteState().on).toBe(false);
    expect(screen.getByTestId('health-gym-write-denied')).toHaveTextContent(new RegExp(healthCopy['health.gymWrite.denied'].slice(0, 30)));
    expect(asks).toBe(1);
    expect(seen).not.toContain(true);
    expect(sw().props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.queryByTestId('health-gym-write-revoked')).toBeNull();
    off();
  });

  it('revoked in Health Connect: checked when shown, shows as off and says why; the list stays', async () => {
    granted = false; // revoked while the app was away
    setGymWriteOn(true);
    markMineToWrite('c0000000-0000-4000-8000-000000000001', '2099-01-01T00:00:00.000Z');
    await ui();
    await waitFor(() => expect(readGymWriteState().on).toBe(false));
    expect(sw().props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByTestId('health-gym-write-revoked')).toHaveTextContent(new RegExp(healthCopy['health.gymWrite.revoked'].slice(0, 30)));
    expect(asks).toBe(0);
    expect(Object.keys(readGymWriteState().mine)).toHaveLength(1);
  });

  it('revoked while open: the foreground check turns it off', async () => {
    granted = true;
    setGymWriteOn(true);
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_e: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as never);
    await ui();
    await act(async () => {});
    expect(readGymWriteState().on).toBe(true);
    granted = false;
    await act(async () => listeners.forEach((l) => l('active')));
    await waitFor(() => expect(readGymWriteState().on).toBe(false));
    jest.restoreAllMocks();
  });

  it('turning it off asks nothing and keeps the list (deletes nothing)', async () => {
    granted = true;
    setGymWriteOn(true);
    markMineToWrite('c0000000-0000-4000-8000-000000000001', '2099-01-01T00:00:00.000Z');
    setMineEntry('c0000000-0000-4000-8000-000000000001', { v: 3, src: null });
    await ui();
    await fireEvent.press(sw());
    expect(readGymWriteState().on).toBe(false);
    expect(asks).toBe(0);
    expect(readGymWriteState().mine).toEqual({ 'c0000000-0000-4000-8000-000000000001': { v: 3, src: null } });
  });
});

describe('the copy', () => {
  it('names what leaves Nokaru and that other apps can see it; no user text', () => {
    expect(healthCopy['health.gymWrite.why']).toMatch(/strength training/);
    expect(healthCopy['health.gymWrite.why']).not.toMatch(/you finish/);
    expect(healthCopy['health.gymWrite.why']).toMatch(/started and ended, nothing else/);
    expect(healthCopy['health.gymWrite.why']).toMatch(/Apps you allow in Health Connect can see it/);
    expect(healthCopy['health.gymWrite.why']).toMatch(/you start on this phone after turning this on/);
    // Names every write switch (QA 2 on #1085)
    expect(healthCopy['health.connect.write']).toMatch(/unless you turn on Save gym sessions, Save weigh-ins or Save water/);
  });

  it('the Connect screen carries the write line under the privacy line', () => {
    const src = readFileSync(join(__dirname, '../ConnectScreen.tsx'), 'utf8');
    expect(src.indexOf("healthCopy['health.connect.write']")).toBeGreaterThan(src.indexOf("healthCopy['health.connect.privacy']"));
  });
});

describe('account delete screen', () => {
  it('says written sessions go and the rest stays in Health Connect, only when this phone wrote some or the setting is on', async () => {
    const del = () =>
      render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
          <ThemeProvider><DeleteAccountScreen /></ThemeProvider>
        </SafeAreaProvider>,
      );
    await del();
    expect(screen.queryByTestId('delete-hc-line')).toBeNull();
    await screen.unmount();
    setGymWriteOn(true);
    await del();
    expect(screen.getByTestId('delete-hc-line')).toHaveTextContent(DELETE_HC_LINE);
    expect(DELETE_HC_LINE).toMatch(/^Nokaru tries to remove the gym sessions, weigh-ins and drinks this phone added/);
    expect(DELETE_HC_LINE).toMatch(/you can delete it in Health Connect/);
    expect(DELETE_HC_LINE).not.toMatch(/are removed/);
    // Off, with only marked ids never written: nothing was added, so no line (QA 1's M21 on #730)
    await screen.unmount();
    setGymWriteOn(false);
    expect(readGymWriteState().mine).toEqual({});
    useGymWriteState.setState({ on: false, onSince: null, mine: { 'c0000000-0000-4000-8000-000000000001': { v: 0, src: null } } });
    await del();
    expect(screen.queryByTestId('delete-hc-line')).toBeNull();
    await screen.unmount();
    useGymWriteState.setState({ on: false, onSince: null, mine: { 'c0000000-0000-4000-8000-000000000001': { v: 7, src: null } } });
    await del();
    expect(screen.getByTestId('delete-hc-line')).toBeTruthy();
  });
});
