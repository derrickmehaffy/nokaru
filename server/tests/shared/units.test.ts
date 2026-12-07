import { formatWeight, kgToLb, lbToKg } from '../../src/shared/units';

describe('units', () => {
  it('lbToKg(150.4) is 68.22 to 3 dp', () => {
    expect(lbToKg(150.4)).toBe(68.22);
    expect(lbToKg(150.4).toFixed(3)).toBe('68.220');
  });

  it('kgToLb(lbToKg(150.4)) rounds back to 150.4', () => {
    expect(Math.round(kgToLb(lbToKg(150.4)) * 10) / 10).toBe(150.4);
  });

  it('round-trips every tenth of a pound from 90 to 400 lb', () => {
    for (let tenths = 900; tenths <= 4000; tenths += 1) {
      const lb = tenths / 10;
      expect(Math.round(kgToLb(lbToKg(lb)) * 10) / 10).toBe(lb);
    }
  });

  it('lbToKg keeps at least 3 dp', () => {
    expect(lbToKg(1)).toBe(0.454);
    expect(lbToKg(130)).toBe(58.967);
  });

  it('formats imperial and metric to one decimal', () => {
    expect(formatWeight(68.22, 'imperial')).toBe('150.4 lb');
    expect(formatWeight(68.22, 'metric')).toBe('68.2 kg');
    expect(formatWeight(70, 'metric')).toBe('70.0 kg');
    expect(formatWeight(120.5, 'metric')).toBe('120.5 kg'); // three digits before the point
  });
});
