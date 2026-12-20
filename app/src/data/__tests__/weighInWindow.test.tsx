/**
 * QA (PR 16): one source for weigh-ins. Today's trend chip and the check-in's trend read the same
 * date-bounded window through `weighInWindow`, so for the same end date they see the same rows.
 */
import { renderHook } from '@testing-library/react-native';
import { dailyWeighIns, type Profile } from '@nokaru/shared';

import { createDb, type Db } from '@/data/db';
import { setDbChangeSource } from '@/data/live';
import * as queries from '@/data/queries';
import { weighInWindow, WEIGH_IN_WINDOW_DAYS } from '@/data/queries';
import { weightEntries } from '@/data/schema';
import { assembleInputs } from '@/features/checkin/inputs';
import { useTodayData } from '@/features/today/useTodayData';

let db: Db;
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function addWeight(localDate: string, weightKg: number, time = '07:00', deletedAt: string | null = null, source: 'manual' | 'health_connect' = 'manual') {
  db.insert(weightEntries)
    .values({
      clientId: id(),
      updatedAt: '2027-01-04T12:00:00.000Z',
      deletedAt,
      measuredAt: `${localDate}T${time}:00.000Z`,
      localDate,
      weightKg,
      source,
    })
    .run();
}

const SAMPLE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-12-07T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 70,
  startDate: '2026-12-07',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
};

beforeEach(() => {
  db = createDb('memory');
  setDbChangeSource(() => () => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  setDbChangeSource(null);
});

describe('weighInWindow', () => {
  it('reads the 90 days ending on the date, one weigh-in per date (the shared pick, A2), oldest first', () => {
    expect(WEIGH_IN_WINDOW_DAYS).toBe(90);
    addWeight('2026-10-05', 68); // the 91st day back: outside
    addWeight('2026-10-06', 67.9); // day 1 of the window (Jan 3 is day 90)
    addWeight('2026-12-10', 64.2, '07:00'); // same date, both manual: the earlier wins (A2, #1036)
    addWeight('2026-12-10', 64.0, '21:00');
    addWeight('2026-12-11', 63.0, '07:00', '2027-01-01T00:00:00.000Z'); // tombstone
    addWeight('2027-01-03', 62.5);
    addWeight('2027-01-04', 62.4); // after the end date: outside
    expect(weighInWindow(db, '2027-01-03')).toEqual([
      { localDate: '2026-10-06', weightKg: 67.9 },
      { localDate: '2026-12-10', weightKg: 64.2 },
      { localDate: '2027-01-03', weightKg: 62.5 },
    ]);
  });

  it('a manual weigh-in beats an earlier Health Connect import on the same date (A2, #1036)', () => {
    addWeight('2027-01-02', 63.1, '06:00', null, 'health_connect');
    addWeight('2027-01-02', 63.4, '09:00');
    addWeight('2027-01-03', 62.9, '06:00', null, 'health_connect'); // the only one that day: kept
    expect(weighInWindow(db, '2027-01-03')).toEqual([
      { localDate: '2027-01-02', weightKg: 63.4 },
      { localDate: '2027-01-03', weightKg: 62.9 },
    ]);
  });

  it('latestWeighIn: the newest date, by the shared pick; null with none (#1036)', () => {
    expect(queries.latestWeighIn(db)).toBeNull();
    addWeight('2027-01-02', 63.4);
    addWeight('2027-01-03', 62.9, '06:00', null, 'health_connect');
    addWeight('2027-01-03', 63.1, '09:00'); // manual beats the earlier import
    addWeight('2027-01-03', 62.7, '21:00'); // a later manual doesn't
    addWeight('2027-01-04', 62.0, '07:00', '2027-01-05T00:00:00.000Z'); // tombstone: skipped
    expect(queries.latestWeighIn(db)).toEqual({ localDate: '2027-01-03', weightKg: 63.1 });
  });

  it('Progress, Today and the month review pick the same weigh-in for a day (#1036)', () => {
    addWeight('2027-01-02', 63.4, '07:00');
    addWeight('2027-01-02', 63.0, '20:00');
    const picked = queries.weighInsSince(db, '2027-01-01', '2027-01-03');
    expect(picked).toEqual([{ localDate: '2027-01-02', weightKg: 63.4 }]);
    expect(dailyWeighIns(queries.weighInsRaw(db, '2027-01-01', '2027-01-03')).map((w) => w.weightKg)).toEqual([63.4]);
  });

  it('the check-in trend and Today read the same rows for the same end date', async () => {
    for (let d = 7; d <= 31; d++) addWeight(`2026-12-${String(d).padStart(2, '0')}`, 64 - d * 0.05);
    addWeight('2027-01-03', 62.6, '06:00');
    addWeight('2027-01-03', 62.5, '08:00');
    const spy = jest.spyOn(queries, 'weighInWindow');

    // Monday Jan 4 2027 is day 29: the week in review ends Sunday Jan 3
    assembleInputs(db, {
      today: '2027-01-04',
      profile: SAMPLE,
      targets: { calories: 1550, proteinG: 125, tdee: 2046.9 },
      medicationMode: false,
      planActive: false,
      history: { before: () => [], lastCompletedWeekOf: () => null },
      steps: null,
    });
    expect(spy).toHaveBeenCalledWith(db, '2027-01-03');
    const checkInRows = spy.mock.results[0].value as unknown;

    spy.mockClear();
    const { result } = await renderHook(() => useTodayData(db, '2027-01-03'));
    expect(spy).toHaveBeenCalledWith(db, '2027-01-03');
    expect(result.current.weights).toEqual(checkInRows);
  });
});
