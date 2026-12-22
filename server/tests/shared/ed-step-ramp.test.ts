/**
 * #1049 (PM, 2026-12-20): with the eating-disorder setting on, the steps ramp never raises the
 * target by itself. Every existing stepRamp vector, run with the setting on: a raise becomes hold
 * `eatingDisorderSafe` with the same target and average; everything else (step backs, the other
 * holds, medication mode) is exactly as before.
 */
import fs from 'node:fs';
import path from 'node:path';

import { stepRamp } from '../../src/shared/checkin';

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'checkin', 'checkin-vectors.json'), 'utf8'));

describe('the steps ramp with the eating-disorder setting on (#1049)', () => {
  it.each((vectors.stepRamp as Array<{ name: string; input: object; expected: Record<string, unknown> }>).map((c) => [c.name, c] as const))('%s', (_n, c) => {
    const got = stepRamp({ ...(c.input as Parameters<typeof stepRamp>[0]), eatingDisorderSafe: true });
    if (c.expected.action === 'raise') {
      expect(got).toEqual({ action: 'hold', reason: 'eatingDisorderSafe', stepsTarget: (c.input as { stepsTarget: number }).stepsTarget, twoWeekAvg: c.expected.twoWeekAvg });
    } else {
      expect(got).toEqual(c.expected);
    }
  });

  it('some vectors raise, so the rule is exercised; left out, the setting is off', () => {
    const raises = (vectors.stepRamp as Array<{ input: object; expected: { action: string } }>).filter((c) => c.expected.action === 'raise');
    expect(raises.length).toBeGreaterThan(0);
    for (const c of raises) expect(stepRamp(c.input as never).action).toBe('raise');
  });
});
