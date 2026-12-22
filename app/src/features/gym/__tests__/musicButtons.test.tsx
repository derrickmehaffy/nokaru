/**
 * Music buttons on gym screens (media controls level 1, owner Q6): Previous · Play or pause · Next,
 * three icon-only 56 dp buttons that press a media key (modules/nokaru-media-keys, mocked here).
 * Off by default. On, they show in the rest bar (the cover's one-row bar, the bar opened, the inner
 * pane's footer), a running warm-up or finisher, and the running incline walk; never on a strength
 * row. The setting is a device kv flag: never an outbox op, never synced, not on the connector.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PixelRatio, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { useGymsNotice } from '@/features/gyms/notice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { MusicButtonsRow } from '../MusicButtonsRow';
import { saveSession } from '../data';
import { DRAFT_KEY } from '../draft';
import { GymDayScreen, paneFooterEstimate, restDockEstimate } from '../GymDayScreen';
import { createWalkDraft, planWalk, saveWalkDraft, WALK_KEY } from '../incline';
import { InclineWalkScreen } from '../InclineWalkScreen';
import { MUSIC_BUTTONS_KEY, musicButtonsOn, resetMusicButtonsCache, setMusicButtons } from '../musicButtons';
import { MUSIC_ROW_WIDTH, pressMediaKey } from '../MusicRow';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('../../../../modules/nokaru-media-keys', () => ({ __esModule: true, send: jest.fn(() => true) }));
const send = (jest.requireMock('../../../../modules/nokaru-media-keys') as { send: jest.Mock }).send;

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

const T = Date.parse('2026-11-29T18:00:00.000Z');
const COVER = { width: 360, height: 840 };
const INNER = { width: 752, height: 835 };
const MIN = 60_000;

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  setClock(() => Date.now());
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  for (const k of [DRAFT_KEY, SETUP_SEEN_KEY, WALK_KEY, MUSIC_BUTTONS_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetMusicButtonsCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  send.mockReset();
  send.mockReturnValue(true);
});
afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const k of [DRAFT_KEY, WALK_KEY, MUSIC_BUTTONS_KEY]) Storage.removeItemSync(k);
  resetMusicButtonsCache();
});

const wrap = (node: React.ReactElement) => {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } };
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>{node}</ThemeProvider>
    </SafeAreaProvider>
  );
};
const openDay = () => render(wrap(<GymDayScreen db={db} />));

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
function descendants(el: El): El[] {
  const kids = ((el.children ?? []) as (El | string)[]).filter((c): c is El => typeof c === 'object');
  return kids.flatMap((c) => [c, ...descendants(c)]);
}
const isInside = (el: El, ancestor: El) => {
  for (let p: El | null = el; p; p = p.parent as El | null) if (p === ancestor) return true;
  return false;
};
/** Every music button anywhere on screen. */
const musicButtons = () => screen.queryAllByTestId(/-music-(previous|play-pause|next)$/);
const BUTTONS = [
  ['previous', 'Previous track', 'previous'],
  ['play-pause', 'Play or pause', 'playPause'],
  ['next', 'Next track', 'next'],
] as const;

/** The row `id`: three buttons in order, each icon-only, at least 56 dp, with its spoken label. */
function expectRow(id: string) {
  const row = screen.getByTestId(id);
  expect(flat(row)).toMatchObject({ flexDirection: 'row' });
  for (const [suffix, label] of BUTTONS) {
    const b = screen.getByTestId(`${id}-${suffix}`);
    expect(isInside(b, row)).toBe(true);
    expect(b.props.accessibilityRole).toBe('button');
    expect(b.props.accessibilityLabel).toBe(label);
    // Icon-only: no hint, no toggled state (the keys have no play state to show).
    expect(b.props.accessibilityHint).toBeUndefined();
    expect(b.props.accessibilityState?.checked).toBeUndefined();
    const s = flat(b);
    expect(s.minHeight as number).toBeGreaterThanOrEqual(56);
    expect(s.minWidth as number).toBeGreaterThanOrEqual(56);
    expect(s.paddingHorizontal).toBe(0);
    // No visible words: only the icon glyph.
    const texts = descendants(b).filter((d) => d.type === 'Text');
    expect(texts.map((t) => t.props.accessible)).toEqual([false]);
  }
  return row;
}

