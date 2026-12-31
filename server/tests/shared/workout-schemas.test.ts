import {
  MAX_CARDIO,
  MAX_SETS,
  WorkoutSession,
  WorkoutSessionInput,
  WorkoutSet,
  CardioBlock,
} from '../../src/shared/schemas';

const set = { exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true } as const;

const session = {
  clientId: '9e4b3c2a-1d0f-4e8b-9a7c-6b5d4e3f2a1b',
  localDate: '2026-11-29',
  startedAt: '2026-11-29T17:00:00.000Z',
  endedAt: null,
  sequenceNo: 1,
  planWeek: 1,
  sets: [set, { ...set, setIndex: 1, reps: null, done: false }],
  cardio: [{ kind: 'incline_walk', minutes: 15, inclinePct: 6, speed: 3 }],
  notes: 'First session',
} as const;

const issuePaths = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) =>
  (r.error?.issues ?? []).map((i) => i.path.join('.'));

describe('WorkoutSessionInput', () => {
  it('accepts a session in progress and a finished one', () => {
    expect(WorkoutSessionInput.safeParse(session).success).toBe(true);
    expect(WorkoutSessionInput.safeParse({ ...session, endedAt: '2026-11-29T18:05:00.000Z' }).success).toBe(true);
  });

  it('sets, cardio, notes and endedAt are optional; sets and cardio default to empty', () => {
    const { sets: _s, cardio: _c, notes: _n, endedAt: _e, ...bare } = session;
    expect(WorkoutSessionInput.parse(bare)).toMatchObject({ sets: [], cardio: [] });
  });

  it('drops unknown keys and the owner', () => {
    const parsed = WorkoutSessionInput.parse({ ...session, owner: 'someone-else', evil: true });
    expect(parsed).not.toHaveProperty('owner');
    expect(parsed).not.toHaveProperty('evil');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a non-uuid clientId', { clientId: 'abc' }, 'clientId'],
    ['an impossible localDate', { localDate: '2026-02-30' }, 'localDate'],
    ['a startedAt without offset', { startedAt: '2026-11-29T17:00:00' }, 'startedAt'],
    ['sequenceNo 0', { sequenceNo: 0 }, 'sequenceNo'],
    ['a fractional sequenceNo', { sequenceNo: 1.5 }, 'sequenceNo'],
    ['planWeek 0', { planWeek: 0 }, 'planWeek'],
    ['planWeek 13', { planWeek: 13 }, 'planWeek'],
    ['more than 60 sets', { sets: Array.from({ length: MAX_SETS + 1 }, (_, i) => ({ ...set, setIndex: i % 10 })) }, 'sets'],
    ['more than 4 cardio blocks', { cardio: Array.from({ length: MAX_CARDIO + 1 }, () => ({ kind: 'warmup', minutes: 5 })) }, 'cardio'],
    ['sets not an array', { sets: { evil: true } }, 'sets'],
    ['notes over 500', { notes: 'x'.repeat(501) }, 'notes'],
  ])('refuses %s', (_label, patch, path) => {
    const r = WorkoutSessionInput.safeParse({ ...session, ...patch });
    expect(r.success).toBe(false);
    expect(issuePaths(r)).toContain(path);
  });

  it('trims notes', () => {
    expect(WorkoutSessionInput.parse({ ...session, notes: '  good  ' }).notes).toBe('good');
  });
});

describe('WorkoutSet', () => {
  it('accepts a warm-up, a swap, unlogged reps and zero weight (bodyweight)', () => {
    expect(WorkoutSet.safeParse({ ...set, warmup: true, swapId: 'leg-press', reps: null, weight: 0, unit: 'kg' }).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an empty exerciseId', { exerciseId: '' }],
    ['an exerciseId over 64', { exerciseId: 'x'.repeat(65) }],
    ['a swapId over 64', { swapId: 'x'.repeat(65) }],
    ['negative weight', { weight: -1 }],
    ['weight over 2000', { weight: 2001 }],
    ['unit stone', { unit: 'stone' }],
    ['reps 51', { reps: 51 }],
    ['negative reps', { reps: -1 }],
    ['fractional reps', { reps: 2.5 }],
    ['a negative setIndex', { setIndex: -1 }],
    ['a setIndex over 59', { setIndex: 60 }],
    ['warmup not boolean', { warmup: 'yes' }],
    ['done missing', { done: undefined }],
  ])('refuses %s', (_label, patch) => {
    expect(WorkoutSet.safeParse({ ...set, ...patch }).success).toBe(false);
  });
});

describe('CardioBlock', () => {
  it('accepts each kind, with incline and speed optional', () => {
    for (const kind of ['warmup', 'finisher', 'incline_walk']) {
      expect(CardioBlock.safeParse({ kind, minutes: 10 }).success).toBe(true);
    }
    expect(CardioBlock.safeParse({ kind: 'incline_walk', minutes: 0, inclinePct: 0, speed: null }).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['an unknown kind', { kind: 'rowing' }],
    ['minutes over 90', { minutes: 91 }],
    ['negative minutes', { minutes: -1 }],
    ['incline over 8', { inclinePct: 8.5 }],
    ['negative incline', { inclinePct: -1 }],
    ['speed over 25', { speed: 25.5 }],
    ['negative speed', { speed: -0.5 }],
    ['an unknown speed unit', { speedUnit: 'kph' }],
    ['a speed unit in other case', { speedUnit: 'MPH' }],
    ['a speed unit that isn’t a string', { speedUnit: 1 }],
  ])('refuses %s', (_label, patch) => {
    expect(CardioBlock.safeParse({ kind: 'incline_walk', minutes: 20, ...patch }).success).toBe(false);
  });

  it('speedUnit (gym.md "CardioBlock"): mph and km/h are kept; null or absent means unknown', () => {
    for (const speedUnit of ['mph', 'km/h'] as const) {
      expect(CardioBlock.parse({ kind: 'incline_walk', minutes: 20, speed: 4.3, speedUnit }).speedUnit).toBe(speedUnit);
    }
    expect(CardioBlock.parse({ kind: 'warmup', minutes: 5, speed: 4.3, speedUnit: null }).speedUnit).toBeNull();
    const older = CardioBlock.parse({ kind: 'warmup', minutes: 5, speed: 4.3 });
    expect(older).not.toHaveProperty('speedUnit');
    expect(WorkoutSessionInput.safeParse({ ...session, cardio: [{ kind: 'finisher', minutes: 7, speed: 6.1, speedUnit: 'km/h' }] }).success).toBe(true);
  });
});

describe('WorkoutSession (the server answer)', () => {
  it('carries the synced fields', () => {
    expect(
      WorkoutSession.safeParse({
        ...session,
        documentId: 'abc123',
        deletedAt: null,
        updatedAt: '2026-11-29T18:05:01.000Z',
      }).success,
    ).toBe(true);
  });
});

describe('gymId', () => {
  it('is optional and nullable, a documentId when set', () => {
    expect(WorkoutSessionInput.safeParse({ ...session, gymId: 'abc123' }).success).toBe(true);
    expect(WorkoutSessionInput.safeParse({ ...session, gymId: null }).success).toBe(true);
    expect(WorkoutSessionInput.safeParse(session).success).toBe(true);
    expect(WorkoutSessionInput.safeParse({ ...session, gymId: '' }).success).toBe(false);
    expect(WorkoutSessionInput.safeParse({ ...session, gymId: 'x'.repeat(65) }).success).toBe(false);
  });
});
