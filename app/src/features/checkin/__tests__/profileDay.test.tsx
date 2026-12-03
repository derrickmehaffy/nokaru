/**
 * The check-in's day is the profile's, not the phone's (like the gym, profileDate.ts): the week,
 * the due check and `weekOf` follow the profile's time zone. Only the steps rows keep the phone's
 * days, matched by their stored `localDate` as-is (PM ruling).
 *
 * The profile here is UTC and every clock is an absolute instant, so the split shows when the
 * process runs in America/Los_Angeles (behind UTC: 00:30 UTC on Monday is still Sunday afternoon on
 * the phone) or Pacific/Auckland (ahead: 23:30 UTC on Sunday is already Monday on the phone).
 * `npm run test:tz` runs this file in both; in UTC the two zones agree and every case still holds.
 * Fictional sample user (constraints.md).
 */
import { AppState, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { localDateOf, type Profile } from '@nokaru/shared';

import { USER_ID_KEY } from '@/auth/accountGuard';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { setDbChangeSource } from '@/data/live';
import { saveDaySteps } from '@/features/health/data';
import { DEV_STEPS_KEY } from '@/features/health/devSample';
import { HC_STATE_KEY, resetHealthStateForTests } from '@/features/health/healthState';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { checkInHistory, completeCheckIn } from '../data';
import { resetCheckInWeekCache, useCheckInWeek } from '../model';

const at = (iso: string) => Date.parse(iso);

// Started Monday 2026-11-23: Monday 2026-11-30 is the first check-in (week 1), 2026-12-07 week 2.
const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-23T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-23',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let clockMs: number;

function Probe() {
  const week = useCheckInWeek(db);
  return <Text testID="week">{week ? `${week.weekOf} #${week.weekNo}` : 'none'}</Text>;
}
const shown = () => screen.getByTestId('week').props.children as string;

/** Brings the app back to the foreground (the hook re-checks the day then). */
async function foreground(spy: jest.SpyInstance) {
  const handlers = spy.mock.calls.filter(([type]) => type === 'change').map(([, h]) => h as (s: string) => void);
  await act(async () => handlers.forEach((h) => h('active')));
}

beforeEach(() => {
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  Storage.removeItemSync(HC_STATE_KEY);
  Storage.removeItemSync(DEV_STEPS_KEY);
  Storage.setItemSync(USER_ID_KEY, 'sam1');
  resetHealthStateForTests();
  resetCheckInWeekCache();
  useProfile.setState({ profile: SAM });
  setClock(() => clockMs);
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

describe("the check-in follows the profile's day", () => {
  it("the Monday boundary is the profile's midnight, not the phone's", async () => {
    const spy = jest.spyOn(AppState, 'addEventListener');
    // 23:30 UTC on Sunday Nov 29: still Sunday for the profile (already Monday 12:30 in Auckland)
    clockMs = at('2026-11-29T23:30:00.000Z');
    await render(<Probe />);
    expect(shown()).toBe('none');
    // 00:30 UTC on Monday Nov 30: Monday for the profile (still Sunday 16:30 in Los Angeles)
    clockMs = at('2026-11-30T00:30:00.000Z');
    await foreground(spy);
    expect(shown()).toBe('2026-11-30 #1');
  });

  it("weekOf is the profile's Monday on either side of the phone's", async () => {
    const spy = jest.spyOn(AppState, 'addEventListener');
    // Sunday Dec 6 23:30 UTC: the week of Nov 30 (in Auckland the phone is on Monday Dec 7)
    clockMs = at('2026-12-06T23:30:00.000Z');
    await render(<Probe />);
    expect(shown()).toBe('2026-11-30 #1');
    // Monday Dec 7 00:30 UTC: the week of Dec 7 (in Los Angeles the phone is on Sunday Dec 6)
    clockMs = at('2026-12-07T00:30:00.000Z');
    await foreground(spy);
    expect(shown()).toBe('2026-12-07 #2');
  });

  it("a profile ahead of the phone moves the week first (profile Auckland, the phone's own zone otherwise)", async () => {
    useProfile.setState({ profile: { ...SAM, timezone: 'Pacific/Auckland' } });
    // 12:30 UTC on Sunday Nov 29 is 01:30 on Monday Nov 30 in Auckland
    clockMs = at('2026-11-29T12:30:00.000Z');
    await render(<Probe />);
    expect(shown()).toBe('2026-11-30 #1');
  });

  it("a completed check-in dates from the profile's day and is no longer due until the profile's next Monday", async () => {
    const spy = jest.spyOn(AppState, 'addEventListener');
    // Completed at 23:30 UTC on Monday Nov 30 (Tuesday Dec 1 in Auckland)
    clockMs = at('2026-11-30T23:30:00.000Z');
    completeCheckIn(db, { weekOf: '2026-11-30', weekNo: 1, adjustmentResponse: null });
    const h = checkInHistory(db);
    expect(h.before('2026-12-07')[0].completedOn).toBe('2026-11-30');
    expect(h.lastCompletedWeekOf()).toBe('2026-11-30');
    // Sunday Dec 6 23:30 UTC: still the completed week for the profile (Monday in Auckland)
    clockMs = at('2026-12-06T23:30:00.000Z');
    await render(<Probe />);
    expect(shown()).toBe('none');
    clockMs = at('2026-12-07T00:30:00.000Z');
    await foreground(spy);
    expect(shown()).toBe('2026-12-07 #2');
  });

  it("steps keep the phone's days: the rows are read by their stored localDate as-is", async () => {
    // The phone counted Nov 23–29 in its own zone (one row per phone day), plus its Monday
    for (let d = 23; d <= 29; d++) {
      saveDaySteps(db, { localDate: `2026-11-${d}`, steps: 4000 + d * 100, source: 'health_connect', timeZone: deviceTimeZone() });
    }
    saveDaySteps(db, { localDate: '2026-11-30', steps: 99_000, source: 'health_connect', timeZone: deviceTimeZone() });
    // 00:30 UTC on Monday Nov 30: the profile's week in review is Nov 23–29, whatever the phone's day
    clockMs = at('2026-11-30T00:30:00.000Z');
    function StepsProbe() {
      const week = useCheckInWeek(db);
      return (
        <>
          <Text testID="week">{week ? `${week.weekOf} #${week.weekNo}` : 'none'}</Text>
          <Text testID="avg">{String(week?.inputs.stats.avgSteps)}</Text>
        </>
      );
    }
    await render(<StepsProbe />);
    expect(shown()).toBe('2026-11-30 #1');
    // (4000 + 2300 … 4000 + 2900) / 7, never the phone's Monday row and never re-bucketed
    expect(screen.getByTestId('avg').props.children).toBe('6600');
    // The phone's own day at that instant may differ (Sunday in Los Angeles); the rows still count
    expect(['2026-11-29', '2026-11-30']).toContain(localDateOf(new Date(clockMs), deviceTimeZone()));
  });
});
