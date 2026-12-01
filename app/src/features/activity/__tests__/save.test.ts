import { ACTIVITY_TYPES as SHARED_TYPES } from '@nokaru/shared';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { listOps } from '@/data/outbox';
import { validateInput } from '@/data/inputValidators';
import { useProfile } from '@/state/profile';
import { activitiesOn, activityPayload, ActivityDayFullError, BadDistanceError, saveActivity } from '../data';
import { ACTIVITY_TYPES, finish, pause, resume, start } from '../timer';

const T = Date.parse('2026-12-02T15:00:00.000Z');
const MIN = 60_000;
let db: Db;
const walk = (at = T) => finish(resume(pause(start('walk', globalThis.crypto.randomUUID(), at), at + 5 * MIN), at + 7 * MIN), at + 30 * MIN);

beforeEach(() => {
  setClock(() => T + 31 * MIN);
  db = createDb('memory');
  useProfile.setState({ profile: { units: 'imperial', timezone: 'America/Los_Angeles' } as unknown as Profile });
});
afterEach(() => {
  setClock(null);
  useProfile.setState({ profile: null });
});

describe('saving a workout', () => {
  it('the app’s types are the shared ones', () => {
    expect([...ACTIVITY_TYPES]).toEqual([...SHARED_TYPES]);
  });

  it('queues a create the shared schema and its cross-field rules accept, and keeps the row', async () => {
    const d = walk();
    await saveActivity(db, d, { distanceText: '1.5', feel: 'easy', notes: 'Park loop' });
    const [op] = listOps(db);
    expect(op).toMatchObject({ entity: 'activity_sessions', op: 'create', clientId: d.clientId });
    expect(op.payload).toMatchObject({ localDate: '2026-12-02', type: 'walk', movingSeconds: 28 * 60, distanceM: 2414, feel: 'easy', notes: 'Park loop', source: 'nokaru' });
    expect(activitiesOn(db, '2026-12-02')).toHaveLength(1);
  });

  it('the validator refuses what the server would (a pause outside the window, a bad localDate)', () => {
    const p = activityPayload(walk(), { distanceM: null, feel: null, notes: '' }, 'UTC');
    expect(validateInput('activity_sessions', { clientId: globalThis.crypto.randomUUID(), ...p }, 'create')).toBeNull();
    const bad = { clientId: globalThis.crypto.randomUUID(), ...p, pauses: [{ from: '2026-12-02T14:00:00.000Z', to: '2026-12-02T14:01:00.000Z' }] };
    expect(validateInput('activity_sessions', bad, 'create')).not.toBeNull();
    expect(validateInput('activity_sessions', { clientId: globalThis.crypto.randomUUID(), ...p, localDate: '2026-11-20' }, 'create')).not.toBeNull();
  });

  it('a 51st workout on a day is refused on the phone; nothing is queued', async () => {
    for (let i = 0; i < 50; i++) await saveActivity(db, walk(T + i * 1000), { distanceText: '', feel: null, notes: '' });
    await expect(saveActivity(db, walk(T + 60_000), { distanceText: '', feel: null, notes: '' })).rejects.toBeInstanceOf(ActivityDayFullError);
    expect(listOps(db)).toHaveLength(50);
  });

  it('an unusable distance is refused before anything is queued', async () => {
    await expect(saveActivity(db, walk(), { distanceText: '0', feel: null, notes: '' })).rejects.toBeInstanceOf(BadDistanceError);
    expect(listOps(db)).toHaveLength(0);
  });
});
