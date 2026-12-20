/**
 * The check-in hero in maintenance mode (maintenance.md §5, #958): the steady range instead of the
 * loss rate and "since you started", and the in-range line for the `steady` reason. Synthetic figures.
 */
import { render, screen } from '@testing-library/react-native';
import type { LossRateResult } from '@nokaru/shared';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { HeroCard } from '../cards/HeroStats';

const stats = { trendChangeKg: 0.2, sinceStartKg: -4.1 } as never;
const rate: LossRateResult = { status: 'ok', lossPctPerWeek: 0.1, lossKgPerWeek: 0.06 } as LossRateResult;

const hero = (steady: { lowKg: number; highKg: number; inBand: boolean } | null) =>
  render(
    <ThemeProvider>
      <HeroCard stats={stats} rate={rate} units="metric" onTrack={false} steady={steady} />
    </ThemeProvider>,
  );

describe('the check-in hero in maintain', () => {
  it('shows the steady range and the in-range line, with no loss rate or "since you started"', async () => {
    await hero({ lowKg: 59.3, highKg: 62.3, inBand: true });
    expect(screen.getByTestId('checkin-steady-band')).toHaveTextContent('Steady range 59.3 kg–62.3 kg');
    expect(screen.getByTestId('checkin-steady')).toHaveTextContent('Your trend is in your steady range. No change needed.');
    expect(screen.queryByTestId('checkin-rate-line')).toBeNull();
    expect(screen.queryByText(/since you started/i)).toBeNull();
  });

  it('outside the range: the range, no in-range line', async () => {
    await hero({ lowKg: 59.3, highKg: 62.3, inBand: false });
    expect(screen.getByTestId('checkin-steady-band')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkin-steady')).toBeNull();
  });

  it('lose mode is unchanged: the rate line, no range', async () => {
    await hero(null);
    expect(screen.getByTestId('checkin-rate-line')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkin-steady-band')).toBeNull();
  });
});
