import { render } from '@testing-library/react-native';

import { useSettings } from '@/state/settings';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SystemBars } from '@/ui/SystemBars';

const mockNavBar = jest.fn((_props: { style: string }) => null);
jest.mock('expo-navigation-bar', () => ({
  NavigationBar: (props: { style: string }) => mockNavBar(props),
}));

describe('SystemBars', () => {
  afterEach(() => {
    mockNavBar.mockClear();
    useSettings.setState({ themePreference: 'dark' });
  });

  it('uses light nav buttons on dark and dark buttons on light', async () => {
    useSettings.setState({ themePreference: 'dark' });
    await render(
      <ThemeProvider>
        <SystemBars />
      </ThemeProvider>,
    );
    expect(mockNavBar).toHaveBeenLastCalledWith({ style: 'light' });
    mockNavBar.mockClear();
    useSettings.setState({ themePreference: 'light' });
    await render(
      <ThemeProvider>
        <SystemBars />
      </ThemeProvider>,
    );
    expect(mockNavBar).toHaveBeenLastCalledWith({ style: 'dark' });
  });
});
