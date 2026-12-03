import fs from 'node:fs';
import path from 'node:path';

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
  type IfThenEvent,
  type IfThenPlan,
} from '../../src/shared';

type Case<I> = { name?: string; input: I; expected: unknown };
type IfThenCase = { name: string; steps: Array<{ event: IfThenEvent; result: unknown; plans: IfThenPlan[] }> };

const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'checkin', 'checkin-vectors.json'), 'utf8'),
) as {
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

describe('the check-in vectors (checkin-vectors.json)', () => {
  it('are the agreed set of 129 (v1.4)', () => {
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
  });

  it('A33: a caller that passes no ramp facts gets no steps option (the safe default)', () => {
    for (const c of vectors.checkIn) {
      const { stepRampAction: _a, stepsTwoWeekAvg: _b, ...older } = c.input as Record<string, unknown>;
      const decision = checkInDecision(older as never);
      const options = decision.offer?.options ?? [];
      expect(options.some((o: { kind: string }) => o.kind === 'increaseSteps')).toBe(false);
    }
  });

  it('A33: every case carries the two new inputs, as stepRamp gives them', () => {
    for (const c of vectors.checkIn) {
      const input = c.input as { stepRampAction?: string; stepsTwoWeekAvg?: number | null };
      expect(['raise', 'hold', 'offerStepBack']).toContain(input.stepRampAction);
      expect(input.stepsTwoWeekAvg === null || typeof input.stepsTwoWeekAvg === 'number').toBe(true);
    }
  });

  it('CHECKIN_CONSTANTS equals the vectors constants', () => {
    expect(CHECKIN_CONSTANTS).toEqual(vectors.constants);
  });

  describe('lossRate', () => {
    it.each(rows(vectors.lossRate))('%s', (_n, c) => expect(lossRate(c.input)).toEqual(c.expected));
  });

  describe('checkInDecision', () => {
    it.each(rows(vectors.checkIn))('%s', (_n, c) => expect(checkInDecision(c.input)).toEqual(c.expected));
  });

  describe('clampManualTarget', () => {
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

  describe('milestoneProgress', () => {
    it.each(rows(vectors.milestones))('%s', (_n, c) => expect(milestoneProgress(c.input)).toEqual(c.expected));
  });

  describe('ifThenReduce', () => {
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
});

describe('stored if-then events (check-ins.ifThenEvents)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { IfThenEventRecord } = require('../../src/shared/schemas');
  it('every vector event is a valid stored record, so the plans can be rebuilt from storage', () => {
    for (const c of (vectors.ifThen as Array<{ steps: Array<{ event: unknown }> }>)) {
      for (const step of c.steps) expect(IfThenEventRecord.safeParse(step.event).success).toBe(true);
    }
  });
});

/**
 * The fixture is a verbatim copy of the research file. Where the research folder is available (the
 * main checkout, or NOKARU_RESEARCH_DIR), any difference fails: copy a new version in deliberately,
 * never by drift. In CI the folder is absent (git-ignored), so this is skipped there.
 */
describe('the fixture matches the research library', () => {
  const candidates = [process.env.NOKARU_RESEARCH_DIR, path.join(__dirname, '..', '..', '..', 'docs', 'research', 'library')].filter(
    (d): d is string => !!d,
  );
  const dir = candidates.find((d) => fs.existsSync(path.join(d, 'checkin-vectors.json')));

  (dir ? it : it.skip)('checkin-vectors.json is unchanged', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'checkin', 'checkin-vectors.json'), 'utf8')).toBe(
      fs.readFileSync(path.join(dir!, 'checkin-vectors.json'), 'utf8'),
    );
  });
});
