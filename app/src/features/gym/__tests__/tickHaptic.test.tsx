/**
 * "Vibrate when you tick a set": one light confirm pulse when a working set goes from not done to
 * done by tap on the gym day. Android's performHapticFeedback (expo-haptics'
 * performAndroidHapticsAsync, mocked here), which follows the system's touch-feedback setting:
 * CONFIRM from API 30, CONTEXT_CLICK before. Never a warm-up or an untick (voice, "Log as planned"
 * and SessionEdit ticks: live/__tests__/gymDay, restActionScreen and sessionEditScreen). The setting
 * is a device kv flag, on by default: never an outbox op, never synced, not on the connector.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SLOTS } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import pkg from '../../../../package.json';
import NOTICES from '../../../../THIRD_PARTY_NOTICES.md';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '../draft';
import { EXACT_ASK_KEY } from '../exactAlarm';
import { GymDayScreen } from '../GymDayScreen';
import { setTickHaptic, tickHapticType } from '../haptics';
import type { SlotId } from '../library';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { resetTickVibrateCache, setTickVibrate, TICK_VIBRATE_KEY, tickVibrateOn } from '../tickVibrate';
import { TickVibrateRow } from '../TickVibrateRow';

jest.mock('expo-haptics', () => ({
  __esModule: true,
  AndroidHaptics: { Confirm: 'confirm', Context_Click: 'context-click' },
  performAndroidHapticsAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
}));
const hapticsModule = jest.requireMock<Record<string, unknown>>('expo-haptics');
/** The module's functions (its AndroidHaptics enum aside). */
const haptics = Object.fromEntries(Object.entries(hapticsModule).filter(([, v]) => jest.isMockFunction(v))) as Record<string, jest.Mock>;
const perform = haptics.performAndroidHapticsAsync;

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 840, scale: 3, fontScale: 1 }),
}));

const T = Date.parse('2026-11-29T18:00:00.000Z');
const NO_LAST_USED = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, string | null>;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };

/** Session 4: plan week 2, two working sets per lift, each with its warm-up row first. */
const week2 = (): GymDraft =>
  createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000aa', sequenceNo: 4, localDate: '2026-11-29', now: T, gym: null, lastUsed: NO_LAST_USED, last: {} });

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  // The phone: Android 14. The exact-alarm ask is answered, so no sheet covers the rows.
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
  for (const k of [DRAFT_KEY, TICK_VIBRATE_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  Storage.setItemSync(EXACT_ASK_KEY, 'declined');
  resetTickVibrateCache();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  for (const m of Object.values(haptics)) m.mockReset();
  perform.mockResolvedValue(undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const k of [DRAFT_KEY, EXACT_ASK_KEY, TICK_VIBRATE_KEY]) Storage.removeItemSync(k);
  resetTickVibrateCache();
});

const openDay = async () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <GymDayScreen db={db} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
/** Leg press's rows in the stored draft. */
const legRows = () => loadDraft()!.exercises['leg-press'].sets.map((s, i) => ({ i, warmup: s.warmup, done: s.done }));
const tap = (i: number) => fireEvent.press(screen.getByTestId(`toggle-leg-press-${i}`));
/** Every haptic the module was asked for, of any kind. */
const anyHaptic = () => Object.values(haptics).reduce((n, m) => n + m.mock.calls.length, 0);

