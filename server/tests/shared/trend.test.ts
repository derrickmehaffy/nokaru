import { dailyWeighIns, emaTrend, milestones } from '../../src/shared/trend';
import { kgToLb, lbToKg } from '../../src/shared/units';

describe('emaTrend', () => {
  const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
  const series = (...ws: number[]) => ws.map((weightKg, i) => ({ localDate: day(i + 2), weightKg }));
  const trends = (pts: Array<{ trendKg: number }>) => pts.map((p) => Math.round(p.trendKg * 1e6) / 1e6);

  it('[60] → [60]', () => {
    expect(emaTrend(series(60))).toEqual([{ localDate: day(2), trendKg: 60 }]);
  });

  it('[60, 61] → [60, 60.5] (running mean while seeding)', () => {
    expect(trends(emaTrend(series(60, 61)))).toEqual([60, 60.5]);
  });

  it('[60, 61, 62, 70] → [60, 60.5, 61, 61.9]: seeded with the mean of 3, then one α step', () => {
    expect(trends(emaTrend(series(60, 61, 62, 70)))).toEqual([60, 60.5, 61, 61.9]);
  });

  it('a gap is time-aware (B2): 6 days apart is a step of 1 − 0.9^6, not 0.1', () => {
    const pts = [
      ...series(60, 61, 62, 70),
      { localDate: day(11), weightKg: 60 }, // points 4 and 5 are 6 days apart
    ];
    const t = trends(emaTrend(pts));
    expect(t).toHaveLength(5);
    expect(t[4]).toBeCloseTo(61.9 + (1 - 0.9 ** 6) * (60 - 61.9), 6);
  });

  it.each([
    [1, 0.1],
    [2, 0.19],
    [3, 0.271],
    [7, 0.521703],
    [14, 0.771232],
  ])('a %d-day step moves the trend by %d of the difference (weight-trend.md)', (gap, step) => {
    const pts = [...series(60, 60, 60), { localDate: day(4 + gap), weightKg: 70 }];
    expect(trends(emaTrend(pts))[3]).toBeCloseTo(60 + step * 10, 4);
  });

  it('seeding ignores gaps: the first 3 are a plain running mean', () => {
    expect(trends(emaTrend([{ localDate: day(2), weightKg: 60 }, { localDate: day(20), weightKg: 62 }]))).toEqual([60, 61]);
  });

  it('several on a day: the first of the day wins (A2)', () => {
    const t = emaTrend([
      { localDate: day(2), weightKg: 61, measuredAt: '2026-11-02T19:00:00Z' },
      { localDate: day(2), weightKg: 60, measuredAt: '2026-11-02T07:00:00Z' },
      { localDate: day(3), weightKg: 61 },
      { localDate: day(4), weightKg: 62 },
    ]);
    expect(trends(t)).toEqual([60, 60.5, 61]);
  });

  it('without measuredAt, the first in input order wins', () => {
    const t = emaTrend([
      { localDate: day(2), weightKg: 60 },
      { localDate: day(2), weightKg: 70 },
      { localDate: day(3), weightKg: 61 },
    ]);
    expect(trends(t)).toEqual([60, 60.5]);
  });

  it('sorts unsorted input by localDate', () => {
    const t = emaTrend([
      { localDate: day(3), weightKg: 61 },
      { localDate: day(2), weightKg: 60 },
    ]);
    expect(t.map((p) => p.localDate)).toEqual([day(2), day(3)]);
    expect(trends(t)).toEqual([60, 60.5]);
  });

  it('takes a custom alpha after seeding', () => {
    expect(trends(emaTrend(series(60, 60, 60, 64), 0.5))).toEqual([60, 60, 60, 62]);
  });

  it('empty in, empty out', () => {
    expect(emaTrend([])).toEqual([]);
  });

  it('does not mutate its input', () => {
    const input = [
      { localDate: day(3), weightKg: 61 },
      { localDate: day(2), weightKg: 60 },
    ];
    const copy = JSON.parse(JSON.stringify(input));
    emaTrend(input);
    expect(input).toEqual(copy);
  });
});

describe('milestones', () => {
  const inLb = (kgs: number[]) => kgs.map((kg) => Math.round(kgToLb(kg)));

  it('5 lb steps from 160 to 110 lb', () => {
    expect(inLb(milestones(lbToKg(160), lbToKg(110)))).toEqual([155, 150, 145, 140, 135, 130, 125, 120, 115, 110]);
  });

  it('starts at the first multiple of the step below an odd start, ends at the goal', () => {
    expect(inLb(milestones(lbToKg(122.6), lbToKg(108.4)))).toEqual([120, 115, 110, 108]);
  });

  it('counts up for a gain goal', () => {
    expect(inLb(milestones(lbToKg(150), lbToKg(165)))).toEqual([155, 160, 165]);
  });

  it('takes a custom step', () => {
    expect(inLb(milestones(lbToKg(120), lbToKg(100), 10))).toEqual([110, 100]);
  });

  it('start at the goal has no milestones', () => {
    expect(milestones(60, 60)).toEqual([]);
  });

  it('returns kg', () => {
    expect(milestones(lbToKg(120), lbToKg(110))).toEqual([lbToKg(115), lbToKg(110)]);
  });
});

describe('dailyWeighIns (weight-trend.md A2): one per day, the same for the trend and the check-in rate', () => {
  const at = (h: number) => `2026-11-02T${String(h).padStart(2, '0')}:00:00Z`;

  it('a manual entry beats an import, even a later one', () => {
    const out = dailyWeighIns([
      { localDate: '2026-11-02', weightKg: 60, measuredAt: at(6), manual: false },
      { localDate: '2026-11-02', weightKg: 59.5, measuredAt: at(20), manual: true },
    ]);
    expect(out.map((p) => p.weightKg)).toEqual([59.5]);
  });

  it('between two of a kind, the earliest measuredAt wins, whatever the input order', () => {
    const late = { localDate: '2026-11-02', weightKg: 61, measuredAt: at(21), manual: false };
    const early = { localDate: '2026-11-02', weightKg: 60, measuredAt: at(6), manual: false };
    expect(dailyWeighIns([late, early])[0].weightKg).toBe(60);
    expect(dailyWeighIns([early, late])[0].weightKg).toBe(60);
    const m1 = { ...late, manual: true };
    const m2 = { ...early, manual: true };
    expect(dailyWeighIns([m1, m2])[0].weightKg).toBe(60);
  });

  it('sorted by date, one per date, and each caller’s own fields kept', () => {
    const out = dailyWeighIns([
      { localDate: '2026-11-03', weightKg: 60, id: 'b' },
      { localDate: '2026-11-02', weightKg: 61, id: 'a' },
      { localDate: '2026-11-03', weightKg: 62, id: 'c' },
    ]);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('empty in, empty out; the input is never changed', () => {
    expect(dailyWeighIns([])).toEqual([]);
    const input = [{ localDate: '2026-11-03', weightKg: 60 }, { localDate: '2026-11-02', weightKg: 61 }];
    const before = JSON.stringify(input);
    dailyWeighIns(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
