/**
 * E5 (estimate-accuracy.md, Research #528; copy approved by the PM 2026-12-18): one line under the
 * check-in's days-logged stat, saying logging most meals roughly matters more than exact numbers.
 * Hidden with the other food suggestions while the eating-disorder setting is on.
 */
import { render, screen } from '@testing-library/react-native';

import { StatsCard } from '@/features/checkin/cards/HeroStats';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';

const STATS = {
  avgKcal: 1800,
  proteinDays: { reached: 3, of: 5 },
  avgSteps: null,
  activeMinutes: 30,
  strength: 1,
  bonus: 0,
  loggedDays: 5,
  trendChangeKg: null,
  sinceStartKg: null,
  daily: { kcal: [1800, 1900, null, 1700, 1800, null, 1800], proteinG: [100, 110, null, 90, 100, null, 100] },
};
const show = () =>
  render(
    <ThemeProvider>
      <StatsCard stats={STATS} showSteps={false} targets={{ calories: 1900, proteinDayG: 100 }} />
    </ThemeProvider>,
  );

afterEach(() => useProfile.setState({ profile: null }));

it('says logging most meals, even roughly, matters more than exact numbers', async () => {
  await show();
  expect(screen.getByTestId('checkin-logged-info')).toHaveTextContent('Logging most meals, even roughly, matters more than exact numbers.');
});

it('is hidden while the eating-disorder setting hides food suggestions, and back when it is off', async () => {
  useProfile.setState({ profile: { eatingDisorderSafe: true } as never });
  const first = await show();
  expect(screen.queryByTestId('checkin-logged-info')).toBeNull();
  await first.unmount();
  useProfile.setState({ profile: { eatingDisorderSafe: false } as never });
  await show();
  expect(screen.getByTestId('checkin-logged-info')).toBeOnTheScreen();
});