/** A running 25-minute walk (week 5: twelve strength sessions first). */
function runningWalk() {
  for (let i = 1; i <= 12; i++) {
    saveSession(db, {
      clientId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      localDate: '2026-11-20',
      startedAt: new Date(T - (40 - i) * 86_400_000).toISOString(),
      endedAt: new Date(T - (40 - i) * 86_400_000 + 50 * MIN).toISOString(),
      sequenceNo: i,
      sets: [{ exerciseId: 'leg-press', swapId: null, setIndex: 1, warmup: false, weight: 90, unit: 'lb', reps: 10, done: true }],
      cardio: [],
    });
  }
  saveWalkDraft(
    createWalkDraft({
      clientId: 'a0000000-0000-4000-8000-000000000001',
      sequenceNo: 13,
      gymClientId: null,
      plan: planWalk(db, { sequenceNo: 13, equipment: { treadmill: { maxInclinePct: 12 } } }),
      now: T,
    }),
  );
}
async function openWalk() {
  const view = await render(wrap(<InclineWalkScreen db={db} onDone={jest.fn()} keepAwake={false} />));
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

describe('off by default', () => {
  it('nothing stored: off, and no music row anywhere on the gym day, resting or on cardio', async () => {
    expect(Storage.getItemSync(MUSIC_BUTTONS_KEY)).toBeNull();
    expect(musicButtonsOn()).toBe(false);
    await openDay();
    expect(musicButtons()).toEqual([]);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(screen.queryByTestId('rest-music')).toBeNull();
    await fireEvent.press(screen.getByTestId('rest-expand'));
    expect(screen.getByTestId('rest-sub')).toBeOnTheScreen();
    expect(screen.queryByTestId('rest-music')).toBeNull();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    expect(screen.getByTestId('warmup-card-stop')).toBeOnTheScreen();
    expect(screen.queryByTestId('warmup-card-music')).toBeNull();
    expect(musicButtons()).toEqual([]);
    // The dock's room is the one row's, as before.
    expect(restDockEstimate(1, 0, false)).toBe(restDockEstimate(1, 0));
  });

  it('nor on the inner pane footer, nor the incline walk', async () => {
    setDims({ ...INNER, fontScale: 1 });
    const day = await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
    expect(musicButtons()).toEqual([]);
    await act(async () => day.unmount());
    setDims({ ...COVER, fontScale: 1 });
    runningWalk();
    await openWalk();
    expect(screen.getByTestId('walk-pause')).toBeOnTheScreen();
    expect(screen.queryByTestId('walk-music')).toBeNull();
  });
});

describe('on', () => {
  beforeEach(() => setMusicButtons(true));

  it.each([1, 2])("the cover's one-row rest bar at %s×: the row under the line, 56 dp, nothing clipped, +30 s and Skip still 48 dp", async (fs) => {
    setDims({ ...COVER, fontScale: fs });
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fs);
    await openDay();
    expect(screen.queryByTestId('rest-music')).toBeNull(); // not resting
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const panel = screen.getByTestId('rest-panel');
    const row = expectRow('rest-music');
    expect(isInside(row, panel)).toBe(true);
    expect(isInside(panel, screen.getByTestId('rest-dock'))).toBe(true);
    // Its own line, last in the bar (under the words and buttons), centred; the bar wraps to it.
    const kids = (panel.children as El[]).filter((c) => typeof c === 'object');
    expect(kids[kids.length - 1]).toBe(row);
    expect(flat(panel)).toMatchObject({ flexWrap: 'wrap' });
    expect(flat(row)).toMatchObject({ width: '100%', justifyContent: 'center' });
    // Three 56 dp buttons and their gaps fit the cover's bar: 360 less the dock's 16 dp margins, the
    // bar's border and padding (1 + 12 + 4 + 1).
    expect(MUSIC_ROW_WIDTH).toBe(184);
    expect(MUSIC_ROW_WIDTH).toBeLessThanOrEqual(360 - 32 - 18);
    // The line's own buttons keep their 48 dp.
    for (const id of ['rest-add', 'rest-skip']) {
      expect(flat(screen.getByTestId(id)).minHeight).toBeGreaterThanOrEqual(48);
      expect(isInside(screen.getByTestId(id), row)).toBe(false);
    }
    // Nothing in the dock is cut: no fixed height, no max height, no overflow, one-line text only
    // where it was (the next exercise's name).
    const dock = screen.getByTestId('rest-dock');
    for (const v of [dock, ...descendants(dock)]) {
      const s = flat(v);
      expect({ id: v.props.testID, height: s.height, maxHeight: s.maxHeight, overflow: s.overflow }).toEqual({
        id: v.props.testID,
        height: undefined,
        maxHeight: undefined,
        overflow: undefined,
      });
    }
    // Never on a strength row.
    expect(musicButtons().every((b) => isInside(b, row))).toBe(true);
  });

  it('the cover bar opened (the full bar) keeps the row at its bottom', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent.press(screen.getByTestId('rest-expand'));
    expect(screen.getByTestId('rest-sub')).toBeOnTheScreen();
    const panel = screen.getByTestId('rest-panel');
    const row = expectRow('rest-music');
    const kids = (panel.children as El[]).filter((c) => typeof c === 'object');
    expect(kids[kids.length - 1]).toBe(row);
    // A press on a music button is the button's, never the bar's collapse.
    await fireEvent.press(screen.getByTestId('rest-music-next'));
    expect(send).toHaveBeenCalledWith('next');
    expect(screen.getByTestId('rest-sub')).toBeOnTheScreen();
  });

  it("the inner screen's full rest bar (the pane's footer)", async () => {
    setDims({ ...INNER, fontScale: 1 });
    await openDay();
    expect(screen.queryByTestId('rest-music')).toBeNull();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.getByTestId('rest-sub')).toBeOnTheScreen();
    const row = expectRow('rest-music');
    expect(isInside(row, screen.getByTestId('gym-pane-footer'))).toBe(true);
    expect(isInside(screen.getByTestId('finish-save'), row)).toBe(false);
  });

  it('a running warm-up and finisher: the row while running, gone once stopped; never before Start', async () => {
    await openDay();
    expect(screen.queryByTestId('warmup-card-music')).toBeNull();
    await fireEvent.press(screen.getByTestId('warmup-card-start'));
    const row = expectRow('warmup-card-music');
    expect(isInside(row, screen.getByTestId('warmup-card'))).toBe(true);
    await fireEvent.press(screen.getByTestId('warmup-card-music-play-pause'));
    expect(send).toHaveBeenCalledWith('playPause');
    await fireEvent.press(screen.getByTestId('warmup-card-stop'));
    expect(screen.queryByTestId('warmup-card-music')).toBeNull();

    expect(screen.queryByTestId('finisher-card-music')).toBeNull();
    await fireEvent.press(screen.getByTestId('finisher-card-start'));
    expectRow('finisher-card-music');
    expect(isInside(screen.getByTestId('finisher-card-music'), screen.getByTestId('finisher-card'))).toBe(true);
    // Only the running row has it: no strength row does.
    expect(musicButtons().every((b) => isInside(b, screen.getByTestId('finisher-card')))).toBe(true);
  });

  it("the incline walk's running screen: the row between Pause and End", async () => {
    runningWalk();
    await openWalk();
    expect(screen.getByTestId('walk-pause')).toBeOnTheScreen();
    const row = expectRow('walk-music');
    const bottom = screen.getByTestId('walk-bottom');
    expect(isInside(row, bottom)).toBe(true);
    const kids = (bottom.children as El[]).filter((c) => typeof c === 'object');
    expect(kids.indexOf(row)).toBe(kids.indexOf(screen.getByTestId('walk-end')) - 1);
    await fireEvent.press(screen.getByTestId('walk-music-previous'));
    expect(send).toHaveBeenCalledWith('previous');
  });

  it('each button sends its own key, once per tap', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    for (const [suffix, , key] of BUTTONS) {
      send.mockClear();
      await fireEvent.press(screen.getByTestId(`rest-music-${suffix}`));
      expect(send.mock.calls).toEqual([[key]]);
    }
  });

  it('a send that fails (false, or a throw) does nothing visible and throws nothing', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    const before = screen.toJSON();
    send.mockReturnValue(false);
    await fireEvent.press(screen.getByTestId('rest-music-play-pause'));
    send.mockImplementation(() => {
      throw new Error('no audio service');
    });
    await fireEvent.press(screen.getByTestId('rest-music-next'));
    expect(() => pressMediaKey('previous')).not.toThrow();
    expect(send).toHaveBeenCalledTimes(3);
    expect(screen.toJSON()).toEqual(before);
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
  });

  it("the dock's room counts the row from the start, and a taller measure still grows it", async () => {
    // The estimate: the one-row bar plus the 56 dp row and its 4 dp gap; the full bar's plus 56 + 8.
    expect(restDockEstimate(1, 0, true)).toBe(restDockEstimate(1, 0) + 60);
    expect(restDockEstimate(2, 0, true)).toBe(restDockEstimate(2, 0) + 60);
    expect(paneFooterEstimate(1, 0, Infinity, true)).toBe(paneFooterEstimate(1, 0) + 64);
    await openDay();
    const pad = () => (StyleSheet.flatten(screen.getByTestId('gym-day-list').props.contentContainerStyle as never) as { paddingBottom: number }).paddingBottom;
    expect(pad()).toBe(restDockEstimate(1, 0, true) + 48);
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent(screen.getByTestId('rest-dock'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 160.2 } } });
    expect(pad()).toBe(161 + 48);
    // Turned off mid-visit: the room never shrinks (the list's end doesn't move).
    await act(async () => setMusicButtons(false));
    expect(screen.queryByTestId('rest-music')).toBeNull();
    expect(pad()).toBe(161 + 48);
  });

  it('a voice toast floats above the taller dock, never over it', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    await fireEvent(screen.getByTestId('rest-dock'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 150 } } });
    const room = (StyleSheet.flatten(screen.getByTestId('gym-day-list').props.contentContainerStyle as never) as { paddingBottom: number }).paddingBottom - 48;
    expect(room).toBe(Math.max(150, restDockEstimate(1, 0, true)));
    await act(async () => useGymsNotice.getState().show({ message: 'Saved' }));
    expect(flat(screen.getByTestId('gym-toast-layer')).bottom).toBe(room);
    await act(async () => useGymsNotice.getState().hide());
  });
});

