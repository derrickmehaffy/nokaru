/**
 * Discard on the gym day (QA 2's audit, gym-day-scroll1-fold): it was a full-width 56 dp button right
 * under "Finish and save", one slip from a lost session, and it confirmed with the stock Android
 * alert. Now a small text link set apart from Finish (as Workout done's Discard), still a 48 dp
 * target, that asks in the app's own sheet: "Discard this session? Nothing is saved." Keep going /
 * Discard.
 */
import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb } from '@/data/db';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy } from '../copy';
import { DRAFT_KEY, loadDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { HOLD_MS as WORKOUT_HOLD_MS } from '@/features/activity/ActivityScreen';
import { GymDayScreen } from '../GymDayScreen';
import { HOLD_MS } from '../ui';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
const countdown = jest.requireMock<{ clearRestCountdown: jest.Mock }>('../restCountdown');
jest.mock('../live/session', () => ({
  ...jest.requireActual<object>('../live/session'),
  discardLiveSession: jest.fn(async () => undefined),
}));
const live = jest.requireMock<{ discardLiveSession: jest.Mock }>('../live/session');
const mockDims = { width: 360, height: 840, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims }));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

beforeEach(() => {
  jest.useFakeTimers({ now: T });
  mockDims.fontScale = 1;
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  live.discardLiveSession.mockClear();
  countdown.clearRestCountdown.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(EXACT_ASK_KEY);
});

const openDay = async (onDone = jest.fn()) => {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={createDb('memory')} onDone={onDone} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return onDone;
};
/** A tap on the sheet's Discard: down and up, no hold. */
const tap = async () => {
  await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
  await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
};
/** A full hold on the sheet's Discard, then the finger lifts. */
const hold = async () => {
  await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
  await fireEvent(screen.getByTestId('discard-yes'), 'longPress');
  await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
};
const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style) as Record<string, unknown>;

