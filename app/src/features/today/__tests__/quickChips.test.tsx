import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { CHIP_MAX_WIDTH, QuickChips } from '@/features/today/QuickChips';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockDims = { width: 360, height: 840, scale: 2, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims }));

const chips = [{ key: 'r', title: 'Cheeseburger lettuce wraps', icon: 'star', a11y: 'Favorite recipe', onPress: jest.fn() }];
const widthOf = () => StyleSheet.flatten(screen.getByRole('button', { name: 'Favorite recipe' }).props.style).maxWidth;

describe('quick chips', () => {
  it('cap their width at normal text sizes', async () => {
    mockDims.fontScale = 1;
    await render(
      <ThemeProvider>
        <QuickChips chips={chips} />
      </ThemeProvider>,
    );
    expect(widthOf()).toBe(CHIP_MAX_WIDTH);
  });

  it('use the full row at large text, so a long word does not break', async () => {
    mockDims.fontScale = 2;
    await render(
      <ThemeProvider>
        <QuickChips chips={chips} />
      </ThemeProvider>,
    );
    expect(widthOf()).toBe('100%');
  });
});
