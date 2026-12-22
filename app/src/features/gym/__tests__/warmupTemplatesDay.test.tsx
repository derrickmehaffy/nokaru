/**
 * Saved warm-ups per lift on the gym day (#976, warmup-templates.md): a lift's warm-up rows follow its
 * saved warm-up (shares of the working weight, snapped as today), the warm-up menu saves the rows as
 * they are or goes back to the standard warm-up, "Warm-up sets: Off" wins, and nothing of it works
 * without app-config warmupTemplates. Synthetic data.
 */
import { PixelRatio } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createDb, type Db } from '@/data/db';
import { outbox } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft, warmupSetWeight, type DraftSet } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';
import { SETUP_SEEN_KEY } from '../setupSeen';
import { templateFromWarmups, templatePlan } from '../warmup';
import { resetWarmupModeCache, WARMUP_SETS_KEY } from '../warmupSetting';
import { reconcileWarmups } from '../warmupSync';
import { removeWarmupTemplate, saveWarmupTemplate, warmupTemplateFor } from '../warmupTemplates';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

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

let db: Db;
beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  setDims({ ...COVER, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(SETUP_SEEN_KEY);
  Storage.removeItemSync(WARMUP_SETS_KEY);
  resetWarmupModeCache();
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Storage.removeItemSync(DRAFT_KEY);
  Storage.removeItemSync(WARMUP_SETS_KEY);
  resetWarmupModeCache();
});

async function openDay() {
  const m = mockDims.value;
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}


const legs = () => loadDraft()!.exercises['leg-press'];
const typeWeight = (w: string) => fireEvent.changeText(screen.getByTestId('weight-leg-press'), w);
const warmups = () => legs().sets.filter((s) => s.warmup);
const RAMP = [
  { pct: 40, reps: 10 },
  { pct: 70, reps: 5 },
];

describe('the maths (pure)', () => {
  it('a template’s shares, snapped down, never below the floor; a set at or past the working weight, or not above the one before, is left out', () => {
    expect(templatePlan(100, 'lb', RAMP)).toEqual([
      { step: 1, weight: 40, reps: 10, pct: 40 },
      { step: 2, weight: 70, reps: 5, pct: 70 },
    ]);
    expect(templatePlan(102.5, 'lb', RAMP).map((p) => p.weight)).toEqual([40, 70]);
    // A barbell at 65 lb: 40 % is 26 (under the bar: 45), 70 % is 45 (not above it): one 45
    expect(templatePlan(65, 'lb', RAMP, null, 45)).toEqual([{ step: 1, weight: 45, reps: 10, pct: 40 }]);
    // At the bar itself, no warm-up
    expect(templatePlan(45, 'lb', RAMP, null, 45)).toEqual([]);
    // No working weight yet: the sets by their reps
    expect(templatePlan(0, 'lb', RAMP).map((p) => [p.step, p.weight, p.reps])).toEqual([
      [1, 0, 10],
      [2, 0, 5],
    ]);
  });

  it('rows to a template: the nearest 5 %, within 20–95, rising; none without a working weight', () => {
    expect(templateFromWarmups([{ weight: 50, reps: 8 }, { weight: 75, reps: 4 }], 100)).toEqual([
      { pct: 50, reps: 8 },
      { pct: 75, reps: 4 },
    ]);
    expect(templateFromWarmups([{ weight: 10, reps: 30 }], 100)).toEqual([{ pct: 20, reps: 20 }]);
    expect(templateFromWarmups([{ weight: 60, reps: 5 }, { weight: 60, reps: 3 }], 100)).toEqual([{ pct: 60, reps: 5 }]);
    expect(templateFromWarmups([{ weight: 50, reps: 8 }], 0)).toBeNull();
  });

  it('a row keeps its share: its weight follows the working weight by it; an untouched row follows a changed template', () => {
    const row: DraftSet = { setIndex: 0, warmup: true, reps: 10, done: false, pct: 40 };
    expect(warmupSetWeight(row, 100, 'lb')).toBe(40);
    expect(warmupSetWeight(row, 150, 'lb')).toBe(60);
    const sets = reconcileWarmups([row], [{ step: 1, weight: 30, reps: 12, pct: 30 }]);
    expect(sets[0]).toMatchObject({ reps: 12, pct: 30 });
    // Back to the standard warm-up: the share goes
    expect(reconcileWarmups(sets, [{ step: 1, weight: 50, reps: 8 }])[0]!.pct).toBeUndefined();
    // Reps stepped on the gym day (not `adjusted`) stay while the share is the same
    const stepped = { ...sets[0]!, reps: 14 };
    expect(reconcileWarmups([stepped], [{ step: 1, weight: 30, reps: 12, pct: 30 }])[0]).toBe(stepped);
    // A ticked row stays as it was
    const done = { ...row, done: true };
    expect(reconcileWarmups([done], [{ step: 1, weight: 30, reps: 12, pct: 30 }])[0]).toBe(done);
  });
});

