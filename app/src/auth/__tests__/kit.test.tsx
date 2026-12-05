import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthScreen, Button, FOOTER_CLEARANCE } from '@/auth/ui/kit';
import { ThemeProvider } from '@/theme/ThemeProvider';

// Regression tests for layout bugs seen on the emulator (C1 device check).
const metrics = {
  frame: { x: 0, y: 0, width: 752, height: 835 },
  insets: { top: 24, right: 0, bottom: 48, left: 0 },
};

async function wrap(ui: React.ReactNode) {
  return await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('auth kit layout', () => {
  it('button labels are centred vertically; the row never wraps, so an icon stays beside its title', async () => {
    await wrap(<Button title="Create account" />);
    const style = StyleSheet.flatten(screen.getByRole('button', { name: 'Create account' }).props.style);
    expect(style).toMatchObject({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' });
    expect(style.flexWrap).toBeUndefined();
  });

  it('the inner two-pane layout keeps the side panel above the bottom inset (taskbar)', async () => {
    await wrap(
      <AuthScreen aside={<Text>Aside</Text>}>
        <Text>Form</Text>
      </AuthScreen>,
    );
    const style = StyleSheet.flatten(screen.getByTestId('auth-two-pane').props.style);
    expect(style).toMatchObject({ paddingTop: 24, paddingBottom: 48 });
  });

  it('with a pinned footer, the scroll content keeps clear of it (Check your email, inner)', async () => {
    await wrap(
      <AuthScreen footer={<Text>Footer</Text>}>
        <Text>Resend link</Text>
      </AuthScreen>,
    );
    const style = StyleSheet.flatten(screen.getByTestId('auth-scroll').props.contentContainerStyle);
    expect(FOOTER_CLEARANCE).toBeGreaterThanOrEqual(32);
    expect(style.paddingBottom).toBe(FOOTER_CLEARANCE);
  });
});
