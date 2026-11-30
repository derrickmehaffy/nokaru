/**
 * Last time's choice per slot, per gym (task G2; brief §3.2, A5): what the last session
 * at this gym did for each slot, so selectExercise keeps it while still possible.
 */
import { eq } from 'drizzle-orm';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { gyms } from '@/features/gyms/schema';
import { saveSession } from '../data';
import { lastUsedBySlot } from '../lastUsed';
import { workoutSessions, type WorkoutSet } from '../schema';

const UUID = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db: Db;
let seq: number;

beforeEach(() => {
  setClock(() => Date.parse('2026-11-29T12:00:00.000Z'));
  db = createDb('memory');
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  seq = 0;
});
afterEach(() => setClock(null));

const set = (exerciseId: string, swapId?: string, done = true): WorkoutSet => ({
  exerciseId,
  ...(swapId ? { swapId } : {}),
  setIndex: 1,
  warmup: false,
  weight: 20,
  unit: 'lb',
  reps: done ? 10 : null,
  done,
});

function train(gymId: string | null, sets: WorkoutSet[]) {
  const n = ++seq;
  const at = `2026-11-${String(n).padStart(2, '0')}T18:00:00.000Z`;
  return saveSession(db, {
    clientId: UUID(n),
    localDate: at.slice(0, 10),
    startedAt: at,
    endedAt: at,
    sequenceNo: n,
    sets,
    cardio: [],
    gymId,
  });
}

describe('lastUsedBySlot', () => {
  it('lastUsed comes from the most recent session at the same gym with sets for the slot: swapId ?? exerciseId', () => {
    const g = createGym(db, { name: 'Hotel', preset: 'hotel' });
    train(g.clientId, [set('chest-press', 'db-bench'), set('leg-press', 'goblet-squat')]);
    train(g.clientId, [set('chest-press', 'incline-pushup'), set('seated-row')]);
    // The newest session at the gym skipped the leg press: the one before still counts.
    expect(lastUsedBySlot(db, g)).toEqual({
      'leg-press': 'goblet-squat',
      'chest-press': 'incline-pushup',
      'seated-row': 'seated-row',
      'lat-pulldown': null,
      'seated-leg-curl': null,
      'shoulder-press': null,
    });
  });

  it('a set not ticked done still says what was chosen', () => {
    const g = createGym(db, { name: 'Hotel', preset: 'hotel' });
    train(g.clientId, [set('chest-press', 'db-bench', false)]);
    expect(lastUsedBySlot(db, g)['chest-press']).toBe('db-bench');
  });

  it('lastUsed matches a gym by clientId or documentId', () => {
    const g = createGym(db, { name: 'Hotel', preset: 'hotel' });
    train(g.clientId, [set('leg-press', 'goblet-squat')]);
    db.update(gyms).set({ documentId: 'doc-hotel' }).where(eq(gyms.clientId, g.clientId)).run();
    // A pulled session names the gym by documentId.
    train('doc-hotel', [set('chest-press', 'db-bench')]);
    const synced = db.select().from(gyms).where(eq(gyms.clientId, g.clientId)).get()!;
    expect(lastUsedBySlot(db, synced)).toMatchObject({ 'leg-press': 'goblet-squat', 'chest-press': 'db-bench' });
    // A session sent with gymId null while its gym's create had failed still belongs to it.
    const s = train(null, [set('seated-row', 'db-row')]);
    db.update(workoutSessions).set({ gymClientId: g.clientId }).where(eq(workoutSessions.clientId, s.clientId)).run();
    expect(lastUsedBySlot(db, synced)['seated-row']).toBe('db-row');
    expect(lastUsedBySlot(db, null)['seated-row']).toBeNull();
  });

  it('the null gym is its own gym for lastUsed', () => {
    const g = createGym(db, { name: 'Hotel', preset: 'hotel' });
    train(null, [set('chest-press', 'incline-pushup')]);
    train(g.clientId, [set('chest-press', 'db-bench')]);
    expect(lastUsedBySlot(db, null)['chest-press']).toBe('incline-pushup');
    expect(lastUsedBySlot(db, g)['chest-press']).toBe('db-bench');
    const other = createGym(db, { name: 'Office', preset: 'big-box' });
    expect(lastUsedBySlot(db, other)['chest-press']).toBeNull();
  });

  it('phase 1 sessions (no gymId) count as the null gym', () => {
    // A phase 1 session: saved before My gyms, so no gymId at all.
    saveSession(db, {
      clientId: UUID(50),
      localDate: '2026-11-01',
      startedAt: '2026-11-01T18:00:00.000Z',
      endedAt: '2026-11-01T18:50:00.000Z',
      sequenceNo: 1,
      sets: [set('lat-pulldown', 'db-pullover')],
      cardio: [],
    });
    expect(lastUsedBySlot(db, null)['lat-pulldown']).toBe('db-pullover');
  });

  it('a deleted session does not count', () => {
    const s = train(null, [set('chest-press', 'db-bench')]);
    db.update(workoutSessions).set({ deletedAt: '2026-11-29T00:00:00.000Z' }).where(eq(workoutSessions.clientId, s.clientId)).run();
    expect(lastUsedBySlot(db, null)['chest-press']).toBeNull();
  });
});
