/**
 * Progress v2 maths (phase 3 PR 3): chart geometry, the staircase (best-so-far steps stay
 * filled), the goal-date range and the week's trend change, plus the date-bounded read.
 */
import { emaTrend, lbToKg, type WeighIn } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createDb } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { weighInsSince, weighInWindow } from '@/data/queries';
import { addDays, chartGeometry, rangeStart, weekChangeKg } from '../chart';
import { goalDateRange } from '../goalDate';
import { labelStride, staircase } from '../staircase';

const series = (from: string, lbs: number[]): WeighIn[] => lbs.map((lb, i) => ({ localDate: addDays(from, i), weightKg: lbToKg(lb) }));

describe('chartGeometry', () => {
  const weighIns = series('2026-11-02', [225, 224.6, 224.8, 224.0, 223.6, 223.9, 223.0]);
  const trend = emaTrend(weighIns);
  const base = { weighIns, trend, endKg: trend[trend.length - 1].trendKg, today: '2026-11-08', units: 'imperial' as const, width: 296, height: 170 };

  it('spans the first weigh-in to today, three whole-number gridlines, dots for every weigh-in', () => {
    const g = chartGeometry({ ...base, nextMilestoneKg: lbToKg(220) });
    expect(g.dots).toHaveLength(7);
    expect(g.dots[0].x).toBe(30);
    expect(g.dots[6].x).toBe(288);
    expect(g.yTicks.map((t) => t.label)).toEqual(['226', '223', '220']);
    expect(g.yTicks[0].y).toBe(14);
    expect(g.yTicks[2].y).toBe(138);
    expect(g.milestone).toEqual({ y: 138, label: 'Next 220', labelX: 288, labelAnchor: 'end' });
    expect(g.line.startsWith('M30.0,')).toBe(true);
    expect(g.area.endsWith('Z')).toBe(true);
    expect(g.startLabel).toBe('Nov 2');
  });

  it('labels the end with the hero value and reads the chart aloud', () => {
    const g = chartGeometry({ ...base, endKg: lbToKg(222.8), nextMilestoneKg: lbToKg(220) });
    expect(g.end?.label).toBe('222.8');
    expect(g.spoken).toBe('Weigh-ins from 225.0 down to 223.0 lb since Nov 2; trend weight 222.8; next milestone 220 marked');
  });

  it('leaves a far-off milestone off the chart rather than squash the data', () => {
    const g = chartGeometry({ ...base, nextMilestoneKg: lbToKg(200) });
    expect(g.milestone).toBeNull();
    expect(g.yTicks.map((t) => t.label)).toEqual(['225', '224', '223']);
  });

  it('metric: the axis is in kg', () => {
    const g = chartGeometry({ ...base, units: 'metric', nextMilestoneKg: null });
    expect(g.end?.label).toBe((Math.round(base.endKg * 10) / 10).toFixed(1));
    expect(g.spoken).toContain('kg since Nov 2');
  });

  it('no weigh-ins: nothing to draw, and it says so', () => {
    const g = chartGeometry({ ...base, weighIns: [], trend: [], endKg: null, nextMilestoneKg: null });
    expect(g.dots).toEqual([]);
    expect(g.spoken).toBe('No weigh-ins in this range yet');
  });

  it('moves the "Next" label to the left when the end label would sit on it (QA on #108)', () => {
    // The trend ends right on the milestone: the end label and "Next 223" would share a line
    const g = chartGeometry({ ...base, endKg: trend[trend.length - 1].trendKg, nextMilestoneKg: trend[trend.length - 1].trendKg });
    expect(g.milestone).toMatchObject({ labelX: 34, labelAnchor: 'start' });
    // Far apart: it stays at the right end
    const apart = chartGeometry({ ...base, nextMilestoneKg: lbToKg(220) });
    expect(apart.milestone).toMatchObject({ labelX: 288, labelAnchor: 'end' });
  });

  it('a single day puts the end label right of the point, clear of the y labels', () => {
    const one = series('2026-11-08', [220.5]);
    const g = chartGeometry({ ...base, weighIns: one, trend: emaTrend(one), endKg: lbToKg(220.5), nextMilestoneKg: null });
    expect(g.end).toMatchObject({ x: 30, labelX: 38, labelAnchor: 'start' });
    expect(chartGeometry({ ...base, nextMilestoneKg: null }).end).toMatchObject({ labelX: 280, labelAnchor: 'end' });
  });

  it('the start date carries its year when it is not this year (QA on #108)', () => {
    const label = (from: string, today: string) => {
      const w = series(from, [242, 240]);
      return chartGeometry({ ...base, weighIns: w, trend: emaTrend(w), today, nextMilestoneKg: null });
    };
    // A full year, and QA's 364-day case, both cross into this year
    expect(label('2025-11-30', '2026-11-30').startLabel).toBe('Nov 30, 2025');
    expect(label('2025-11-30', '2026-11-29').startLabel).toBe('Nov 30, 2025');
    expect(label('2025-11-30', '2026-11-29').spoken).toContain('since Nov 30, 2025');
    // A short range across New Year still says which year
    expect(label('2025-12-20', '2026-01-10').startLabel).toBe('Dec 20, 2025');
    // Within this year: no year
    expect(label('2026-01-05', '2026-11-30').startLabel).toBe('Jan 5');
  });

  it('range starts: 30 and 90 days ending today; All from the start date', () => {
    expect(rangeStart('30d', '2026-11-28', '2026-01-01')).toBe('2026-10-30');
    expect(rangeStart('90d', '2026-11-28', '2026-01-01')).toBe('2026-08-31');
    expect(rangeStart('all', '2026-11-28', '2026-01-01')).toBe('2026-01-01');
  });
});