describe('on the gym day', () => {
  beforeEach(() => {
    resetAppConfig();
    useAppConfig.setState({ warmupTemplates: true });
  });
  afterEach(() => resetAppConfig());

  it('a saved warm-up gives the lift its rows: 100 lb is 40 × 10 and 70 × 5', async () => {
    saveWarmupTemplate(db, 'leg-press', RAMP);
    await openDay();
    await typeWeight('100');
    expect(warmups().map((s) => [s.reps, s.pct])).toEqual([
      [10, 40],
      [5, 70],
    ]);
    expect(warmups().map((s) => warmupSetWeight(s, 100, 'lb'))).toEqual([40, 70]);
  });

  it('the menu saves the rows as they are, then goes back to the standard warm-up', async () => {
    await openDay();
    await typeWeight('100');
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    await fireEvent.press(within(menu).getByTestId('warmup-save-leg-press'));
    expect(warmupTemplateFor(db, 'leg-press')?.sets).toEqual([
      { pct: 50, reps: 8 },
      { pct: 75, reps: 4 },
    ]);
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const again = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(again).getByTestId('warmup-save-leg-press')).toHaveTextContent(/Update my warm-up for/);
    await fireEvent.press(within(again).getByTestId('warmup-standard-leg-press'));
    expect(warmupTemplateFor(db, 'leg-press')).toBeNull();
  });

  it('"Warm-up sets: Off" wins over a saved warm-up', async () => {
    saveWarmupTemplate(db, 'leg-press', RAMP);
    Storage.setItemSync(WARMUP_SETS_KEY, 'off');
    resetWarmupModeCache();
    await openDay();
    await typeWeight('100');
    expect(warmups()).toEqual([]);
  });
});

describe('without app-config warmupTemplates', () => {
  it('no save in the menu, no rows from a stored template, and removing queues nothing (QA 2 on #1185)', async () => {
    // A template stored while the flag was on (one create queued), then the flag goes
    useAppConfig.setState({ warmupTemplates: true });
    saveWarmupTemplate(db, 'leg-press', RAMP);
    resetAppConfig();
    await openDay();
    await typeWeight('100');
    expect(warmups().every((s) => s.pct === undefined)).toBe(true);
    await fireEvent.press(screen.getByTestId('warmup-more-leg-press'));
    const menu = screen.getByTestId('warmup-menu-leg-press-panel');
    expect(within(menu).queryByTestId('warmup-save-leg-press')).toBeNull();
    expect(within(menu).queryByTestId('warmup-standard-leg-press')).toBeNull();
    expect(removeWarmupTemplate(db, 'leg-press')).toBe(false);
    expect(db.select().from(outbox).all().filter((o) => o.entity === 'warmup_templates').map((o) => o.op)).toEqual(['create']);
  });
});
