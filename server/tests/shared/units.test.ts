import { formatWeight, kgToLb, lbToKg } from '../../src/shared/units';

describe('units', () => {
  it('lbToKg(200.4) is 90.9 to 3 dp', () => {
    expect(lbToKg(200.4)).toBe(90.9);
    expect(lbToKg(200.4).toFixed(3)).toBe('90.900');
  });

  it('kgToLb(lbToKg(200.4)) rounds back to 200.4', () => {
    expect(Math.round(kgToLb(lbToKg(200.4)) * 10) / 10).toBe(200.4);
  });

  it('round-trips every tenth of a pound from 90 to 400 lb', () => {
    for (let tenths = 900; tenths <= 4000; tenths += 1) {
      const lb = tenths / 10;
      expect(Math.round(kgToLb(lbToKg(lb)) * 10) / 10).toBe(lb);
    }
  });

  it('lbToKg keeps at least 3 dp', () => {
    expect(lbToKg(1)).toBe(0.454);
    expect(lbToKg(180)).toBe(81.647);
  });

  it('formats imperial and metric to one decimal', () => {
    expect(formatWeight(90.9, 'imperial')).toBe('200.4 lb');
    expect(formatWeight(90.9, 'metric')).toBe('90.9 kg');
    expect(formatWeight(100, 'metric')).toBe('100.0 kg');
  });
});
