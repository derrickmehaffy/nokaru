/**
 * "Recheck how you feel" on Move: once the readiness answers that hold increases (holdsIncrease:
 * the caution tier, the joint note on a refer result, a hold result cleared by a doctor) are 14 or
 * more days old by the profile's date, Move's card offers the same readiness check again. A clear
 * recheck lifts the hold from the next session on; a held one keeps it and restarts the 14 days.
 * The gates are untouched: a result that blocks the plan never gets the nudge, and a recheck that
 * answers a stop sign holds the plan. The profile/process zone split is in profileDate.test.tsx.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { copy } from '../copy';
import { saveSession } from '../data';
import { clearDraft, DRAFT_KEY } from '../draft';
import { GymDayScreen } from '../GymDayScreen';
import { MoveSummary } from '../MoveSummary';
import { previewPlan, previewRows } from '../preview';
import {
  getReadiness,
  holdRecheckDue,
  READINESS_KEY,
  resetReadinessCache,
  setReadiness,
  STOP_SIGNS_SEEN_KEY,
  type Readiness,
  type ReadinessTier,
} from '../readiness';
import type { WorkoutSet } from '../schema';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

/** 18:00 UTC on Nov 30, 2026: the profile's (UTC) day is Nov 30. */
const T = Date.parse('2026-11-30T18:00:00.000Z');
const NO_NOTES = { disease: false, joint: false };
const UUID = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let db: Db;

function stored(tier: ReadinessTier, date: string, extra: Partial<Readiness> = {}) {
  resetReadinessCache();
  setReadiness({ tier, date, cleared: tier === 'hold' || tier === 'refer', notes: NO_NOTES, ...extra });
}

/** Last session: leg press 100 lb, 12 on both sets, so normal progression says +5. */
function trained() {
  const sets: WorkoutSet[] = [1, 2].map((i) => ({ exerciseId: 'leg-press', setIndex: i, warmup: false, weight: 100, unit: 'lb', reps: 12, done: true }));
  const day = '2026-11-20T18:00:00.000Z';
  saveSession(db, { clientId: UUID(1), localDate: day.slice(0, 10), startedAt: day, endedAt: day, sequenceNo: 1, sets, cardio: [] });
}

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const renderMove = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <MoveSummary db={db} onStart={jest.fn()} onPlan={jest.fn()} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

/** Answer the five questions (yes for the listed ones) and finish the check. */
async function answer(yes: string[] = []) {
  for (const id of ['symptoms', 'disease', 'active', 'joint', 'other']) {
    await fireEvent.press(screen.getByTestId(`q-${id}-${yes.includes(id) ? 'yes' : 'no'}`));
  }
  await fireEvent.press(screen.getByTestId('ready-submit'));
}

const legPress = () => previewRows(previewPlan(db)).find((r) => r.slot === 'leg-press');

beforeEach(() => {
  jest.useFakeTimers({ now: T });
  db = createDb('memory');
  Storage.removeItemSync(DRAFT_KEY);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  clearDraft();
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
});

afterEach(() => {
  jest.useRealTimers();
  Storage.removeItemSync(READINESS_KEY);
  resetReadinessCache();
  useProfile.setState({ profile: null });
});

describe('holdRecheckDue', () => {
  const r = (tier: ReadinessTier, date: string, over: Partial<Readiness> = {}): Readiness => ({
    tier,
    date,
    cleared: false,
    notes: NO_NOTES,
    ...over,
  });

  it('is due 14 days after the answers that hold increases, not 13', () => {
    expect(holdRecheckDue(r('caution', '2026-11-17'), '2026-11-30')).toBe(false);
    expect(holdRecheckDue(r('caution', '2026-11-16'), '2026-11-30')).toBe(true);
    // across a month and a year end
    expect(holdRecheckDue(r('caution', '2026-12-19'), '2027-01-02')).toBe(true);
    expect(holdRecheckDue(r('caution', '2026-12-20'), '2027-01-02')).toBe(false);
  });

  it('covers every hold holdsIncrease keys on, while the plan is open', () => {
    expect(holdRecheckDue(r('refer', '2026-11-01', { cleared: true, notes: { disease: false, joint: true } }), '2026-11-30')).toBe(true);
    expect(holdRecheckDue(r('hold', '2026-11-01', { cleared: true }), '2026-11-30')).toBe(true);
  });

  it('never without a hold, and never while the plan is held', () => {
    expect(holdRecheckDue(null, '2026-11-30')).toBe(false);
    expect(holdRecheckDue(r('start', '2026-01-01'), '2026-11-30')).toBe(false);
    expect(holdRecheckDue(r('refer', '2026-01-01', { cleared: true }), '2026-11-30')).toBe(false);
    expect(holdRecheckDue(r('hold', '2026-01-01'), '2026-11-30')).toBe(false);
    expect(holdRecheckDue(r('refer', '2026-01-01', { notes: { disease: false, joint: true } }), '2026-11-30')).toBe(false);
  });
});