describe('the setting (Settings › Gym)', () => {
  it('a switch row, off by default; on stores 1 and survives a re-read; off stores 0', async () => {
    await render(wrap(<MusicButtonsRow />));
    const row = screen.getByTestId('music-buttons-row');
    expect(row.props.accessibilityRole).toBe('switch');
    expect(row.props.accessibilityLabel).toBe("Music buttons on gym screens, Play, pause and skip for the music app you're using");
    expect(row.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(row);
    expect(Storage.getItemSync(MUSIC_BUTTONS_KEY)).toBe('1');
    expect(screen.getByTestId('music-buttons-row').props.accessibilityState).toMatchObject({ checked: true });
    resetMusicButtonsCache();
    expect(musicButtonsOn()).toBe(true);
    await fireEvent.press(screen.getByTestId('music-buttons-row'));
    expect(Storage.getItemSync(MUSIC_BUTTONS_KEY)).toBe('0');
    resetMusicButtonsCache();
    expect(musicButtonsOn()).toBe(false);
  });

  it('turned on mid-rest, the row shows at once; off again, it goes', async () => {
    await openDay();
    await fireEvent.press(screen.getByTestId('toggle-leg-press-0'));
    expect(screen.queryByTestId('rest-music')).toBeNull();
    await act(async () => setMusicButtons(true));
    expect(screen.getByTestId('rest-music')).toBeOnTheScreen();
    await act(async () => setMusicButtons(false));
    expect(screen.queryByTestId('rest-music')).toBeNull();
  });

  it('never in the outbox or the profile PUT: only its own code and the preferences sync name it', async () => {
    await render(wrap(<MusicButtonsRow />));
    await fireEvent.press(screen.getByTestId('music-buttons-row'));
    expect(Storage.getItemSync(MUSIC_BUTTONS_KEY)).toBe('1');
    expect(listOps(db)).toHaveLength(0);
    // Only the preference's own module, its switch and the gym screens' row read it, and the
    // preferences sync (preferences.md §2: its own PATCH, behind app-config `preferences`).
    const src = path.resolve(__dirname, '../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name) && /musicButtons|MUSIC_BUTTONS_KEY|gym\.musicButtons/.test(fs.readFileSync(p, 'utf8'))) {
          hits.push(path.relative(src, p));
        }
      }
    };
    walk(src);
    expect(hits.sort()).toEqual(
      // + the export's phone-only settings allowlist (#1028): read into the user's own export file only
      ['features/export/phoneOnly/sources.ts', 'features/gym/GymDayScreen.tsx', 'features/gym/MusicRow.tsx', 'features/gym/musicButtons.ts', 'features/gym/MusicButtonsRow.tsx', 'features/preferences/prefs.ts'].sort(),
    );
  });
});
