/**
 * QA (PR 16): one source for weigh-ins. Today's trend chip and the check-in's trend read the same
 * date-bounded window through `weighInWindow`, so for the same end date they see the same rows.
 */
import { renderHook } from '@testing-library/react-native';
import type { Profile } from '@nokaru/shared';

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

function addWeight(localDate: string, weightKg: number, time = '07:00', deletedAt: string | null = null) {
  db.insert(weightEntries)
    .values({
      clientId: id(),
      updatedAt: '2027-01-04T12:00:00.000Z',
      deletedAt,
      measuredAt: `${localDate}T${time}:00.000Z`,
      localDate,
      weightKg,
      source: 'manual',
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
  startWeightKg: 88,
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
  it('reads the 90 days ending on the date, one weigh-in per date (the later wins), oldest first', () => {
    expect(WEIGH_IN_WINDOW_DAYS).toBe(90);
    addWeight('2026-10-05', 104); // the 91st day back: outside
    addWeight('2026-10-06', 103.9); // day 1 of the window (Jan 3 is day 90)
    addWeight('2026-12-10', 100.2, '07:00');
    addWeight('2026-12-10', 100.0, '21:00'); // same date, later: wins
    addWeight('2026-12-11', 99.0, '07:00', '2027-01-01T00:00:00.000Z'); // tombstone
    addWeight('2027-01-03', 98.5);
    addWeight('2027-01-04', 98.4); // after the end date: outside
    expect(weighInWindow(db, '2027-01-03')).toEqual([
      { localDate: '2026-10-06', weightKg: 103.9 },
      { localDate: '2026-12-10', weightKg: 100.0 },
      { localDate: '2027-01-03', weightKg: 98.5 },
    ]);
  });

  it('the check-in trend and Today read the same rows for the same end date', async () => {
    for (let d = 7; d <= 31; d++) addWeight(`2026-12-${String(d).padStart(2, '0')}`, 100 - d * 0.05);
    addWeight('2027-01-03', 98.6, '06:00');
    addWeight('2027-01-03', 98.5, '08:00');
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
