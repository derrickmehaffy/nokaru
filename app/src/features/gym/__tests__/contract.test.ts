import { WorkoutSessionInput } from '../schema';

// Caps from docs/contracts/gym.md (final).
const set = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'x'.repeat(64),
  swapId: 'y'.repeat(64),
  setIndex: 59,
  warmup: false,
  weight: 2000,
  unit: 'lb',
  reps: 50,
  done: true,
  ...over,
});
const block = (over: Record<string, unknown> = {}) => ({
  kind: 'incline_walk',
  minutes: 90,
  inclinePct: 8,
  speed: 25,
  ...over,
});
const atCaps = (over: Record<string, unknown> = {}) => ({
  clientId: 'c0000000-0000-4000-8000-000000000001',
  localDate: '2026-11-29',
  startedAt: '2026-11-29T18:00:00.000Z',
  endedAt: null,
  sequenceNo: 100_000,
  planWeek: 12,
  sets: Array.from({ length: 60 }, () => set()),
  cardio: Array.from({ length: 4 }, () => block()),
  notes: 'n'.repeat(500),
  ...over,
});

describe('WorkoutSessionInput caps', () => {
  it('accepts a session exactly at every cap', () => {
    expect(WorkoutSessionInput.safeParse(atCaps()).success).toBe(true);
  });

  it('accepts the low ends and nulls', () => {
    const low = atCaps({
      sequenceNo: 1,
      planWeek: 1,
      sets: [set({ exerciseId: 'x', swapId: null, setIndex: 0, weight: 0, reps: null })],
      cardio: [block({ minutes: 0, inclinePct: null, speed: null })],
      notes: null,
    });
    expect(WorkoutSessionInput.safeParse(low).success).toBe(true);
  });

  it.each([
    ['61 sets', atCaps({ sets: Array.from({ length: 61 }, () => set()) })],
    ['5 cardio blocks', atCaps({ cardio: Array.from({ length: 5 }, () => block()) })],
    ['exerciseId 65 chars', atCaps({ sets: [set({ exerciseId: 'x'.repeat(65) })] })],
    ['empty exerciseId', atCaps({ sets: [set({ exerciseId: '' })] })],
    ['swapId 65 chars', atCaps({ sets: [set({ swapId: 'y'.repeat(65) })] })],
    ['setIndex 60', atCaps({ sets: [set({ setIndex: 60 })] })],
    ['setIndex -1', atCaps({ sets: [set({ setIndex: -1 })] })],
    ['weight 2000.5', atCaps({ sets: [set({ weight: 2000.5 })] })],
    ['negative weight', atCaps({ sets: [set({ weight: -1 })] })],
    ['reps 51', atCaps({ sets: [set({ reps: 51 })] })],
    ['reps -1', atCaps({ sets: [set({ reps: -1 })] })],
    ['unit stone', atCaps({ sets: [set({ unit: 'st' })] })],
    ['minutes 90.5', atCaps({ cardio: [block({ minutes: 90.5 })] })],
    ['incline 8.5', atCaps({ cardio: [block({ inclinePct: 8.5 })] })],
    ['speed 25.5', atCaps({ cardio: [block({ speed: 25.5 })] })],
    ['planWeek 13', atCaps({ planWeek: 13 })],
    ['planWeek 0', atCaps({ planWeek: 0 })],
    ['sequenceNo 0', atCaps({ sequenceNo: 0 })],
    ['sequenceNo 100001', atCaps({ sequenceNo: 100_001 })],
    ['notes 501 chars', atCaps({ notes: 'n'.repeat(501) })],
    ['bad localDate', atCaps({ localDate: '2026-02-30' })],
  ])('rejects %s', (_name, input) => {
    expect(WorkoutSessionInput.safeParse(input).success).toBe(false);
  });
});
