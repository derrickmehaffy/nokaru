/**
 * History at large font and with TalkBack (accessibility sweep, PR 4): the week tiles stack at large
 * text, the first tile says what they cover, the past day's hero and eaten/target lines wrap, and
 * the weigh-in scrim is a button.
 */
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { WeekSummary } from '../WeekSummary';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const STATS = { avgKcal: 1895, protein: { reached: 3, of: 5 }, avgProteinG: 118, avgSteps: 10234, logged: 6 } as never;
const renderSummary = () =>
  render(
    <ThemeProvider>
      <WeekSummary stats={STATS} kcalTarget={1860} proteinTarget={145} stepsTarget={10000} />
    </ThemeProvider>,
  );

afterEach(() => {
  mockDims.value = { ...mockDims.value, fontScale: 1 };
});

describe('WeekSummary', () => {
  it('three across at 100%; the first tile says what the tiles cover', async () => {
    await renderSummary();
    expect(StyleSheet.flatten(screen.getByTestId('week-summary').props.style)).toMatchObject({ flexDirection: 'row' });
    expect(screen.getByLabelText('Last 7 days. Avg kcal: 1,895, target 1,860')).toBeOnTheScreen();
    expect(screen.getByLabelText('Avg steps: 10,234, target 10,000')).toBeOnTheScreen();
    // No ineffective label on a container that isn't itself accessible
    expect(screen.getByTestId('week-summary').props.accessibilityLabel).toBeUndefined();
  });

  it('stacked, full width, at 200%', async () => {
    mockDims.value = { ...mockDims.value, fontScale: 2 };
    await renderSummary();
    expect(StyleSheet.flatten(screen.getByTestId('week-summary').props.style)).toMatchObject({ flexDirection: 'column' });
  });
});

describe('past day', () => {
  it('the hero and the eaten/target line wrap, and the weigh-in scrim is a button (source)', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const src = fs.readFileSync(require.resolve('../HistoryDayScreen'), 'utf8');
    expect(src).toMatch(/hero: \{ flexDirection: 'row', flexWrap: 'wrap'/);
    expect(src).toMatch(/between: \{ flexDirection: 'row', flexWrap: 'wrap'/);
    // The weigh-in sheet is shared with Today now (progress/WeighInSheet)
    const sheet = fs.readFileSync(require.resolve('@/features/progress/WeighInSheet'), 'utf8');
    expect(sheet).toMatch(/accessibilityRole="button"\s+accessibilityLabel="Close"/);
  });
});
