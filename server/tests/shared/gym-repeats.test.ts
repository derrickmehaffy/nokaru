/** Repeats and routine sessions, shared (docs/contracts/gym-repeats.md §1, §2, §5). */
import { highestPlanSequenceNo, isPlanSession, sessionKind } from '../../src/shared/gym';
import { ROUTINE_NAME_MAX, RoutineName, WorkoutSessionInput, sessionRepeatIssues } from '../../src/shared/schemas';

const SELF = '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f';
const OTHER = '0b2e6c1a-9d3f-4e7b-8a5c-1f2d3e4c5b6a';
const ROUTINE = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
const session = {
  clientId: SELF,
  localDate: '2026-12-01',
  startedAt: '2026-12-01T18:00:00.000Z',
  sequenceNo: 12,
  planWeek: 4,
};
const codes = (over: Record<string, unknown>) => sessionRepeatIssues({ clientId: SELF, ...over }).map((i) => i.code);

describe('the fields on WorkoutSessionInput', () => {
  it('all three are optional; a plan session parses as before', () => {
    const parsed = WorkoutSessionInput.parse(session);
    expect(parsed).not.toHaveProperty('repeatOf');
    expect(WorkoutSessionInput.safeParse({ ...session, repeatOf: null, routineId: null, routineName: null }).success).toBe(true);
  });

  it('repeatOf and routineId are uuids; routineName is trimmed', () => {
    expect(WorkoutSessionInput.parse({ ...session, repeatOf: OTHER })).toMatchObject({ repeatOf: OTHER });
    expect(WorkoutSessionInput.parse({ ...session, routineId: ROUTINE, routineName: '  Push day  ' })).toMatchObject({ routineName: 'Push day' });
    expect(WorkoutSessionInput.safeParse({ ...session, repeatOf: 'session-12' }).success).toBe(false);
    expect(WorkoutSessionInput.safeParse({ ...session, routineId: 12 }).success).toBe(false);
  });

  it.each([
    ['empty after trimming', '   '],
    [`over ${ROUTINE_NAME_MAX} characters`, 'x'.repeat(ROUTINE_NAME_MAX + 1)],
    ['a control character', 'Push\u0007day'],
    ['a newline', 'Push\nday'],
    ['a bidi override', 'Push \u202Eyad'],
    ['a zero-width space', 'Push\u200Bday'],
    ['a bidi isolate', 'Push \u2066day\u2069'],
  ])('a routineName with %s is refused', (_n, name) => {
    expect(RoutineName.safeParse(name).success).toBe(false);
  });

  it(`${ROUTINE_NAME_MAX} characters, accents and emoji are fine`, () => {
    for (const name of ['x'.repeat(ROUTINE_NAME_MAX), 'Jambes & fessiers', 'Leg day 🦵']) expect(RoutineName.safeParse(name).success).toBe(true);
  });
});

describe('sessionRepeatIssues (the rules across fields)', () => {
  it('a plan session, a repeat and a routine session have none', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ repeatOf: OTHER })).toEqual([]);
    expect(codes({ routineId: ROUTINE, routineName: 'Push day' })).toEqual([]);
  });

  it('routineId and routineName come together', () => {
    expect(codes({ routineId: ROUTINE })).toEqual(['routine_name_mismatch']);
    expect(codes({ routineName: 'Push day', routineId: null })).toEqual(['routine_name_mismatch']);
  });

  it('a repeat or a routine session, never both', () => {
    expect(codes({ repeatOf: OTHER, routineId: ROUTINE, routineName: 'Push day' })).toEqual(['repeat_and_routine']);
  });

  it('a session never repeats itself', () => {
    expect(codes({ repeatOf: SELF })).toEqual(['repeat_of_self']);
  });

  it('messages name the field, never the value', () => {
    const issues = sessionRepeatIssues({ clientId: SELF, repeatOf: SELF, routineId: ROUTINE });
    expect(JSON.stringify(issues)).not.toMatch(new RegExp(`${SELF}|${ROUTINE}`));
  });
});

describe('plan sessions and numbering (§2, §5)', () => {
  it('isPlanSession and sessionKind', () => {
    expect([isPlanSession({}), isPlanSession({ repeatOf: null, routineId: null })]).toEqual([true, true]);
    expect([isPlanSession({ repeatOf: OTHER }), isPlanSession({ routineId: ROUTINE })]).toEqual([false, false]);
    expect([sessionKind({}), sessionKind({ repeatOf: OTHER }), sessionKind({ routineId: ROUTINE })]).toEqual(['plan', 'repeat', 'routine']);
    // Both set is refused by the rules (repeat_and_routine); if such a row exists anyway, it reads as a routine
    expect(sessionKind({ repeatOf: OTHER, routineId: ROUTINE })).toBe('routine');
  });

  it('the highest plan sequenceNo ignores off-plan sessions; none is 0', () => {
    expect(highestPlanSequenceNo([])).toBe(0);
    expect(highestPlanSequenceNo([{ sequenceNo: 11 }, { sequenceNo: 12 }, { sequenceNo: 12, repeatOf: OTHER }])).toBe(12);
    // An off-plan row with a higher number (a future bug) never moves the plan
    expect(highestPlanSequenceNo([{ sequenceNo: 12 }, { sequenceNo: 13, routineId: ROUTINE }])).toBe(12);
    expect(highestPlanSequenceNo([{ sequenceNo: 5, repeatOf: OTHER }])).toBe(0);
  });
});
