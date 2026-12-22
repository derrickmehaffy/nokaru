/** Maintenance mode's Progress line (maintenance.md §5, #958). Synthetic figures. */
import { steadyLine } from '../ProgressScreen';

const metric = { units: 'metric' as const, showBoth: false };

describe('steadyLine', () => {
  it('the range, and where the trend is: in range, a little above, a little below', () => {
    expect(steadyLine(61.2, 61.9, metric)).toBe('Steady range 59.7 kg–62.7 kg · trend in range');
    expect(steadyLine(61.2, 62.8, metric)).toBe('Steady range 59.7 kg–62.7 kg · trend a little above');
    expect(steadyLine(61.2, 59.6, metric)).toBe('Steady range 59.7 kg–62.7 kg · trend a little below');
  });

  it('no trend yet: the range alone', () => {
    expect(steadyLine(61.2, null, metric)).toBe('Steady range 59.7 kg–62.7 kg');
  });
});
