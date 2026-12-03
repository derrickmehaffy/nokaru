/** Eased sets, shared (docs/contracts/eased-sets.md §1, §3). */
import { normalSessions, progressionHint, topWorkingWeight, weeklySetsByMuscle, type LoggedSet } from '../../src/shared/gym';
import { SkipReason, SlotOutcome, SwapReason, WorkoutSet } from '../../src/shared/schemas';

const kg = (weight: number, reps: number, extra: Partial<LoggedSet> = {}): LoggedSet => ({ weight, unit: 'kg', reps, done: true, warmup: false, ...extra });
const eased = (weight: number, reps: number) => kg(weight, reps, { eased: true });
const INC = { value: 2.5, unit: 'kg' as const };

describe('WorkoutSet.eased', () => {
  const set = { exerciseId: 'leg-press', setIndex: 0, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true };
  it('is an optional boolean; absent stays absent', () => {
    expect(WorkoutSet.parse(set)).not.toHaveProperty('eased');
    expect(WorkoutSet.parse({ ...set, eased: true })).toMatchObject({ eased: true });
    expect(WorkoutSet.parse({ ...set, eased: false })).toMatchObject({ eased: false });
    expect(WorkoutSet.safeParse({ ...set, eased: 'yes' }).success).toBe(false);
  });
});

describe('the sore skip reason (§1)', () => {
  it('is a skip reason, not a swap reason', () => {
    expect(SkipReason.options).toContain('sore');
    expect(SwapReason.options).not.toContain('sore');
    expect(SlotOutcome.safeParse({ exerciseId: 'leg-press', outcome: 'skipped', reason: 'sore' }).success).toBe(true);
    expect(SlotOutcome.safeParse({ exerciseId: 'leg-press', outcome: 'swapped', order: 1, reason: 'sore' }).success).toBe(false);
  });
});

describe('progressionHint ignores eased sets (§3)', () => {
  it('a session that is all eased has no working sets, so it never sets the next weight', () => {
    expect(progressionHint({ lastSessionSets: [eased(35, 10), eased(35, 10)], increment: INC, previousTopWeight: null })).toMatchObject({ type: 'hold', reason: 'noCompletedWorkingSets' });
  });

  it('a mix in one session: only the normal sets count', () => {
    // Normal 50 x 12 on both normal sets earns the step up; the eased 35 x 8 doesn't hold it back
    const hint = progressionHint({ lastSessionSets: [kg(50, 12), kg(50, 12), eased(35, 8)], increment: INC, previousTopWeight: null });
    expect(hint).toMatchObject({ type: 'addWeight', nextWeight: 52.5 });
    expect(topWorkingWeight([kg(50, 12), eased(60, 5)])).toEqual({ weight: 50, unit: 'kg' });
  });
});

describe('normalSessions: "last time" skips eased-only sessions (§3)', () => {
  it('a lighter session followed by a normal one: last time is the normal one', () => {
    const history = [[kg(50, 11), kg(50, 10)], [eased(35, 10), eased(35, 10)], [kg(47.5, 12), kg(47.5, 12)]];
    const normal = normalSessions(history);
    expect(normal.map((s) => s[0].weight)).toEqual([50, 47.5]);
  });

  it('lighter right after a weight increase: the next hint comes from the session before, and never backs off', () => {
    // Newest first: an eased day, then the day the weight went up to 52.5, then 50
    const history = [[eased(37.5, 10), eased(37.5, 10)], [kg(52.5, 9), kg(52.5, 9)], [kg(50, 12), kg(50, 12)]];
    const [last, previous] = normalSessions(history);
    const hint = progressionHint({ lastSessionSets: last, increment: INC, previousTopWeight: topWorkingWeight(previous) });
    expect(hint).toMatchObject({ type: 'hold', nextWeight: 52.5 });
  });

  it('every past session eased: no last time, so a first-time hint', () => {
    const normal = normalSessions([[eased(30, 10)], [eased(30, 10)]]);
    expect(normal).toEqual([]);
    expect(progressionHint({ lastSessionSets: normal[0] ?? null, increment: INC, previousTopWeight: null })).toMatchObject({ type: 'firstTime' });
  });

  it('a session with one normal set among eased ones still counts as normal', () => {
    expect(normalSessions([[eased(35, 10), kg(50, 10)]])).toHaveLength(1);
  });
});

describe('weekly sets per muscle count eased sets (§3, PM confirmed)', () => {
  it('an eased working set counts like a normal one; a warm-up still doesn’t', () => {
    const sessions = [{ localDate: '2026-12-01', deletedAt: null, sets: [
      { exerciseId: 'leg-press', swapId: null, warmup: false, done: true, eased: true },
      { exerciseId: 'leg-press', swapId: null, warmup: false, done: true },
      { exerciseId: 'leg-press', swapId: null, warmup: true, done: true },
    ] }];
    const week = weeklySetsByMuscle(sessions as never, '2026-11-30', '2026-12-06');
    expect(week.groups.find((g) => g.group === 'quads')?.sets).toBe(2);
  });
});
