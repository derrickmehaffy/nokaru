/**
 * #955 (gym.md "Imported sessions"): an import never moves the plan's sequence, and "last time"
 * takes the latest Nokaru session that has the lift, falling back to an import. Synthetic figures.
 */
import { createDb, type Db } from '@/data/db';
import { storeServerRow } from '@/data/sync';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { readGymWriteState } from '@/features/health/gymWrite/store';

import { lastWeights, nextSequenceNo, saveSession } from '../data';
import { workoutSessions, type WorkoutSet } from '../schema';

const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const set = (exerciseId: string, weight: number): WorkoutSet => ({ exerciseId, swapId: null, setIndex: 0, warmup: false, weight, unit: 'kg', reps: 10, done: true });

/** An imported row as the pull stores it. */
function imported(db: Db, n: number, startedAt: string, sets: WorkoutSet[]) {
  db.insert(workoutSessions)
    .values({ clientId: UUID(n), documentId: `doc${n}`, updatedAt: startedAt, deletedAt: null, localDate: startedAt.slice(0, 10), startedAt, endedAt: startedAt, sequenceNo: 1, planWeek: 1, sets, cardio: [], importedFrom: 'hevy' })
    .run();
}

afterEach(() => resetAppConfig());

it.each([false, true])('an import never moves the sequence (gymRepeats %s)', (gymRepeats) => {
  useAppConfig.setState({ gymRepeats });
  const db = createDb('memory');
  imported(db, 900, '2025-01-05T10:00:00.000Z', [set('leg-press', 27.9)]);
  expect(nextSequenceNo(db)).toBe(1);
  saveSession(db, { clientId: UUID(1), localDate: '2026-11-11', startedAt: '2026-11-11T18:00:00.000Z', endedAt: '2026-11-11T18:50:00.000Z', sequenceNo: 1, sets: [set('leg-press', 31.5)], cardio: [] });
  expect(nextSequenceNo(db)).toBe(2);
});

it('last time: Nokaru first, an import only for a lift Nokaru never logged', () => {
  const db = createDb('memory');
  saveSession(db, { clientId: UUID(1), localDate: '2025-01-01', startedAt: '2025-01-01T18:00:00.000Z', endedAt: '2025-01-01T18:50:00.000Z', sequenceNo: 1, sets: [set('leg-press', 31.5)], cardio: [] });
  // Newer than the Nokaru session, but imported: still not "last time" for leg press
  imported(db, 900, '2025-06-05T10:00:00.000Z', [set('leg-press', 27.9), set('seated-row', 18.2)]);
  const last = lastWeights(db);
  expect(last['leg-press']?.weight).toBe(31.5);
  expect(last['seated-row']?.weight).toBe(18.2);
});

it('an import arrives by the pull and is never marked for Health Connect (only this phone\'s own saves are)', () => {
  useAppConfig.setState({ liftImport: true });
  const db = createDb('memory');
  storeServerRow(db, 'workout_sessions', {
    documentId: 'docimp', updatedAt: '2026-12-20T10:00:00.000Z', clientId: UUID(901), localDate: '2025-02-02', startedAt: '2025-02-02T10:00:00.000Z', endedAt: '2025-02-02T11:00:00.000Z',
    sequenceNo: 1, planWeek: 1, sets: [set('leg-press', 27.9)], cardio: [], importedFrom: 'strong',
  });
  expect(db.select().from(workoutSessions).all().map((r) => [r.clientId, r.importedFrom])).toEqual([[UUID(901), 'strong']]);
  expect(readGymWriteState().mine[UUID(901)]).toBeUndefined();
});