describe('weekChangeKg', () => {
  it('is the trend now against the last point at least 7 days earlier', () => {
    const t = [
      { localDate: '2026-11-01', trendKg: 101 },
      { localDate: '2026-11-03', trendKg: 100.8 },
      { localDate: '2026-11-10', trendKg: 100.4 },
    ];
    expect(weekChangeKg(t)).toBeCloseTo(-0.4, 6);
    expect(weekChangeKg(t.slice(1))).toBeCloseTo(-0.4, 6);
    expect(weekChangeKg([{ localDate: '2026-11-08', trendKg: 1 }, { localDate: '2026-11-10', trendKg: 1 }])).toBeNull();
  });
});

describe('staircase', () => {
  const start = lbToKg(225);
  const goal = lbToKg(182);

  it('the mockup: 9 steps to 182, the first 44 percent done at 222.8', () => {
    const v = staircase({ startWeightKg: start, goalWeightKg: goal, trendKg: [start, lbToKg(222.8)], units: 'imperial' });
    expect(v?.stairs.map((s) => s.label)).toEqual(['220', '215', '210', '205', '200', '195', '190', '185', '182']);
    expect(v?.stairs[0]).toMatchObject({ fill: 0.44, state: 'next' });
    expect(v?.stairs.slice(1).every((s) => s.fill === 0 && s.state === 'todo')).toBe(true);
    expect(v?.stairs[8].goal).toBe(true);
    expect(v?.nextLine).toBe('Next 220 · 2.8 to go');
    expect(v?.goalLabel).toBe('182');
    expect(v?.bestLine).toBeNull();
    expect(v?.spoken).toBe('Staircase of 9 milestones; 0 done; step 225 to 220 is 44 percent done');
  });

  it('a step reached stays filled when the trend goes back up, with a best-so-far line', () => {
    const v = staircase({
      startWeightKg: start,
      goalWeightKg: goal,
      trendKg: [start, lbToKg(219.5), lbToKg(221.2)],
      units: 'imperial',
    });
    expect(v?.stairs[0]).toMatchObject({ fill: 1, state: 'done' });
    // Next step 215 from 220: the current 221.2 is above 220, so no partial fill
    expect(v?.stairs[1]).toMatchObject({ fill: 0, state: 'next' });
    expect(v?.nextLine).toBe('Next 215 · 6.2 to go');
    expect(v?.bestLine).toBe('Best so far 219.5 lb');
  });

  it('the next step (kg) for the chart is the best-so-far one after a rebound, not the current trend\'s', () => {
    // QA's case on #108: best 209.8, trend back up to 210.9; Today's wording would say 210
    const v = staircase({ startWeightKg: start, goalWeightKg: goal, trendKg: [start, lbToKg(209.8), lbToKg(210.9)], units: 'imperial' });
    expect(v?.nextLine).toBe('Next 205 · 5.9 to go');
    expect(v?.nextKg).toBeCloseTo(lbToKg(205), 6);
    expect(staircase({ startWeightKg: start, goalWeightKg: goal, trendKg: [start, lbToKg(181)], units: 'imperial' })?.nextKg).toBeNull();
  });

  it('goal reached', () => {
    const v = staircase({ startWeightKg: start, goalWeightKg: goal, trendKg: [start, lbToKg(181.9)], units: 'imperial' });
    expect(v?.stairs.every((s) => s.fill === 1)).toBe(true);
    expect(v?.nextLine).toBe('Goal reached');
  });

  it('metric labels are kg, one decimal', () => {
    const v = staircase({ startWeightKg: start, goalWeightKg: goal, trendKg: [start, lbToKg(222.8)], units: 'metric' });
    expect(v?.stairs[0].label).toBe('99.8');
    expect(v?.nextLine).toBe('Next 99.8 · 1.3 to go');
  });

  it('step labels are whole pounds; the goal label stays exact', () => {
    const v = staircase({ startWeightKg: start, goalWeightKg: 82, trendKg: [start], units: 'imperial' });
    expect(v?.stairs[v.stairs.length - 1].label).toBe('181');
    expect(v?.goalLabel).toBe('180.8');
  });

  it('no steps when the goal is the start', () => {
    expect(staircase({ startWeightKg: start, goalWeightKg: start, trendKg: [start], units: 'imperial' })).toBeNull();
  });
});

