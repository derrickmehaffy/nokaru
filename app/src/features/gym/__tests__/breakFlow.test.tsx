/**
 * The desk break's flow (gym-extras.md §2, option A without the ladder or a count): the walk (Start
 * 3 min, a countdown, the rest timer's vibration at the end with no sound, I'm back), the extras list
 * (the incline push-up with the library's cue and a dose in words, the two stretches from the extra
 * with their per-side countdowns), Skip and Done, the end screen, Stop here, the hurt link, the cover
 * at 1.0 and 2.0, keep-awake under its own tag, and nothing written anywhere.
 */
import { PixelRatio, StyleSheet, Vibration } from 'react-native';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { BREAK_EXTRA_IDS, BREAK_WALK_MINUTES, deskBreakMoves } from '../deskBreak';
import { BREAK_KEEP_AWAKE_TAG, DeskBreakScreen } from '../DeskBreakScreen';
import { doseSpoken, extraMoves, perSet, stepsOf } from '../extra';
import { EXTRA_KEEP_AWAKE_TAG } from '../ExtraScreen';
import { KEEP_AWAKE_TAG } from '../GymDayScreen';
import { exerciseInfo } from '../library';
import { READINESS_KEY, resetReadinessCache, setReadiness } from '../readiness';
import { END_VIBRATION } from '../timer';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  presentNotificationAsync: jest.fn(async () => 'notif-2'),
  setNotificationHandler: jest.fn(),
}));
const keepAwake = jest.requireMock<{ activateKeepAwakeAsync: jest.Mock; deactivateKeepAwake: jest.Mock }>('expo-keep-awake');
const notif = jest.requireMock<{ scheduleNotificationAsync: jest.Mock; presentNotificationAsync: jest.Mock }>('expo-notifications');

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
  listeners: new Set<() => void>(),
};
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
const BLOCK = EXERCISE_LIBRARY.accessory[0];
const T0 = new Date(2026, 11, 15, 12).getTime();
const WALK_MS = BREAK_WALK_MINUTES * 60_000;

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const checkOf = (id: string) => [screen.getByTestId(`${id}-check`, { includeHiddenElements: true }).props.children].flat().join('');
const textOf = (el: El) =>
  within(el)
    .queryAllByText(/./)
    .map((n) => [n.props.children].flat().join(''))
    .join(' | ');

let vibrate: jest.SpyInstance;
let setItem: jest.SpyInstance;
let setItemAsync: jest.SpyInstance;
let fetchSpy: jest.Mock;
const realFetch = global.fetch;

const CLEARED = { tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } } as const;