describe('the gym day: a working set ticked by tap', () => {
  it('one light confirm pulse per tick, through performAndroidHapticsAsync only', async () => {
    saveDraft(week2());
    await openDay();
    const working = legRows().filter((r) => !r.warmup);
    expect(working.length).toBeGreaterThanOrEqual(2);
    await tap(working[0].i);
    expect(legRows()[working[0].i].done).toBe(true);
    expect(perform.mock.calls).toEqual([['confirm']]);
    await tap(working[1].i);
    expect(perform.mock.calls).toEqual([['confirm'], ['confirm']]);
    // Never the Vibrator's kinds, which ignore the touch-feedback setting.
    expect(anyHaptic()).toBe(2);
  });

  it('a warm-up tick: nothing', async () => {
    saveDraft(week2());
    await openDay();
    const warm = legRows().filter((r) => r.warmup);
    expect(warm.length).toBeGreaterThan(0);
    for (const r of warm) await tap(r.i);
    expect(legRows().filter((r) => r.warmup).every((r) => r.done)).toBe(true);
    expect(anyHaptic()).toBe(0);
  });

  it('an untick: nothing; ticked again, one pulse', async () => {
    saveDraft(week2());
    await openDay();
    const i = legRows().find((r) => !r.warmup)!.i;
    await tap(i);
    expect(perform).toHaveBeenCalledTimes(1);
    await tap(i);
    expect(legRows()[i].done).toBe(false);
    expect(perform).toHaveBeenCalledTimes(1);
    await tap(i);
    expect(perform).toHaveBeenCalledTimes(2);
  });

  it('with "Vibrate when you tick a set" off: nothing, and the tick still happens', async () => {
    setTickVibrate(false);
    saveDraft(week2());
    await openDay();
    const i = legRows().find((r) => !r.warmup)!.i;
    await tap(i);
    expect(legRows()[i].done).toBe(true);
    expect(anyHaptic()).toBe(0);
  });

  it('a haptic that fails (a rejection, or a throw) changes nothing on screen', async () => {
    saveDraft(week2());
    await openDay();
    const [a, b] = legRows().filter((r) => !r.warmup);
    perform.mockRejectedValueOnce(new Error('HapticTypeNotSupported'));
    await tap(a.i);
    perform.mockImplementationOnce(() => {
      throw new Error('no native module');
    });
    await tap(b.i);
    expect(legRows()[a.i].done).toBe(true);
    expect(legRows()[b.i].done).toBe(true);
    expect(screen.getByTestId('rest-panel')).toBeOnTheScreen();
  });
});

describe('the wrapper (gym/haptics.ts)', () => {
  it('Android 11 and up: CONFIRM; Android 8 to 10: CONTEXT_CLICK (CONFIRM throws there)', () => {
    expect(tickHapticType(34)).toBe('confirm');
    expect(tickHapticType(30)).toBe('confirm');
    expect(tickHapticType(29)).toBe('context-click');
    expect(tickHapticType(26)).toBe('context-click');
    expect(tickHapticType('17.0')).toBe('context-click'); // not an Android API level
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(28);
    setTickHaptic();
    expect(perform.mock.calls).toEqual([['context-click']]);
  });

  it('off Android: a no-op', () => {
    for (const os of ['ios', 'web'] as const) {
      jest.replaceProperty(Platform, 'OS', os);
      setTickHaptic();
    }
    expect(anyHaptic()).toBe(0);
  });

  it('the setting off: a no-op; on again: one pulse', () => {
    setTickVibrate(false);
    setTickHaptic();
    expect(anyHaptic()).toBe(0);
    setTickVibrate(true);
    setTickHaptic();
    expect(perform.mock.calls).toEqual([['confirm']]);
  });

  it('never throws: a synchronous throw or a rejection is swallowed', async () => {
    perform.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => setTickHaptic()).not.toThrow();
    perform.mockRejectedValueOnce(new Error('boom'));
    expect(() => setTickHaptic()).not.toThrow();
    // The rejection is caught (an unhandled one would fail the run).
    await Promise.resolve();
    expect(perform).toHaveBeenCalledTimes(2);
  });
});

