import { dailyWeighIns, emaTrend, milestones } from '../../src/shared/trend';
import { kgToLb, lbToKg } from '../../src/shared/units';

describe('emaTrend', () => {
  const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
  const series = (...ws: number[]) => ws.map((weightKg, i) => ({ localDate: day(i + 2), weightKg }));
  const trends = (pts: Array<{ trendKg: number }>) => pts.map((p) => Math.round(p.trendKg * 1e6) / 1e6);

  it('[100] → [100]', () => {
    expect(emaTrend(series(100))).toEqual([{ localDate: day(2), trendKg: 100 }]);
  });

  it('[100, 101] → [100, 100.5] (running mean while seeding)', () => {
    expect(trends(emaTrend(series(100, 101)))).toEqual([100, 100.5]);
  });

  it('[100, 101, 102, 110] → [100, 100.5, 101, 101.9]: seeded with the mean of 3, then one α step', () => {
    expect(trends(emaTrend(series(100, 101, 102, 110)))).toEqual([100, 100.5, 101, 101.9]);
  });

  it('a gap is time-aware (B2): 6 days apart is a step of 1 − 0.9^6, not 0.1', () => {
    const pts = [
      ...series(100, 101, 102, 110),
      { localDate: day(11), weightKg: 100 }, // points 4 and 5 are 6 days apart
    ];
    const t = trends(emaTrend(pts));
    expect(t).toHaveLength(5);
    expect(t[4]).toBeCloseTo(101.9 + (1 - 0.9 ** 6) * (100 - 101.9), 6);
  });

  it.each([
    [1, 0.1],
    [2, 0.19],
    [3, 0.271],
    [7, 0.521703],
    [14, 0.771232],
  ])('a %d-day step moves the trend by %d of the difference (weight-trend.md)', (gap, step) => {
    const pts = [...series(100, 100, 100), { localDate: day(4 + gap), weightKg: 110 }];
    expect(trends(emaTrend(pts))[3]).toBeCloseTo(100 + step * 10, 4);
  });

  it('seeding ignores gaps: the first 3 are a plain running mean', () => {
    expect(trends(emaTrend([{ localDate: day(2), weightKg: 100 }, { localDate: day(20), weightKg: 102 }]))).toEqual([100, 101]);
  });

  it('several on a day: the first of the day wins (A2)', () => {
    const t = emaTrend([
      { localDate: day(2), weightKg: 101, measuredAt: '2026-11-02T19:00:00Z' },
      { localDate: day(2), weightKg: 100, measuredAt: '2026-11-02T07:00:00Z' },
      { localDate: day(3), weightKg: 101 },
      { localDate: day(4), weightKg: 102 },
    ]);
    expect(trends(t)).toEqual([100, 100.5, 101]);
  });

  it('without measuredAt, the first in input order wins', () => {
    const t = emaTrend([
      { localDate: day(2), weightKg: 100 },
      { localDate: day(2), weightKg: 120 },
      { localDate: day(3), weightKg: 101 },
    ]);
    expect(trends(t)).toEqual([100, 100.5]);
  });

  it('sorts unsorted input by localDate', () => {
    const t = emaTrend([
      { localDate: day(3), weightKg: 101 },
      { localDate: day(2), weightKg: 100 },
    ]);
    expect(t.map((p) => p.localDate)).toEqual([day(2), day(3)]);
    expect(trends(t)).toEqual([100, 100.5]);
  });

  it('takes a custom alpha after seeding', () => {
    expect(trends(emaTrend(series(100, 100, 100, 104), 0.5))).toEqual([100, 100, 100, 102]);
  });

  it('empty in, empty out', () => {
    expect(emaTrend([])).toEqual([]);
  });

  it('does not mutate its input', () => {
    const input = [
      { localDate: day(3), weightKg: 101 },
      { localDate: day(2), weightKg: 100 },
    ];
    const copy = JSON.parse(JSON.stringify(input));
    emaTrend(input);
    expect(input).toEqual(copy);
  });
});

describe('milestones', () => {
  const inLb = (kgs: number[]) => kgs.map((kg) => Math.round(kgToLb(kg)));

  it('5 lb steps from 250 to 200 lb', () => {
    expect(inLb(milestones(lbToKg(250), lbToKg(200)))).toEqual([245, 240, 235, 230, 225, 220, 215, 210, 205, 200]);
  });

  it('starts at the first multiple of the step below an odd start, ends at the goal', () => {
    expect(inLb(milestones(lbToKg(212.6), lbToKg(198.4)))).toEqual([210, 205, 200, 198]);
  });

  it('counts up for a gain goal', () => {
    expect(inLb(milestones(lbToKg(150), lbToKg(165)))).toEqual([155, 160, 165]);
  });

  it('takes a custom step', () => {
    expect(inLb(milestones(lbToKg(210), lbToKg(190), 10))).toEqual([200, 190]);
  });

  it('start at the goal has no milestones', () => {
    expect(milestones(90, 90)).toEqual([]);
  });

  it('returns kg', () => {
    expect(milestones(lbToKg(210), lbToKg(200))).toEqual([lbToKg(205), lbToKg(200)]);
  });
});

describe('dailyWeighIns (weight-trend.md A2): one per day, the same for the trend and the check-in rate', () => {
  const at = (h: number) => `2026-11-02T${String(h).padStart(2, '0')}:00:00Z`;

  it('a manual entry beats an import, even a later one', () => {
    const out = dailyWeighIns([
      { localDate: '2026-11-02', weightKg: 90, measuredAt: at(6), manual: false },
      { localDate: '2026-11-02', weightKg: 89.5, measuredAt: at(20), manual: true },
    ]);
    expect(out.map((p) => p.weightKg)).toEqual([89.5]);
  });

  it('between two of a kind, the earliest measuredAt wins, whatever the input order', () => {
    const late = { localDate: '2026-11-02', weightKg: 91, measuredAt: at(21), manual: false };
    const early = { localDate: '2026-11-02', weightKg: 90, measuredAt: at(6), manual: false };
    expect(dailyWeighIns([late, early])[0].weightKg).toBe(90);
    expect(dailyWeighIns([early, late])[0].weightKg).toBe(90);
    const m1 = { ...late, manual: true };
    const m2 = { ...early, manual: true };
    expect(dailyWeighIns([m1, m2])[0].weightKg).toBe(90);
  });

  it('sorted by date, one per date, and each caller’s own fields kept', () => {
    const out = dailyWeighIns([
      { localDate: '2026-11-03', weightKg: 90, id: 'b' },
      { localDate: '2026-11-02', weightKg: 91, id: 'a' },
      { localDate: '2026-11-03', weightKg: 92, id: 'c' },
    ]);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('empty in, empty out; the input is never changed', () => {
    expect(dailyWeighIns([])).toEqual([]);
    const input = [{ localDate: '2026-11-03', weightKg: 90 }, { localDate: '2026-11-02', weightKg: 91 }];
    const before = JSON.stringify(input);
    dailyWeighIns(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
