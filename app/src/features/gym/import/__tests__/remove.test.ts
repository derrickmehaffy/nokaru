/** "Remove imported sessions" (#955): only that source's imports, by the normal delete; Nokaru's own untouched. */
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';

import { saveSession } from '../../data';
import { workoutSessions, type WorkoutSet } from '../../schema';
import { importedCount, nokaruStarts, removeImported } from '../remove';

const UUID = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const set: WorkoutSet = { exerciseId: 'leg-press', swapId: null, setIndex: 0, warmup: false, weight: 27.9, unit: 'kg', reps: 10, done: true };

function imported(db: Db, n: number, source: 'strong' | 'hevy') {
  const t = `2025-01-${String(n % 28 + 1).padStart(2, '0')}T10:00:00.000Z`;
  db.insert(workoutSessions)
    .values({ clientId: UUID(n), documentId: `doc${n}`, updatedAt: t, deletedAt: null, localDate: t.slice(0, 10), startedAt: t, endedAt: t, sequenceNo: 1, planWeek: 1, sets: [set], cardio: [], importedFrom: source })
    .run();
}

it('removes only that source\'s imports, each with a delete op; Nokaru\'s own stay', () => {
  const db = createDb('memory');
  saveSession(db, { clientId: UUID(1), localDate: '2026-11-11', startedAt: '2026-11-11T18:00:00.000Z', endedAt: '2026-11-11T18:50:00.000Z', sequenceNo: 1, sets: [set], cardio: [] });
  imported(db, 900, 'strong');
  imported(db, 901, 'strong');
  imported(db, 902, 'hevy');
  expect(importedCount(db, 'strong')).toBe(2);
  const before = listOps(db).length;
  expect(removeImported(db, 'strong')).toBe(2);
  expect(importedCount(db, 'strong')).toBe(0);
  expect(importedCount(db, 'hevy')).toBe(1);
  const ops = listOps(db).slice(before);
  expect(ops.map((o) => [o.clientId, o.op])).toEqual([[UUID(900), 'delete'], [UUID(901), 'delete']]);
  expect(db.select().from(workoutSessions).all().filter((r) => r.deletedAt === null).map((r) => r.clientId).sort()).toEqual([UUID(1), UUID(902)]);
  expect(nokaruStarts(db)).toEqual([Date.parse('2026-11-11T18:00:00.000Z')]);
});
