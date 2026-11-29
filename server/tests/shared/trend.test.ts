import { emaTrend, milestones } from '../../src/shared/trend';
import { kgToLb, lbToKg } from '../../src/shared/units';

describe('emaTrend', () => {
  it('a single weigh-in seeds the trend', () => {
    expect(emaTrend([{ localDate: '2026-11-02', weightKg: 100 }])).toEqual([
      { localDate: '2026-11-02', trendKg: 100 },
    ]);
  });

  it('100 then 101 on consecutive days → 100.1', () => {
    const t = emaTrend([
      { localDate: '2026-11-02', weightKg: 100 },
      { localDate: '2026-11-03', weightKg: 101 },
    ]);
    expect(t).toHaveLength(2);
    expect(t[1].trendKg).toBeCloseTo(100.1, 10);
  });

  it('sorts unsorted input by localDate', () => {
    const t = emaTrend([
      { localDate: '2026-11-03', weightKg: 101 },
      { localDate: '2026-11-02', weightKg: 100 },
    ]);
    expect(t.map((p) => p.localDate)).toEqual(['2026-11-02', '2026-11-03']);
    expect(t[1].trendKg).toBeCloseTo(100.1, 10);
  });

  it('two weigh-ins on the same localDate use the later one', () => {
    const t = emaTrend([
      { localDate: '2026-11-02', weightKg: 100 },
      { localDate: '2026-11-03', weightKg: 105 },
      { localDate: '2026-11-03', weightKg: 101 },
    ]);
    expect(t).toHaveLength(2);
    expect(t[1].trendKg).toBeCloseTo(100.1, 10);
  });

  it('skips missing days rather than interpolating', () => {
    const t = emaTrend([
      { localDate: '2026-11-02', weightKg: 100 },
      { localDate: '2026-11-09', weightKg: 101 },
    ]);
    expect(t.map((p) => p.localDate)).toEqual(['2026-11-02', '2026-11-09']);
    expect(t[1].trendKg).toBeCloseTo(100.1, 10);
  });

  it('takes a custom alpha', () => {
    const t = emaTrend(
      [
        { localDate: '2026-11-02', weightKg: 100 },
        { localDate: '2026-11-03', weightKg: 102 },
      ],
      0.5
    );
    expect(t[1].trendKg).toBeCloseTo(101, 10);
  });

  it('empty in, empty out', () => {
    expect(emaTrend([])).toEqual([]);
  });

  it('does not mutate its input', () => {
    const input = [
      { localDate: '2026-11-03', weightKg: 101 },
      { localDate: '2026-11-02', weightKg: 100 },
    ];
    const copy = JSON.parse(JSON.stringify(input));
    emaTrend(input);
    expect(input).toEqual(copy);
  });
});

describe('milestones', () => {
  const inLb = (kgs: number[]) => kgs.map((kg) => Math.round(kgToLb(kg)));

  it('5 lb steps from 210 to 180 lb', () => {
    expect(inLb(milestones(lbToKg(210), lbToKg(180)))).toEqual([205, 200, 195, 190, 185, 180]);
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
