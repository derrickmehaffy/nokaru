/**
 * The push-up ladder on the desk break (gym-extras.md §2), on the cover screen (360 dp): the push-up
 * screen shows the user's surface in words and "Step n of 6", "Change surface" lists the six, and
 * after the sets one question applies the plan's rule for next time. The rung is kept on the phone.
 */
import { PixelRatio, StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { deskBreakMoves } from '../deskBreak';
import { DeskBreakScreen } from '../DeskBreakScreen';
import { stepsOf } from '../extra';
import { PUSHUP_RUNG_KEY, RUNG_IDS, saveRung } from '../pushupLadder';
import { resetReadinessCache, setReadiness } from '../readiness';
import { RUNG_BY_CLAUDE_KEY, RUNG_PENDING_KEY } from '../rungSync';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { GYM_TARGET } from '../ui';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  presentNotificationAsync: jest.fn(async () => 'notif-2'),
  setNotificationHandler: jest.fn(),
}));

const mockDims = { value: { width: 360, height: 840, scale: 3, fontScale: 1 }, listeners: new Set<() => void>() };
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
const CLEARED = { tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } } as const;
type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const textOf = (id: string) => [screen.getByTestId(id).props.children].flat().join('');
const moveName = () => textOf('extra-move-name');
let fetchSpy: jest.Mock;
const realFetch = global.fetch;

