/**
 * The 129 check-in vectors (docs/research/library/checkin-vectors.json v1.4, decisions A1–A33, plus #525's atGoal), read
 * straight from the server's fixture (no app copy) and run through @nokaru/shared: the app has no
 * check-in rules of its own. Every message and copy key a vector returns must exist in the
 * check-in copy (copy-deck-checkin.md).
 */
import {
  CHECKIN_CONSTANTS,
  checkInDecision,
  clampManualTarget,
  ifThenReduce,
  lossRate,
  milestoneProgress,
  proteinDayFor,
  proteinDays,
  proteinDayThreshold,
  stepRamp,
  stepsBaseline,
  suggestionArea,
  type CheckInDecision,
  type IfThenEvent,
  type IfThenPlan,
  type SafetyMessage,
  type StepRampResult,
} from '@nokaru/shared';

import rawVectors from '../../../../../server/tests/fixtures/checkin/checkin-vectors.json';
import { checkinCopy, type CheckinCopyKey } from '../copy';

type Case<I> = { name?: string; input: I; expected: unknown };
type IfThenCase = { name: string; steps: { event: IfThenEvent; result: unknown; plans: IfThenPlan[] }[] };

const vectors = rawVectors as unknown as {
  version: string;
  constants: unknown;
  lossRate: Case<Parameters<typeof lossRate>[0]>[];
  checkIn: Case<Parameters<typeof checkInDecision>[0]>[];
  manualTargetClamp: Case<Parameters<typeof clampManualTarget>[0]>[];
  stepsBaseline: Case<Parameters<typeof stepsBaseline>[0]>[];
  stepRamp: Case<Parameters<typeof stepRamp>[0]>[];
  proteinDayThreshold: Case<{ proteinG: number }>[];
  proteinDays: Case<Parameters<typeof proteinDays>[0]>[];
  milestones: Case<Parameters<typeof milestoneProgress>[0]>[];
  ifThen: IfThenCase[];
  suggestionArea: Case<Parameters<typeof suggestionArea>[0]>[];
};

/** `[label, case]` rows for `it.each`: the case's name, or its input when it has none. */
const rows = <I>(cases: Case<I>[]) => cases.map((c, i) => [c.name ?? `#${i + 1} ${JSON.stringify(c.input)}`, c] as const);

it('app vectors are the server fixture (version and 129 cases)', () => {
  expect(vectors.version).toBe('1.4');
  const counts = [
    vectors.lossRate,
    vectors.checkIn,
    vectors.manualTargetClamp,
    vectors.stepsBaseline,
    vectors.stepRamp,
    vectors.proteinDayThreshold,
    vectors.proteinDays,
    vectors.milestones,
    vectors.ifThen,
    vectors.suggestionArea,
  ].map((g) => g.length);
  expect(counts).toEqual([16, 45, 7, 7, 24, 8, 2, 8, 7, 5]);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(129);
  expect(CHECKIN_CONSTANTS).toEqual(vectors.constants);
});

describe('lossRate', () => {
  it.each(rows(vectors.lossRate))('%s', (_n, c) => expect(lossRate(c.input)).toEqual(c.expected));
});

describe('checkIn', () => {
  it.each(rows(vectors.checkIn))('%s', (_n, c) => expect(checkInDecision(c.input)).toEqual(c.expected));
});

describe('manualTargetClamp', () => {
  it.each(rows(vectors.manualTargetClamp))('%s', (_n, c) => expect(clampManualTarget(c.input)).toEqual(c.expected));
});

describe('stepsBaseline', () => {
  it.each(rows(vectors.stepsBaseline))('%s', (_n, c) => expect(stepsBaseline(c.input)).toEqual(c.expected));
});

describe('stepRamp', () => {
  it.each(rows(vectors.stepRamp))('%s', (_n, c) => expect(stepRamp(c.input)).toEqual(c.expected));
});

describe('proteinDayThreshold', () => {
  it.each(rows(vectors.proteinDayThreshold))('%s', (_n, c) => {
    expect(proteinDayThreshold(c.input)).toEqual(c.expected);
    expect({ proteinDayG: proteinDayFor(c.input.proteinG) }).toEqual(c.expected);
  });
});

describe('proteinDays', () => {
  it.each(rows(vectors.proteinDays))('%s', (_n, c) => expect(proteinDays(c.input)).toEqual(c.expected));
});

describe('milestones', () => {
  it.each(rows(vectors.milestones))('%s', (_n, c) => expect(milestoneProgress(c.input)).toEqual(c.expected));
});

describe('ifThen', () => {
  it.each(vectors.ifThen.map((c) => [c.name, c] as const))('%s', (_n, c) => {
    let plans: IfThenPlan[] = [];
    for (const [i, step] of c.steps.entries()) {
      const before = JSON.stringify(plans);
      const out = ifThenReduce(plans, step.event);
      expect(JSON.stringify(plans)).toBe(before); // the input list is never changed
      expect({ step: i + 1, result: out.result, plans: out.plans }).toEqual({ step: i + 1, result: step.result, plans: step.plans });
      plans = out.plans;
    }
  });
});

describe('suggestionArea', () => {
  it.each(rows(vectors.suggestionArea))('%s', (_n, c) => expect(suggestionArea(c.input)).toEqual(c.expected));
});

it('every message and copy key a vector returns exists in the check-in copy', () => {
  const keys = new Set<string>();
  for (const c of vectors.checkIn) {
    const d = c.expected as { messages: { key: string }[]; offer: { key: string } | null };
    for (const m of d.messages) keys.add(m.key);
    if (d.offer) keys.add(d.offer.key);
  }
  for (const c of vectors.stepRamp) {
    const r = c.expected as { undo?: { copyKey: string } };
    if (r.undo) keys.add(r.undo.copyKey);
  }
  // The vectors do return keys (guards against a fixture change that would make this vacuous).
  expect([...keys].sort()).toEqual(
    expect.arrayContaining(['offer.slow', 'safety.doctor', 'safety.fast', 'safety.lowWeek', 'steps.raise.undo']),
  );
  const missing = [...keys].filter((k) => !(k in checkinCopy) || !checkinCopy[k as keyof typeof checkinCopy]);
  expect(missing).toEqual([]);
});

// Compile time: every key type the shared rules can return is a check-in copy key (tsc fails here
// when shared adds a key the copy lacks).
type IsCopyKey<K> = [K] extends [CheckinCopyKey] ? true : false;
type SharedKeys = [
  IsCopyKey<SafetyMessage['key']>,
  IsCopyKey<NonNullable<CheckInDecision['offer']>['key']>,
  IsCopyKey<Extract<StepRampResult, { action: 'raise' }>['undo']['copyKey']>,
];

it('every shared key type is a check-in copy key (compile-time)', () => {
  const allCopyKeys: SharedKeys = [true, true, true];
  expect(allCopyKeys).toEqual([true, true, true]);
});