describe('Move: Recheck how you feel', () => {
  it('no nudge at 13 days, a nudge at 14', async () => {
    stored('caution', '2026-11-17');
    await renderMove();
    expect(screen.queryByTestId('move-recheck')).toBeNull();
    await act(async () => screen.unmount());
    stored('caution', '2026-11-16');
    await renderMove();
    expect(screen.getByTestId('move-recheck')).toHaveTextContent(copy['move.recheck']);
  });

  it('has its spoken label and a gym-size touch target, under Start and See the plan', async () => {
    stored('caution', '2026-11-01');
    await renderMove();
    const nudge = screen.getByTestId('move-recheck');
    expect(nudge.props.accessibilityLabel).toBe(copy['move.recheck.a11y']);
    expect(nudge.props.accessibilityRole).toBe('button');
    expect(nudge).toHaveStyle({ minHeight: 56 });
    const tree = JSON.stringify(screen.toJSON());
    const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
    expect(at('move-start')).toBeGreaterThan(-1);
    expect(at('move-start')).toBeLessThan(at('move-see-plan'));
    expect(at('move-see-plan')).toBeLessThan(at('move-recheck'));
  });

  it('no nudge without a hold', async () => {
    stored('start', '2026-01-01');
    await renderMove();
    expect(screen.getByTestId('move-start')).toBeTruthy();
    expect(screen.queryByTestId('move-recheck')).toBeNull();
  });

  it('the tap opens the readiness check; Back closes it with nothing changed', async () => {
    stored('caution', '2026-11-01');
    await renderMove();
    await fireEvent.press(screen.getByTestId('move-recheck'));
    expect(screen.getByText(copy['ready.title'])).toBeTruthy();
    expect(screen.getByTestId('q-symptoms-yes')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('ready-back'));
    expect(screen.queryByTestId('ready-submit')).toBeNull();
    expect(getReadiness()).toMatchObject({ tier: 'caution', date: '2026-11-01' });
    expect(screen.getByTestId('move-recheck')).toBeTruthy();
  });

  it('a clear recheck lifts the hold: the next session\'s hint and weight increase again', async () => {
    trained();
    stored('caution', '2026-11-01');
    expect(legPress()).toMatchObject({ weight: '100 lb', why: copy['hint.startLight'] });
    await renderMove();
    await fireEvent.press(screen.getByTestId('move-recheck'));
    await answer();
    await fireEvent.press(screen.getByTestId('ready-continue'));
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(getReadiness()).toMatchObject({ tier: 'start', date: '2026-11-30' });
    expect(screen.queryByTestId('move-recheck')).toBeNull();
    expect(screen.getByTestId('move-recheck-lifted')).toHaveTextContent(copy['move.recheck.lifted']);
    const row = legPress();
    expect(row).toMatchObject({ weight: '105 lb' });
    expect(row?.kind === 'lift' && row.why).not.toBe(copy['hint.startLight']);
    expect(previewPlan(db).draft.holdIncrease).toBeUndefined();
  });

  it('a recheck that still holds keeps the hold and restarts the 14 days', async () => {
    trained();
    stored('caution', '2026-11-01');
    await renderMove();
    await fireEvent.press(screen.getByTestId('move-recheck'));
    await answer(['joint']);
    expect(screen.getByTestId('ready-result-title')).toHaveTextContent(copy['ready.result.caution.title']);
    await fireEvent.press(screen.getByTestId('ready-continue'));
    await fireEvent.press(screen.getByTestId('ready-finish'));
    expect(getReadiness()).toMatchObject({ tier: 'caution', date: '2026-11-30' });
    expect(screen.queryByTestId('move-recheck')).toBeNull();
    expect(screen.queryByTestId('move-recheck-lifted')).toBeNull();
    expect(legPress()).toMatchObject({ weight: '100 lb', why: copy['hint.startLight'] });
    expect(holdRecheckDue(getReadiness(), '2026-12-13')).toBe(false);
    expect(holdRecheckDue(getReadiness(), '2026-12-14')).toBe(true);
  });
});

describe('the gates are unchanged', () => {
  it('a result that blocks the plan gets its held card, never the nudge', async () => {
    stored('hold', '2026-01-01', { cleared: false });
    await renderMove();
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.queryByTestId('move-start')).toBeNull();
    expect(screen.queryByTestId('move-recheck')).toBeNull();
    await act(async () => screen.unmount());
    stored('refer', '2026-01-01', { cleared: false, notes: { disease: false, joint: true } });
    await renderMove();
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.queryByTestId('move-recheck')).toBeNull();
  });

  it('a recheck that answers a stop sign holds the plan: no Start on Move, the gate on the gym day', async () => {
    stored('hold', '2026-11-01', { cleared: true });
    await renderMove();
    await fireEvent.press(screen.getByTestId('move-recheck'));
    await answer(['symptoms']);
    // Stored at once, before any button: leaving here keeps the plan held.
    expect(getReadiness()).toMatchObject({ tier: 'hold', cleared: false, date: '2026-11-30' });
    await fireEvent.press(screen.getByTestId('ready-not-now'));
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.queryByTestId('move-start')).toBeNull();
    expect(screen.queryByTestId('move-recheck-lifted')).toBeNull();
    await act(async () => screen.unmount());
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <GymDayScreen db={db} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('ready-held')).toBeTruthy();
  });

  it('a recheck that refers to a doctor holds the plan too', async () => {
    stored('caution', '2026-11-01');
    await renderMove();
    await fireEvent.press(screen.getByTestId('move-recheck'));
    await answer(['other']);
    expect(getReadiness()).toMatchObject({ tier: 'refer', cleared: false });
    await fireEvent.press(screen.getByTestId('ready-refer-walk'));
    expect(screen.getByTestId('move-held')).toBeTruthy();
    expect(screen.queryByTestId('move-start')).toBeNull();
  });
});