beforeEach(() => {
  resetReadinessCache();
  setReadiness(CLEARED);
  for (const k of [PUSHUP_RUNG_KEY, RUNG_BY_CLAUDE_KEY, RUNG_PENDING_KEY]) Storage.removeItemSync(k);
  useAppConfig.setState({ pushupRung: false });
  setDims({ width: 360, height: 840, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  fetchSpy = jest.fn();
  global.fetch = fetchSpy as unknown as typeof fetch;
});
afterEach(async () => {
  await cleanup();
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open() {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <DeskBreakScreen onLeave={jest.fn()} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}
/** Past the walk (I'm back), onto the push-up screen. */
async function toPushups() {
  await fireEvent.press(screen.getByTestId('break-walk-start'));
  await fireEvent.press(screen.getByTestId('break-walk-back'));
  await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
}
async function doSets() {
  await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
  await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
}

describe('the push-up move on a rung', () => {
  it('the wall to start: its name, where the hands go, and the dose as the rule says it', () => {
    const p = deskBreakMoves()[0];
    expect(p.id).toBe('incline-pushup');
    expect(p.name).toBe('Wall push-up');
    expect(p.cue).toBe('Hands on a wall at shoulder height, feet back, body in one straight line. Lower your chest and push back up.');
    expect(p.dose).toBe('1–2 sets of up to 12, stop with 2–3 left');
    expect(stepsOf(p)).toHaveLength(2);
  });

  it('on the bench: a sturdy one braced against a wall, never a chair on wheels', () => {
    const p = deskBreakMoves({ rung: 'bench' })[0];
    expect(p.name).toBe('Bench push-up');
    expect(p.cue).toMatch(/^Hands on a sturdy bench braced against a wall\. Never a chair on wheels\./);
  });
});

describe('the push-up screen', () => {
  it('opens on the stored surface: the row and the screen say it, with "Step n of 6"', async () => {
    saveRung('counter');
    await open();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    expect(screen.getByTestId('break-extra-incline-pushup')).toHaveTextContent(/Counter push-up/);
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    expect(moveName()).toBe('Counter push-up');
    expect(textOf('break-ladder-step')).toBe('Step 2 of 6');
    expect(screen.getByTestId('extra-cue')).toHaveTextContent(/kitchen counter/);
  });

  it('"Change surface" lists all six in order, the current one marked in words, and a pick saves it', async () => {
    await open();
    await toPushups();
    const link = screen.getByTestId('break-ladder-change');
    expect(link.props.accessibilityLabel).toBe('Change surface, now Wall push-up');
    expect(flat(link).minHeight).toBeGreaterThanOrEqual(48);
    expect(screen.queryByTestId('break-ladder-pick')).toBeNull();
    await fireEvent.press(link);
    const pick = within(screen.getByTestId('break-ladder-pick'));
    expect(pick.getByText(copy['break.ladder.pick.title'])).toBeOnTheScreen();
    const rows = RUNG_IDS.map((id) => screen.getByTestId(`break-ladder-rung-${id}`));
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      'Wall push-up · now',
      'Counter push-up',
      'Desk push-up',
      'Bench push-up',
      'Knee push-up',
      'Floor push-up',
    ]);
    expect(rows[0].props.accessibilityState).toMatchObject({ selected: true });
    expect(rows[2].props.accessibilityState).toMatchObject({ selected: false });
    for (const r of rows) expect(flat(r).minHeight).toBeGreaterThanOrEqual(GYM_TARGET);
    await fireEvent.press(rows[2]);
    expect(screen.queryByTestId('break-ladder-pick')).toBeNull();
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBe('desk');
    expect(moveName()).toBe('Desk push-up');
    expect(textOf('break-ladder-step')).toBe('Step 3 of 6');
  });

  it('asks how the sets went only once they are done', async () => {
    await open();
    await toPushups();
    expect(screen.queryByTestId('break-ladder-ask')).toBeNull();
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    expect(screen.queryByTestId('break-ladder-ask')).toBeNull();
    await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
    const ask = within(screen.getByTestId('break-ladder-ask'));
    expect(ask.getByText('How did the sets go?')).toBeOnTheScreen();
    for (const a of ['up', 'same', 'down']) {
      const b = screen.getByTestId(`break-ladder-${a}`);
      expect(flat(b).minHeight).toBeGreaterThanOrEqual(GYM_TARGET);
    }
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBeNull();
  });

  it.each([
    ['counter', 'up', 'desk', 'Next time: try the desk'],
    ['counter', 'same', 'counter', 'Next time: the counter again'],
    ['counter', 'down', 'wall', 'Next time: back to the wall'],
    ['knees', 'up', 'floor', 'Next time: try the floor'],
    ['floor', 'up', 'floor', "Next time: the floor again. That's the last step."],
    ['wall', 'down', 'wall', 'Next time: the wall again'],
  ] as const)('on %s, "%s" keeps %s for next time and says "%s"', async (from, answer, to, line) => {
    saveRung(from);
    await open();
    await toPushups();
    await doSets();
    await fireEvent.press(screen.getByTestId(`break-ladder-${answer}`));
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBe(to);
    expect(textOf('break-ladder-next')).toBe(line);
    // Answered once: the question goes, and this break stays on the surface it was done on
    expect(screen.queryByTestId('break-ladder-up')).toBeNull();
    expect(moveName()).toBe(deskBreakMoves({ rung: from })[0].name);
  });

  it('the next break opens on the new surface', async () => {
    saveRung('desk');
    await open();
    await toPushups();
    await doSets();
    await fireEvent.press(screen.getByTestId('break-ladder-up'));
    await cleanup();
    await open();
    await toPushups();
    expect(moveName()).toBe('Bench push-up');
    expect(textOf('break-ladder-step')).toBe('Step 4 of 6');
  });

  it('the answer and the next-time line are announced politely, and nothing is sent', async () => {
    await open();
    await toPushups();
    await doSets();
    await fireEvent.press(screen.getByTestId('break-ladder-up'));
    expect(screen.getByTestId('break-ladder-next').props.accessibilityLiveRegion).toBe('polite');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the stretches carry no ladder', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    await fireEvent.press(screen.getByTestId('break-extra-doorway-chest'));
    expect(screen.queryByTestId('break-ladder-step')).toBeNull();
    expect(screen.queryByTestId('break-ladder-change')).toBeNull();
  });

  it('at 200% text the surface line, the link and the answers wrap rather than clip', async () => {
    setDims({ fontScale: 2 });
    saveRung('bench');
    await open();
    await toPushups();
    for (const id of ['break-ladder-step', 'break-ladder-change']) {
      expect(screen.getByTestId(id).props.numberOfLines).toBeUndefined();
    }
    await doSets();
    expect(flat(screen.getByTestId('break-ladder-answers')).flexWrap).toBe('wrap');
  });
});

it('held by the readiness check: no push-ups, so no ladder, and the rung is left alone', async () => {
  setReadiness(null);
  saveRung('desk');
  await open();
  await fireEvent.press(screen.getByTestId('break-walk-start'));
  await fireEvent.press(screen.getByTestId('break-walk-back'));
  expect(screen.queryByTestId('break-extra-incline-pushup')).toBeNull();
  expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBe('desk');
  await act(async () => undefined);
});

describe('synced with the server (app-config pushupRung: true, profile.md, #694)', () => {
  afterEach(() => {
    useAppConfig.setState({ pushupRung: false });
    useNetwork.getState().setOnline(null);
  });

  it('"Changed by Claude" under the surface line when Claude set it, gone after a pick', async () => {
    useAppConfig.setState({ pushupRung: true });
    useNetwork.getState().setOnline(false);
    saveRung('desk');
    Storage.setItemSync(RUNG_BY_CLAUDE_KEY, '1');
    await open();
    await toPushups();
    expect(screen.getByTestId('break-ladder-by-claude')).toHaveTextContent('Changed by Claude');
    await fireEvent.press(screen.getByTestId('break-ladder-change'));
    await fireEvent.press(screen.getByTestId('break-ladder-rung-bench'));
    expect(screen.queryByTestId('break-ladder-by-claude')).toBeNull();
    expect(Storage.getItemSync(RUNG_BY_CLAUDE_KEY)).toBeNull();
    // Offline: the pick waits to be sent
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBe('1');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('"Changed by Claude" goes after an answer too (QA 1 on #699, M21)', async () => {
    useAppConfig.setState({ pushupRung: true });
    useNetwork.getState().setOnline(false);
    saveRung('counter');
    Storage.setItemSync(RUNG_BY_CLAUDE_KEY, '1');
    await open();
    await toPushups();
    await doSets();
    expect(screen.getByTestId('break-ladder-by-claude')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('break-ladder-same'));
    expect(screen.queryByTestId('break-ladder-by-claude')).toBeNull();
    expect(Storage.getItemSync(RUNG_BY_CLAUDE_KEY)).toBeNull();
  });

  it('an answer with the flag on waits to be sent too', async () => {
    useAppConfig.setState({ pushupRung: true });
    useNetwork.getState().setOnline(false);
    saveRung('counter');
    await open();
    await toPushups();
    await doSets();
    await fireEvent.press(screen.getByTestId('break-ladder-up'));
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBe('desk');
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBe('1');
  });

  it('without the flag, nothing waits and no Claude line shows, even with a stale marker', async () => {
    Storage.setItemSync(RUNG_BY_CLAUDE_KEY, '1');
    await open();
    await toPushups();
    expect(screen.queryByTestId('break-ladder-by-claude')).toBeNull();
    await fireEvent.press(screen.getByTestId('break-ladder-change'));
    await fireEvent.press(screen.getByTestId('break-ladder-rung-desk'));
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
  });
});
