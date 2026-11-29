import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { useSettings } from '@/state/settings';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';

// The provider reads the scheme through RN's useColorScheme hook; drive that.
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: jest.fn(),
}));
const mockScheme: jest.Mock = jest.requireMock(
  'react-native/Libraries/Utilities/useColorScheme',
).default;

function Probe() {
  const { t, scheme } = useTheme();
  return <Text testID="probe">{`${scheme}:${t.accent}`}</Text>;
}

async function renderProbe() {
  await render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  );
  return screen.getByTestId('probe');
}

describe('theme', () => {
  afterEach(() => {
    mockScheme.mockReset();
    useSettings.setState({ themePreference: 'dark' });
  });

  it('dark accent is #4CE0BE and light accent is #0A7563', () => {
    expect(tokens.dark.accent).toBe('#4CE0BE');
    expect(tokens.light.accent).toBe('#0A7563');
  });

  it('system preference follows Appearance colour scheme (dark)', async () => {
    useSettings.setState({ themePreference: 'system' });
    mockScheme.mockReturnValue('dark');
    expect((await renderProbe()).props.children).toBe('dark:#4CE0BE');
  });

  it('system preference follows Appearance colour scheme (light)', async () => {
    useSettings.setState({ themePreference: 'system' });
    mockScheme.mockReturnValue('light');
    expect((await renderProbe()).props.children).toBe('light:#0A7563');
  });

  it('default preference is dark', async () => {
    expect(useSettings.getState().themePreference).toBe('dark');
    expect((await renderProbe()).props.children).toBe('dark:#4CE0BE');
  });
});
