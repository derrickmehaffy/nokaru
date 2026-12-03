import { emaTrend, milestones } from '../../src/shared/trend';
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

  it('a 5-day gap between points 4 and 5 is still one α step', () => {
    const pts = [
      ...series(100, 101, 102, 110),
      { localDate: day(11), weightKg: 100 }, // points 4 and 5 are 6 days apart
    ];
    const t = trends(emaTrend(pts));
    expect(t).toHaveLength(5);
    expect(t[4]).toBeCloseTo(101.9 + 0.1 * (100 - 101.9), 6);
  });

  it('a duplicate date before seeding uses the later entry', () => {
    const t = emaTrend([
      { localDate: day(2), weightKg: 120 },
      { localDate: day(2), weightKg: 100 },
      { localDate: day(3), weightKg: 101 },
      { localDate: day(4), weightKg: 102 },
    ]);
    expect(trends(t)).toEqual([100, 100.5, 101]);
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