describe('labelStride', () => {
  // The cover's staircase row is about 315 dp wide
  const cover = { width: 315, fontScale: 1, maxScale: 1.3 };
  it("every label when they fit: the mockup's 9 steps", () => {
    expect(labelStride({ ...cover, count: 9, longest: 3 })).toBe(1);
    expect(labelStride({ ...cover, count: 8, longest: 3 })).toBe(1);
  });
  it('every other label with 12 steps (QA on #108: they read "2…")', () => {
    expect(labelStride({ ...cover, count: 12, longest: 3 })).toBe(2);
  });
  it('wider labels and larger text thin them more; the scale is capped', () => {
    expect(labelStride({ ...cover, count: 12, longest: 4 })).toBe(2);
    expect(labelStride({ ...cover, count: 12, longest: 4, fontScale: 1.3 })).toBe(2);
    // "110.0" kg at the capped 1.3: every third
    expect(labelStride({ ...cover, count: 12, longest: 5, fontScale: 1.3 })).toBe(3);
    expect(labelStride({ ...cover, count: 12, longest: 5, fontScale: 2 })).toBe(3);
  });
  it('no width yet, or one step: no thinning', () => {
    expect(labelStride({ ...cover, count: 12, longest: 3, width: 0 })).toBe(1);
    expect(labelStride({ ...cover, count: 1, longest: 3 })).toBe(1);
  });
});

describe('goalDateRange', () => {
  const steady = (days: number, perWeekKg: number, startKg = 100) =>
    Array.from({ length: days + 1 }, (_, i) => ({ localDate: addDays('2026-11-01', i), trendKg: startKg - (perWeekKg * i) / 7 }));

  it('nothing before 4 weeks of trend', () => {
    expect(goalDateRange(steady(20, 0.5), 90, '2026-11-21')).toBeNull();
  });

  it('a range of months from the last 4 weeks pace, years only when not this year', () => {
    // 0.5 kg a week, at 98 after 28 days: 8 kg is 16 weeks; 12.8 to 20.8 weeks from Nov 29
    expect(goalDateRange(steady(28, 0.5), 90, '2026-11-29')).toBe('around Feb–Apr 2027');
    // 2 kg is 4 weeks: 3.2 to 5.2 weeks, Dec 21 to Jan 4
    expect(goalDateRange(steady(28, 0.5), 96, '2026-11-29')).toBe('around Dec 2026–Jan 2027');
    expect(goalDateRange(steady(28, 0.25, 100), 98.5, '2026-11-29')).toBe('around Dec');
  });

  it('nothing when the trend moves away from the goal, is flat, or the date is over two years out', () => {
    expect(goalDateRange(steady(28, -0.5), 90, '2026-11-29')).toBeNull();
    expect(goalDateRange(steady(28, 0), 90, '2026-11-29')).toBeNull();
    expect(goalDateRange(steady(28, 0.05), 80, '2026-11-29')).toBeNull();
  });
});

describe('weighInsSince', () => {
  it('reads one weigh-in per date in the range (the later one), and the 90-day window uses it', async () => {
    setClock(() => Date.parse('2026-11-28T18:00:00Z'));
    const db = createDb('memory');
    let n = 0;
    const weigh = (date: string, kg: number, time: string) =>
      enqueue(db, {
        entity: 'weight_entries',
        clientId: `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        op: 'create',
        payload: { measuredAt: `${date}T${time}:00.000Z`, localDate: date, weightKg: kg, source: 'manual', externalId: null },
      });
    await weigh('2026-01-05', 101, '07:00');
    await weigh('2026-11-27', 99.5, '06:00');
    await weigh('2026-11-27', 99.2, '09:00');
    await weigh('2026-12-01', 98, '07:00'); // after the range
    expect(weighInsSince(db, '2026-01-01', '2026-11-28')).toEqual([
      { localDate: '2026-01-05', weightKg: 101 },
      { localDate: '2026-11-27', weightKg: 99.2 },
    ]);
    expect(weighInWindow(db, '2026-11-28')).toEqual([{ localDate: '2026-11-27', weightKg: 99.2 }]);
    setClock(null);
  });
});