describe.each([1, 2])('Discard this session at %s× text', (scale) => {
  beforeEach(() => {
    mockDims.fontScale = scale;
  });

  it('is a small text link with a 48 dp target, set apart from Finish, not a full-width button', async () => {
    await openDay();
    const link = screen.getByTestId('discard');
    expect(link.props.accessibilityRole).toBe('button');
    expect(link.props.accessibilityLabel).toBe(copy['lift.discard']);
    const s = styleOf('discard');
    expect(s.minHeight).toBeGreaterThanOrEqual(48);
    expect(s.minWidth).toBeGreaterThanOrEqual(48);
    // Lighter than Finish: no filled background, centred to its words (not the column's width), and
    // space between it and Finish.
    expect(s.backgroundColor).toBeUndefined();
    expect(s.alignSelf).toBe('center');
    expect(s.marginTop).toBeGreaterThanOrEqual(16);
    expect(screen.getByTestId('discard')).toHaveTextContent(copy['lift.discard']);
  });

  it('asks in the app sheet, never the stock alert; Keep going keeps the session', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const onDone = await openDay();
    const clientId = loadDraft()!.clientId;
    await fireEvent.press(screen.getByTestId('discard'));
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText(copy['lift.discard.confirm'])).toBeOnTheScreen();
    expect(screen.getByTestId('discard-keep')).toHaveTextContent(copy['lift.finish.no']);
    expect(screen.getByTestId('discard-yes')).toHaveTextContent(copy['lift.discard.hold']);
    await fireEvent.press(screen.getByTestId('discard-keep'));
    expect(screen.queryByText(copy['lift.discard.confirm'])).toBeNull();
    expect(loadDraft()!.clientId).toBe(clientId);
    expect(onDone).not.toHaveBeenCalled();
    expect(live.discardLiveSession).not.toHaveBeenCalled();
  });

  it('Discard clears the session as before: the draft, the rest alerts, the live snapshot, then leaves', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const onDone = await openDay();
    const clientId = loadDraft()!.clientId;
    await fireEvent.press(screen.getByTestId('discard'));
    countdown.clearRestCountdown.mockClear();
    await hold();
    expect(alert).not.toHaveBeenCalled();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(countdown.clearRestCountdown).toHaveBeenCalled();
    expect(live.discardLiveSession).toHaveBeenCalledTimes(1);
    expect(live.discardLiveSession.mock.calls[0][0].clientId).toBe(clientId);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([0, 640, 1000])('a tap on Discard %s ms after the sheet opens never discards (a second tap on the link)', async (ms) => {
    const onDone = await openDay();
    const clientId = loadDraft()!.clientId;
    await fireEvent.press(screen.getByTestId('discard'));
    await act(async () => jest.advanceTimersByTime(ms));
    // A real tap: the finger goes down and lifts (and any press handler runs).
    await tap();
    await act(async () => jest.advanceTimersByTime(1000));
    await tap();
    await fireEvent.press(screen.getByTestId('discard-yes'));
    expect(loadDraft()!.clientId).toBe(clientId);
    expect(onDone).not.toHaveBeenCalled();
    expect(live.discardLiveSession).not.toHaveBeenCalled();
    expect(screen.getByText(copy['lift.discard.confirm'])).toBeOnTheScreen();
  });

  it('the hold takes HOLD_MS, not RN\'s 500 ms default: an 800 ms press keeps the session, 1.5 s discards (QA 1 on #620)', async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => jest.advanceTimersByTime(ms) });
    const onDone = await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    await user.longPress(screen.getByTestId('discard-yes'), { duration: 800 });
    expect(loadDraft()).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    await user.longPress(screen.getByTestId('discard-yes'), { duration: 1500 });
    expect(loadDraft()).toBeNull();
  });

  it('a full hold discards, on release; the words turn to "Release to discard" once held', async () => {
    const onDone = await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    const btn = () => screen.getByTestId('discard-yes');
    await fireEvent(btn(), 'pressIn');
    await fireEvent(btn(), 'longPress');
    expect(btn()).toHaveTextContent(copy['lift.discard.release']);
    // Not yet: it runs when the finger lifts, never mid-press.
    expect(onDone).not.toHaveBeenCalled();
    await fireEvent(btn(), 'pressOut');
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a hold released early does nothing', async () => {
    const onDone = await openDay();
    const clientId = loadDraft()!.clientId;
    await fireEvent.press(screen.getByTestId('discard'));
    await fireEvent(screen.getByTestId('discard-yes'), 'pressIn');
    await act(async () => jest.advanceTimersByTime(HOLD_MS - 200));
    await fireEvent(screen.getByTestId('discard-yes'), 'pressOut');
    expect(loadDraft()!.clientId).toBe(clientId);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('the same hold as the workout screen\'s Hold to finish', () => {
    expect(HOLD_MS).toBe(WORKOUT_HOLD_MS);
    expect(HOLD_MS).toBeGreaterThanOrEqual(1000);
  });

  it("TalkBack: labelled and hinted as a hold, and its activate action discards (as Hold to finish's)", async () => {
    const onDone = await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    const btn = screen.getByTestId('discard-yes');
    expect(btn.props.accessibilityLabel).toBe(copy['lift.discard.hold.a11y']);
    expect(btn.props.accessibilityHint).toBe(copy['lift.discard.hold.hint']);
    expect(btn.props.accessibilityActions).toEqual([{ name: 'activate', label: copy['lift.discard.hold.a11y'] }]);
    await fireEvent(btn, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('Keep going is the last button, below Discard, where a stray second tap lands', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('discard'));
    // In tree order (top to bottom in the column).
    const buttons = screen.getAllByTestId(/^discard-(yes|keep)$/).map((b) => b.props.testID as string);
    expect(buttons).toEqual(['discard-yes', 'discard-keep']);
    // Nothing pressable after Keep going in the sheet's column.
    const column = screen.getByTestId('discard-keep').parent!;
    expect(within(column).getAllByRole('button').at(-1)!.props.testID).toBe('discard-keep');
    // jest lays nothing out, so the order in the column (top to bottom) is the measured position here;
    // the column has no reversing style.
    const flat = StyleSheet.flatten((column.props as { style?: unknown }).style as never) as Record<string, unknown> | undefined;
    expect(flat?.flexDirection ?? 'column').toBe('column');
  });
});