describe('the setting (Settings › Gym)', () => {
  it('on by default: nothing stored reads on', () => {
    expect(Storage.getItemSync(TICK_VIBRATE_KEY)).toBeNull();
    expect(tickVibrateOn()).toBe(true);
  });

  it('a switch row, on by default; off stores 0 and survives a re-read; on stores 1', async () => {
    await render(
      <ThemeProvider>
        <TickVibrateRow />
      </ThemeProvider>,
    );
    const row = screen.getByTestId('tick-vibrate-row');
    expect(row.props.accessibilityRole).toBe('switch');
    expect(row.props.accessibilityLabel).toBe('Vibrate when you tick a set, A short buzz when a set is done');
    expect(row.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(row);
    expect(Storage.getItemSync(TICK_VIBRATE_KEY)).toBe('0');
    expect(screen.getByTestId('tick-vibrate-row').props.accessibilityState).toMatchObject({ checked: false });
    resetTickVibrateCache();
    expect(tickVibrateOn()).toBe(false);
    await fireEvent.press(screen.getByTestId('tick-vibrate-row'));
    expect(Storage.getItemSync(TICK_VIBRATE_KEY)).toBe('1');
    resetTickVibrateCache();
    expect(tickVibrateOn()).toBe(true);
  });

  it('never in the outbox or the profile PUT: only its own code and the preferences sync name it', async () => {
    await render(
      <ThemeProvider>
        <TickVibrateRow />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByTestId('tick-vibrate-row'));
    expect(Storage.getItemSync(TICK_VIBRATE_KEY)).toBe('0');
    expect(listOps(db)).toHaveLength(0);
    // Only the preference's own module, its switch, the haptic wrapper, Settings' placement and the
    // copy's keys (settings.tickVibrate) name it, and the preferences sync (preferences.md §2: its own
    // PATCH, behind app-config `preferences`).
    const src = path.resolve(__dirname, '../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name) && /tickVibrate|TICK_VIBRATE_KEY|gym\.tickVibrate|TickVibrate/.test(fs.readFileSync(p, 'utf8'))) {
          hits.push(path.relative(src, p));
        }
      }
    };
    walk(src);
    expect(hits.sort()).toEqual(
      // + the export's phone-only settings allowlist (#1028): read into the user's own export file only
      ['features/export/phoneOnly/sources.ts', 'features/gym/copy.ts', 'features/gym/haptics.ts', 'features/gym/tickVibrate.ts', 'features/gym/TickVibrateRow.tsx', 'features/settings/SettingsHome.tsx', 'features/preferences/prefs.ts'].sort(),
    );
  });
});

describe('the dependency (Security)', () => {
  it('expo-haptics is pinned to exactly 58.0.8 and credited on the licences screen', () => {
    expect((pkg.dependencies as Record<string, string>)['expo-haptics']).toBe('58.0.8');
    const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package-lock.json'), 'utf8')) as {
      packages: Record<string, { version?: string; integrity?: string; dependencies?: object; hasInstallScript?: boolean }>;
    };
    expect(lock.packages['']).toMatchObject({ dependencies: { 'expo-haptics': '58.0.8' } });
    const entry = lock.packages['node_modules/expo-haptics'];
    expect(entry).toMatchObject({
      version: '58.0.8',
      integrity: 'sha512-hxW9LoJQhAJ4hRlGx0DZ10ncs2NFqC/0nfKSnGy1PcpH6e8dJ4/oJO9eOcAG/vFg8k5oonbZkWL7RK9G3729Tg==',
    });
    expect(entry.dependencies).toBeUndefined();
    expect(entry.hasInstallScript).toBeUndefined();
    expect(NOTICES).toMatch(/Expo and its modules \([^)]*expo-haptics 58\.0\.8[^)]*\)[^\n]*MIT License/);
  });

  it('no source file but gym/haptics.ts names expo-haptics (imports, requires or mocks)', () => {
    const SRC = path.resolve(__dirname, '../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(t|j)sx?$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('expo-haptics')) hits.push(path.relative(SRC, p));
      }
    };
    walk(SRC);
    expect(hits.filter((h) => !h.includes('__tests__')).sort()).toEqual(['features/gym/haptics.ts']);
  });
});