beforeEach(() => {
  // Cleared by the readiness check, so the push-ups are offered (a test below covers held and unanswered).
  resetReadinessCache();
  setReadiness(CLEARED);
  jest.useFakeTimers({ now: T0 });
  setDims({ width: 360, height: 840, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  vibrate.mockClear();
  setItem = jest.spyOn(Storage, 'setItemSync');
  setItemAsync = jest.spyOn(Storage, 'setItem');
  setItem.mockClear();
  setItemAsync.mockClear();
  fetchSpy = jest.fn();
  global.fetch = fetchSpy as unknown as typeof fetch;
  keepAwake.activateKeepAwakeAsync.mockClear();
  keepAwake.deactivateKeepAwake.mockClear();
  notif.scheduleNotificationAsync.mockClear();
  notif.presentNotificationAsync.mockClear();
});

afterEach(async () => {
  await cleanup();
  global.fetch = realFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function open() {
  const onLeave = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <DeskBreakScreen onLeave={onLeave} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return { onLeave, view };
}

const status = () => [screen.getByTestId('break-status').props.children].flat().join('');
const name = () => [screen.getByTestId('extra-move-name').props.children].flat().join('');
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}
/** Past the walk, by I'm back. */
async function toExtras() {
  await fireEvent.press(screen.getByTestId('break-walk-start'));
  await fireEvent.press(screen.getByTestId('break-walk-back'));
}

describe('the extras (library moves, the push-up dose in copy)', () => {
  it('the incline push-up, then the hip-flexor and doorway chest stretches', () => {
    expect(deskBreakMoves().map((m) => m.id)).toEqual(['incline-pushup', 'hip-flexor', 'doorway-chest']);
    expect([...BREAK_EXTRA_IDS]).toEqual(['incline-pushup', 'hip-flexor', 'doorway-chest']);
  });

  it("the push-up: the library swap's id and picture, on the ladder's first rung (the wall), the rule's dose in words", () => {
    const p = deskBreakMoves()[0];
    const info = exerciseInfo('incline-pushup')!;
    expect(p.id).toBe(info.id);
    expect(p.imageId).toBe(info.imageId);
    expect(p.name).toBe('Wall push-up');
    expect(p.cue).toMatch(/^Hands on a wall/);
    expect(p.dose).toBe('1–2 sets of up to 12, stop with 2–3 left');
    expect(p.kind).toBe('reps');
    expect(stepsOf(p)).toEqual([{ set: 1, side: null }, { set: 2, side: null }]);
    expect(perSet(p)).toBe('up to 12, stop with 2–3 left');
    expect(doseSpoken(p)).toBe('1 to 2 sets of up to 12, stop with 2 to 3 left');
  });

  it("the stretches are the extra's own, dose and cue as the library writes them", () => {
    const [, hip, chest] = deskBreakMoves();
    const fromExtra = Object.fromEntries(extraMoves().map((m) => [m.id, m]));
    expect(hip).toEqual(fromExtra['hip-flexor']);
    expect(chest).toEqual(fromExtra['doorway-chest']);
    expect(hip.dose).toBe(BLOCK.stretches.find((s) => s.id === 'hip-flexor')!.dose);
    expect(stepsOf(hip)).toEqual([{ set: 1, side: 'left' }, { set: 1, side: 'right' }]);
  });
});

describe('the walk', () => {
  it('"Walk for a few minutes", Start 3 min, the line under it; no hurt link on the walk', async () => {
    await open();
    const walk = screen.getByTestId('break-walk');
    expect(within(walk).getByText('Walk for a few minutes')).toBeOnTheScreen();
    const start = screen.getByTestId('break-walk-start');
    expect(within(start).getByText('Start 3 min')).toBeOnTheScreen();
    expect(start.props.accessibilityLabel).toBe('Start a 3 minute walk');
    expect(screen.getByTestId('break-walk-why')).toHaveTextContent('Long sitting adds up. Short walks help.');
    expect(screen.queryByTestId('extra-hurt')).toBeNull();
    expect(screen.queryByTestId('break-walk-remaining')).toBeNull();
  });

  it('a countdown from 3:00; vibrates with the rest timer pattern at the end, no sound; the extras open', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    expect(screen.getByTestId('break-walk-remaining')).toHaveTextContent('3:00');
    expect(status()).toBe('Walk started');
    expect(screen.queryByTestId('break-walk-start')).toBeNull();
    await advance(60_000);
    expect(screen.getByTestId('break-walk-remaining')).toHaveTextContent('2:00');
    // Announced at start and end only, never each second.
    expect(status()).toBe('Walk started');
    expect(screen.getByTestId('break-walk-remaining').props.accessibilityLiveRegion).toBeUndefined();
    expect(screen.getByTestId('break-status').props.accessibilityLiveRegion).toBe('polite');
    expect(vibrate).not.toHaveBeenCalled();
    await advance(WALK_MS - 60_000);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(END_VIBRATION);
    expect(status()).toBe('Walk done');
    expect(screen.getByTestId('break-extras')).toBeOnTheScreen();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(notif.presentNotificationAsync).not.toHaveBeenCalled();
  });

  it("I'm back ends it early: no vibration, the extras open, and the old timer never fires", async () => {
    await open();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await advance(30_000);
    const back = screen.getByTestId('break-walk-back');
    expect(back).toHaveTextContent("I'm back");
    expect(back.props.accessibilityLabel).toBe("I'm back, end the walk");
    await fireEvent.press(back);
    expect(screen.getByTestId('break-extras')).toBeOnTheScreen();
    await advance(WALK_MS);
    expect(vibrate).not.toHaveBeenCalled();
  });
});

describe('the readiness gate on the push-ups', () => {
  it('cleared: the push-up row, then the stretches; no held line', async () => {
    await open();
    await toExtras();
    expect(screen.getByTestId('break-extra-incline-pushup')).toBeOnTheScreen();
    expect(screen.getByTestId('break-extra-hip-flexor')).toBeOnTheScreen();
    expect(screen.getByTestId('break-extra-doorway-chest')).toBeOnTheScreen();
    expect(screen.queryByTestId('break-pushups-held')).toBeNull();
  });

  it.each([
    ['held (check with a doctor first)', () => setReadiness({ tier: 'hold', date: '2026-12-01', cleared: false, notes: { disease: false, joint: false } })],
    ['held (refer, not yet checked)', () => setReadiness({ tier: 'refer', date: '2026-12-01', cleared: false, notes: { disease: true, joint: false } })],
    [
      'unanswered',
      () => {
        Storage.removeItemSync(READINESS_KEY);
        resetReadinessCache();
      },
    ],
  ])('%s: no push-up row, one plain line, the walk and both stretches stay', async (_state, arrange) => {
    arrange();
    await open();
    expect(screen.getByTestId('break-walk-start')).toBeOnTheScreen();
    await toExtras();
    expect(screen.queryByTestId('break-extra-incline-pushup')).toBeNull();
    expect(screen.getByTestId('break-pushups-held')).toHaveTextContent('Push-ups come back once the readiness check clears you.');
    expect(screen.getByTestId('break-extra-hip-flexor')).toBeOnTheScreen();
    expect(screen.getByTestId('break-extra-doorway-chest')).toBeOnTheScreen();
    expect(deskBreakMoves({ pushups: false }).map((m) => m.id)).toEqual(['hip-flexor', 'doorway-chest']);
    // The stretches still open their move screens, hurt link and all.
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    expect(name()).toBe('Half-kneeling hip-flexor stretch');
    expect(screen.getByTestId('extra-hurt')).toBeOnTheScreen();
  });

  it('a held user cleared while the break is open gets the push-up row back', async () => {
    setReadiness({ tier: 'hold', date: '2026-12-01', cleared: false, notes: { disease: false, joint: false } });
    await open();
    await toExtras();
    expect(screen.queryByTestId('break-extra-incline-pushup')).toBeNull();
    await act(async () => setReadiness({ tier: 'hold', date: '2026-12-01', cleared: true, notes: { disease: false, joint: false } }));
    expect(screen.getByTestId('break-extra-incline-pushup')).toBeOnTheScreen();
    expect(screen.queryByTestId('break-pushups-held')).toBeNull();
  });
});

describe('the extras step', () => {
  it('"Extras, if you like": three rows with name and dose, labelled, 56 dp', async () => {
    await open();
    await toExtras();
    expect(within(screen.getByTestId('break-extras')).getByText('Extras, if you like')).toBeOnTheScreen();
    for (const m of deskBreakMoves()) {
      const row = screen.getByTestId(`break-extra-${m.id}`);
      expect(textOf(row)).toContain(m.name);
      expect(textOf(row)).toContain(m.dose);
      expect(row.props.accessibilityRole).toBe('button');
      expect(row.props.accessibilityLabel).toBe(`${m.name}, ${doseSpoken(m)}`);
      expect(flat(row).minHeight).toBeGreaterThanOrEqual(56);
    }
  });

  it('the push-up opens the one-move screen with its cue and dose; Done per set; Back to extras shows it done', async () => {
    await open();
    await toExtras();
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    expect(name()).toBe('Wall push-up');
    expect(screen.getByTestId('extra-dose')).toHaveTextContent('1–2 sets of up to 12, stop with 2–3 left');
    expect(screen.getByTestId('extra-dose').props.accessibilityLabel).toBe('1 to 2 sets of up to 12, stop with 2 to 3 left');
    expect(screen.getByTestId('extra-cue')).toHaveTextContent(/Hands on a wall at shoulder height/);
    expect(screen.getByTestId('extra-look')).toBeOnTheScreen();
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Set 1 of 2 · up to 12, stop with 2–3 left');
    expect(screen.queryByTestId('extra-start')).toBeNull();
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
    expect(textOf(screen.getByTestId('extra-move-done'))).toBe('Done');
    await fireEvent.press(screen.getByTestId('break-move-back'));
    expect(screen.getByTestId('break-extra-incline-pushup-done')).toHaveTextContent(/Wall push-up · done/);
    expect(checkOf('break-extra-incline-pushup-done')).toBe('check_circle');
    expect(screen.getByTestId('break-extra-incline-pushup').props.accessibilityLabel).toBe('Wall push-up · done');
  });

  it('the hip-flexor stretch: per-side countdowns, Left then Right, each ending in the vibration', async () => {
    await open();
    await toExtras();
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    expect(name()).toBe('Half-kneeling hip-flexor stretch');
    expect(screen.getByTestId('extra-cue')).toHaveTextContent(BLOCK.stretches.find((s) => s.id === 'hip-flexor')!.cue);
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Left side · 0:30');
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Right side · 0:30');
    expect(screen.getByTestId('extra-start').props.accessibilityLabel).toBe('Start Left side, 30 seconds');
    await fireEvent.press(screen.getByTestId('extra-start'));
    expect(screen.getByTestId('extra-remaining')).toHaveTextContent('0:30');
    await advance(30_000);
    expect(vibrate).toHaveBeenLastCalledWith(END_VIBRATION);
    expect(screen.getByTestId('extra-start').props.accessibilityLabel).toBe('Start Right side, 30 seconds');
    await fireEvent.press(screen.getByTestId('extra-start'));
    await advance(30_000);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(textOf(screen.getByTestId('extra-step-1'))).toContain('Right side · done');
  });

  it('half done is not done: the hip flexor with only its left side, the push-up with only Set 1', async () => {
    await open();
    await toExtras();
    const notDone = (id: string, nameOf: string) => {
      expect(screen.queryByTestId(`break-extra-${id}-done`)).toBeNull();
      const row = screen.getByTestId(`break-extra-${id}`);
      expect(row.props.accessibilityLabel).not.toMatch(/· done/);
      expect(textOf(row)).not.toMatch(/· done/);
      expect(textOf(row)).toContain(nameOf);
    };
    // The hip flexor: Left side held to its end, then Back to extras
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    await fireEvent.press(screen.getByTestId('extra-start'));
    await advance(30_000);
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Left side · done');
    expect(screen.queryByTestId('extra-move-done')).toBeNull();
    await fireEvent.press(screen.getByTestId('break-move-back'));
    notDone('hip-flexor', 'Half-kneeling hip-flexor stretch');
    // The push-up: Set 1 done, Set 2 not
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    expect(screen.queryByTestId('extra-move-done')).toBeNull();
    await fireEvent.press(screen.getByTestId('break-move-back'));
    notDone('incline-pushup', 'Wall push-up');
    // Coming back finishes them: then they're done
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-1'));
    await fireEvent.press(screen.getByTestId('break-move-back'));
    expect(screen.getByTestId('break-extra-incline-pushup-done')).toBeOnTheScreen();
    expect(screen.queryByTestId('break-extra-hip-flexor-done')).toBeNull();
  });

  it('the doorway chest stretch: one hold, its cue', async () => {
    await open();
    await toExtras();
    await fireEvent.press(screen.getByTestId('break-extra-doorway-chest'));
    expect(name()).toBe('Doorway chest stretch');
    expect(screen.getByTestId('extra-cue')).toHaveTextContent(BLOCK.stretches.find((s) => s.id === 'doorway-chest')!.cue);
    expect(textOf(screen.getByTestId('extra-step-0'))).toContain('Hold · 0:30');
  });

  it('Skip this one: back to the list, the row says skipped; Back to extras mid-hold cancels it', async () => {
    await open();
    await toExtras();
    await fireEvent.press(screen.getByTestId('break-extra-doorway-chest'));
    expect(screen.getByTestId('break-move-skip')).toHaveTextContent('Skip this one');
    await fireEvent.press(screen.getByTestId('break-move-skip'));
    expect(screen.getByTestId('break-extra-doorway-chest')).toHaveTextContent(/Doorway chest stretch · skipped/);
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    await fireEvent.press(screen.getByTestId('extra-start'));
    await fireEvent.press(screen.getByTestId('break-move-back'));
    await advance(60_000);
    expect(vibrate).not.toHaveBeenCalled();
    expect(textOf(screen.getByTestId('break-extra-hip-flexor'))).toContain('Half-kneeling hip-flexor stretch');
  });

  it('Done skips the whole step: the calm end, and Back to Move leaves', async () => {
    const { onLeave } = await open();
    await toExtras();
    expect(screen.getByTestId('break-extras-done')).toHaveTextContent('Done');
    expect(screen.getByTestId('break-extras-done').props.accessibilityLabel).toBe('Done, finish the break');
    await fireEvent.press(screen.getByTestId('break-extras-done'));
    expect(screen.getByTestId('break-end')).toBeOnTheScreen();
    expect(screen.getByText('Break done')).toBeOnTheScreen();
    expect(screen.getByTestId('break-back')).toHaveTextContent('Back to Move');
    expect(onLeave).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('break-back'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('leaving and the hurt link', () => {
  it.each([
    ['the walk', async () => undefined],
    ['the running walk', async () => fireEvent.press(screen.getByTestId('break-walk-start'))],
    ['the extras', toExtras],
    [
      'a move',
      async () => {
        await toExtras();
        await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
      },
    ],
  ])('Stop here on %s leaves at once', async (_where, go) => {
    const { onLeave } = await open();
    await go();
    expect(screen.getByTestId('break-stop')).toHaveTextContent('Stop here');
    await fireEvent.press(screen.getByTestId('break-stop'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('"Stop if it hurts" sits on the push-up and stretch screens and opens the stop signs', async () => {
    await open();
    await toExtras();
    for (const id of BREAK_EXTRA_IDS) {
      await fireEvent.press(screen.getByTestId(`break-extra-${id}`));
      const link = screen.getByTestId('extra-hurt');
      expect(link).toHaveTextContent('Stop if it hurts (pain, not just effort)');
      expect(link.props.accessibilityRole).toBe('link');
      expect(link.props.accessibilityHint).toBe(copy['extra.hurt.a11y.hint']);
      expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
      await fireEvent.press(link);
      expect(screen.getByTestId('stop-signs-panel')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('stop-signs-close'));
      expect(screen.queryByTestId('stop-signs-panel')).toBeNull();
      await fireEvent.press(screen.getByTestId('break-move-back'));
    }
  });
});

describe('keep-awake and nothing written', () => {
  it('its own tag while open, let go on unmount; never the gym day\'s or the extra\'s', async () => {
    expect(new Set([BREAK_KEEP_AWAKE_TAG, KEEP_AWAKE_TAG, EXTRA_KEEP_AWAKE_TAG]).size).toBe(3);
    const { view } = await open();
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith(BREAK_KEEP_AWAKE_TAG);
    await view.unmount();
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith(BREAK_KEEP_AWAKE_TAG);
    for (const m of [keepAwake.activateKeepAwakeAsync, keepAwake.deactivateKeepAwake]) {
      expect(m).not.toHaveBeenCalledWith(KEEP_AWAKE_TAG);
      expect(m).not.toHaveBeenCalledWith(EXTRA_KEEP_AWAKE_TAG);
    }
  });

  it('a whole break with no ladder answer or surface pick writes nothing: no kv, no fetch, no notification', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    await advance(WALK_MS);
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    await fireEvent.press(screen.getByTestId('extra-rep-done-0'));
    await fireEvent.press(screen.getByTestId('break-move-back'));
    await fireEvent.press(screen.getByTestId('break-extra-doorway-chest'));
    await fireEvent.press(screen.getByTestId('extra-start'));
    await advance(30_000);
    await fireEvent.press(screen.getByTestId('break-move-back'));
    await fireEvent.press(screen.getByTestId('break-extras-done'));
    await fireEvent.press(screen.getByTestId('break-back'));
    expect(setItem).not.toHaveBeenCalled();
    expect(setItemAsync).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notif.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(notif.presentNotificationAsync).not.toHaveBeenCalled();
  });
});

describe.each([
  ['1.0', 1],
  ['2.0', 2],
] as const)('cover 360 dp at %s', (_n, fontScale) => {
  beforeEach(() => setDims({ width: 360, height: 840, fontScale }));

  it('the bottom inset; 56 dp for Start, I\'m back, the rows, Done, Skip and Stop; the countdown on one line', async () => {
    await open();
    expect(flat(screen.getByTestId('break-screen'))).toMatchObject({ paddingBottom: 48, paddingTop: 24 });
    for (const id of ['break-walk-start', 'break-stop']) {
      expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(56);
      expect(screen.getByTestId(id).props.accessibilityLabel).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId('break-walk-start'));
    const time = screen.getByTestId('break-walk-remaining');
    expect(time.props.numberOfLines).toBe(1);
    expect(flat(time).fontVariant).toEqual(['tabular-nums']);
    expect(flat(screen.getByTestId('break-walk-back')).minHeight).toBeGreaterThanOrEqual(56);
    await fireEvent.press(screen.getByTestId('break-walk-back'));
    for (const id of [...BREAK_EXTRA_IDS.map((x) => `break-extra-${x}`), 'break-extras-done', 'break-stop']) {
      expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(56);
      expect(screen.getByTestId(id).props.accessibilityLabel).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId('break-extra-hip-flexor'));
    for (const id of ['break-move-back', 'break-move-skip', 'break-stop', 'extra-start']) {
      expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(56);
    }
    for (const id of ['extra-hurt', 'extra-look']) expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(48);
  });

  it(fontScale > 1.3 ? 'the buttons stack, each its own full row' : 'the buttons share rows and wrap', async () => {
    await open();
    await toExtras();
    const check = (ids: string[]) => {
      for (const id of ids) {
        const s = flat(screen.getByTestId(id));
        if (fontScale > 1.3) expect(s.flexBasis).toBe('100%');
        else expect(s.flexBasis).toBeUndefined();
      }
      expect(flat(screen.getByTestId('break-nav'))).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    };
    check(['break-extras-done', 'break-stop']);
    await fireEvent.press(screen.getByTestId('break-extra-incline-pushup'));
    check(['break-move-back', 'break-move-skip', 'break-stop']);
    // The rows' words wrap instead of being cut.
    await fireEvent.press(screen.getByTestId('break-move-back'));
    const words = within(screen.getByTestId('break-extra-hip-flexor')).getByText('Half-kneeling hip-flexor stretch');
    expect(words.props.numberOfLines).toBeUndefined();
  });
});
