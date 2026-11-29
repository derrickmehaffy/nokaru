/** Setup and auth footers sit above the navigation bar: their bottom padding includes the inset. */
import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthScreen } from '@/auth/ui/kit';
import { SetupScreen } from '@/setup/ui';
import { ThemeProvider } from '@/theme/ThemeProvider';

const NAV_BAR = 48;
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: NAV_BAR } };
const wrap = (node: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{node}</ThemeProvider>
  </SafeAreaProvider>
);
const padBottom = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).paddingBottom as number;

describe('sticky footers', () => {
  it('setup: Continue is in a footer outside the scroll, padded by the bottom inset', async () => {
    await render(wrap(<SetupScreen actions={<Text>Continue</Text>}><Text>body</Text></SetupScreen>));
    expect(padBottom('setup-footer')).toBe(NAV_BAR + 12);
    expect(screen.getByTestId('setup-footer')).toContainElement(screen.getByText('Continue'));
  });

  it('auth: the footer link ("Verified it? Sign in") is padded by the bottom inset', async () => {
    await render(wrap(<AuthScreen footer={<Text>Verified it? Sign in</Text>}><Text>body</Text></AuthScreen>));
    expect(padBottom('auth-footer')).toBe(NAV_BAR + 12);
  });
});
