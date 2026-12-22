/**
 * Planned pauses, the shared half (docs/contracts/pauses.md §2, §3a, §3b, #981): the helpers, the
 * schema, the check-in hold `paused` against tests/fixtures/checkin/pause-vectors.json, and the steps
 * ramp hold. Synthetic figures.
 */
import fs from 'node:fs';
import path from 'node:path';

import { PauseInput, checkInDecision, goalCheckInDecision, insidePause, overlapsPause, pausedDaysIn, pausedOn, stepRamp, type GoalCheckInInput, type StepRampInput } from '../../src/shared';

const dir = path.join(__dirname, '..', 'fixtures', 'checkin');
const V = JSON.parse(fs.readFileSync(path.join(dir, 'pause-vectors.json'), 'utf8'));
const M = JSON.parse(fs.readFileSync(path.join(dir, 'maintenance-vectors.json'), 'utf8'));
const CLIENT = '6d1f0a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';

describe('the helpers (§2)', () => {
  const p = [{ fromDate: '2026-03-10', toDate: '2026-03-16' }];
  it('pausedOn: the first and last day are paused (toDate inclusive), the days around aren’t', () => {
    expect(['2026-03-09', '2026-03-10', '2026-03-16', '2026-03-17'].map((d) => pausedOn(p, d))).toEqual([false, true, true, false]);
  });
  it('a tombstoned pause never counts', () => {
    const gone = [{ ...p[0], deletedAt: '2026-03-20T00:00:00.000Z' }];
    expect([pausedOn(gone, '2026-03-12'), overlapsPause(gone, '2026-03-01', '2026-03-31'), pausedDaysIn(gone, '2026-03-01', '2026-03-31')]).toEqual([false, false, 0]);
  });
  it('overlapsPause: touching a pause’s first or last day overlaps; the day after doesn’t', () => {
    expect([overlapsPause(p, '2026-03-01', '2026-03-10'), overlapsPause(p, '2026-03-16', '2026-03-20'), overlapsPause(p, '2026-03-17', '2026-03-20')]).toEqual([true, true, false]);
  });
  it('pausedDaysIn and insidePause: a day in two pauses counts once; back-to-back pauses cover a range', () => {
    const twice = [...p, { fromDate: '2026-03-14', toDate: '2026-03-20' }];
    expect(pausedDaysIn(twice, '2026-03-10', '2026-03-20')).toBe(11);
    expect(insidePause(twice, '2026-03-10', '2026-03-20')).toBe(true);
    expect(insidePause(p, '2026-03-10', '2026-03-17')).toBe(false);
  });
});

describe('PauseInput (§1)', () => {
  const ok = (o: Record<string, unknown>) => PauseInput.safeParse({ clientId: CLIENT, ...o });
  it('28 days is allowed, 29 isn’t; toDate before fromDate isn’t', () => {
    expect(ok({ fromDate: '2026-03-01', toDate: '2026-03-28' }).success).toBe(true);
    expect(ok({ fromDate: '2026-03-01', toDate: '2026-03-29' }).error?.issues[0].path).toEqual(['toDate']);
    expect(ok({ fromDate: '2026-03-02', toDate: '2026-03-01' }).success).toBe(false);
  });
  it('no other key: a reason or a note is refused', () => {
    expect(ok({ fromDate: '2026-03-01', toDate: '2026-03-02', reason: 'travel' }).success).toBe(false);
    expect(ok({ fromDate: '2026-03-01', toDate: '2026-03-02', note: 'x' }).success).toBe(false);
  });
});

describe('the check-in hold (§3a)', () => {
  type Case = { name: string; over: Record<string, unknown>; expected: unknown };
  it('every maintenance case with paused: the same messages, no offer, `paused` unless an earlier reason won', () => {
    expect(V.decision.length).toBeGreaterThan(20);
    for (const c of V.decision as Case[]) expect([c.name, goalCheckInDecision({ ...V.base, ...c.over } as GoalCheckInInput)]).toEqual([c.name, c.expected]);
  });
  it('left out, every maintenance case is exactly as before', () => {
    for (const c of M.cases) expect([c.name, goalCheckInDecision({ ...M.base, ...c.over })]).toEqual([c.name, c.expected]);
  });
  it('the older types read it as noOptionLeft', () => {
    expect(checkInDecision({ ...V.base, ...V.olderTypes.over })).toEqual(V.olderTypes.expected);
    expect(V.olderTypes.expected.noOfferReason).toBe('noOptionLeft');
  });
  type DateCase = { name: string; pauses: never; from: string; to: string; expected: { overlapsPause?: boolean; insidePause?: boolean; pausedDays?: number } };
  it('the window: a break 1, 2 and 3 weeks back holds; 4 weeks back and a tombstoned one don’t', () => {
    for (const c of V.window as DateCase[]) expect([c.name, overlapsPause(c.pauses, c.from, c.to)]).toEqual([c.name, c.expected.overlapsPause]);
  });
  it('due: a week fully inside isn’t; the week after, and a part-week, are', () => {
    for (const c of V.due as DateCase[]) expect([c.name, insidePause(c.pauses, c.from, c.to), pausedDaysIn(c.pauses, c.from, c.to)]).toEqual([c.name, c.expected.insidePause, c.expected.pausedDays]);
  });
});

describe('the steps ramp hold (§3b)', () => {
  const base: StepRampInput = { stepsTarget: 6000, completeWeeks: 8, weeksAtCurrentTarget: 4, medicationMode: false, lastTwoWeeks: [{ avg: 7000, daysWithData: 7 }, { avg: 7100, daysWithData: 7 }] };
  it('a raise and a step back are both held', () => {
    expect(stepRamp(base).action).toBe('raise');
    expect(stepRamp({ ...base, paused: true })).toEqual({ action: 'hold', reason: 'paused', stepsTarget: 6000 });
    const low = { ...base, lastTwoWeeks: [{ avg: 3000, daysWithData: 7 }, { avg: 3100, daysWithData: 7 }] };
    expect(stepRamp(low).action).toBe('offerStepBack');
    expect(stepRamp({ ...low, paused: true }).action).toBe('hold');
  });
  it('the baseline weeks still win; left out, nothing changes', () => {
    expect(stepRamp({ ...base, completeWeeks: 1, paused: true })).toMatchObject({ reason: 'baselineWeeks' });
    expect(stepRamp({ ...base, paused: false })).toEqual(stepRamp(base));
  });
});
