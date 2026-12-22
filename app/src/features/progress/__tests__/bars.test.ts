import { averageOf, barGeometry, daysAtTarget, niceCeil, rangeDates, streak } from '../bars';

describe('daily bars', () => {
  it('rangeDates: the last 7 / 30 days, oldest first, never before the start', () => {
    expect(rangeDates('7d', '2026-11-28', '2026-01-01')).toEqual(['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']);
    expect(rangeDates('30d', '2026-11-28', '2026-01-01')).toHaveLength(30);
    expect(rangeDates('7d', '2026-11-28', '2026-11-27')).toEqual(['2026-11-27', '2026-11-28']);
  });

  it('niceCeil rounds the scale up to 1, 2, 2.5 or 5 × 10ⁿ', () => {
    expect([0, 7, 1893, 2100, 8000, 12345].map(niceCeil)).toEqual([1, 10, 2000, 2500, 10000, 20000]);
  });

  it('barGeometry: bars only for days with a value, the target line inside the plot, at-target marked', () => {
    const g = barGeometry({
      days: [
        { localDate: 'a', value: 1000 },
        { localDate: 'b', value: null },
        { localDate: 'c', value: 2000 },
      ],
      target: 1893,
      width: 300,
      height: 150,
      fontSize: 12,
      format: (v) => `${v}`,
    });
    // With a target, the label is the target's value, just above its line
    expect(g.topLabel).toBe('1893');
    expect(g.topY).toBeCloseTo((g.targetY as number) - 4);
    expect(barGeometry({ days: [{ localDate: 'a', value: 1200 }], target: null, width: 300, height: 150, fontSize: 12, format: (v) => `${v}` }).topLabel).toBe('2000');
    expect(g.bars.map((b) => [b.localDate, b.atTarget])).toEqual([
      ['a', false],
      ['c', true],
    ]);
    expect(g.targetY).toBeGreaterThan(g.plot.y0);
    expect(g.targetY).toBeLessThan(g.plot.y1);
    // Full height for the top value; each bar stays in its slot
    expect(g.bars[1].y).toBeCloseTo(g.plot.y0);
    expect(g.bars[1].x + g.bars[1].w).toBeLessThanOrEqual(300);
  });

  it('averageOf and daysAtTarget skip empty days', () => {
    const days = [
      { localDate: 'a', value: 10 },
      { localDate: 'b', value: null },
      { localDate: 'c', value: 30 },
    ];
    expect(averageOf(days)).toBe(20);
    expect(averageOf([{ localDate: 'a', value: null }])).toBeNull();
    expect(daysAtTarget(days, 20)).toBe(1);
  });

  it('streak: from today once reached, else from yesterday; stops at a missed day or the start', () => {
    const v: Record<string, number> = { '2026-11-28': 5, '2026-11-27': 64, '2026-11-26': 70, '2026-11-25': 10 };
    const of = (d: string) => v[d] ?? null;
    expect(streak(of, 64, '2026-11-28', '2026-01-01')).toBe(2);
    v['2026-11-28'] = 64;
    expect(streak(of, 64, '2026-11-28', '2026-01-01')).toBe(3);
    expect(streak(of, 64, '2026-11-28', '2026-11-27')).toBe(2);
    expect(streak(() => null, 64, '2026-11-28', '2026-01-01')).toBe(0);
    // A planned break's days neither count nor break it (pauses.md §3c)
    const met = new Set(['2026-11-20', '2026-11-21', '2026-11-27']);
    const ofMet = (d: string) => (met.has(d) ? 70 : 10);
    const onBreak = (d: string) => d >= '2026-11-22' && d <= '2026-11-26';
    expect(streak(ofMet, 64, '2026-11-28', '2026-01-01')).toBe(1);
    expect(streak(ofMet, 64, '2026-11-28', '2026-01-01', onBreak)).toBe(3);
    // Only break days: no streak from them alone
    expect(streak(() => 10, 64, '2026-11-26', '2026-01-01', onBreak)).toBe(0);
  });
});
