/**
 * Shared controls at large font and with TalkBack (accessibility sweep, PR 1): a visible input
 * edge that reaches 3:1 (WCAG 1.4.11), a Button whose icon stays beside its title at 200%, and a
 * settings Sheet that hides the screen behind it from TalkBack (accessibilityViewIsModal is
 * iOS-only).
 */
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { Button, Field } from '@/auth/ui/kit';
import { SettingsScreen, Sheet } from '@/features/settings/ui';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (ui: React.ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{ui}</ThemeProvider>
  </SafeAreaProvider>
);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('inputBorder', () => {
  it.each(['dark', 'light'] as const)('%s: at least 3:1 against every background an input sits on', (theme) => {
    const p = tokens[theme];
    for (const bg of [p.bg, p.surface, p.surface2, p.surfaceHi]) expect(contrast(p.inputBorder, bg)).toBeGreaterThanOrEqual(3);
    // The old edge (border) did not, which is why the token exists
    expect(contrast(p.border, p.surface2)).toBeLessThan(3);
  });
});

describe('Field', () => {
  const borderOf = () => {
    // The box around the TextInput carries the edge: the nearest ancestor with a border colour
    let node: ReturnType<typeof screen.getByLabelText> | null = screen.getByLabelText('Email');
    while (node && StyleSheet.flatten(node.props.style)?.borderColor == null) node = node.parent;
    return StyleSheet.flatten(node?.props.style)?.borderColor as string | undefined;
  };

  it('has a visible edge at rest and a solid accent edge while typing', async () => {
    const { rerender } = await render(wrap(<Field label="Email" value="" onChangeText={() => undefined} />));
    expect(borderOf()).toBe(tokens.dark.inputBorder);
    await rerender(wrap(<Field label="Email" value="" active onChangeText={() => undefined} />));
    expect(borderOf()).toBe(tokens.dark.accent);
    await rerender(wrap(<Field label="Email" value="" error="Enter an email" onChangeText={() => undefined} />));
    expect(borderOf()).toBe(tokens.dark.text);
  });
});

describe('Button', () => {
  it('keeps its icon beside the title: the row never wraps, the title shrinks and wraps instead', async () => {
    await render(wrap(<Button title="Connect Health Connect" icon="favorite" onPress={() => undefined} />));
    const button = screen.getByRole('button', { name: 'Connect Health Connect' });
    expect(StyleSheet.flatten(button.props.style)).not.toHaveProperty('flexWrap', 'wrap');
    const title = screen.getByText('Connect Health Connect');
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ flexShrink: 1 });
  });
});

describe('settings Sheet', () => {
  function Screen() {
    const [open, setOpen] = useState(false);
    return (
      <SettingsScreen
        title="Settings"
        overlay={
          open ? (
            <Sheet onDismiss={() => setOpen(false)}>
              <Text>Sign out?</Text>
            </Sheet>
          ) : null
        }
      >
        <Button title="Sign out" onPress={() => setOpen(true)} />
      </SettingsScreen>
    );
  }

  it('hides the screen behind it from TalkBack while open, and gives it back on close', async () => {
    await render(wrap(<Screen />));
    const content = () => screen.getByTestId('settings-screen-content', { includeHiddenElements: true });
    expect(content()).toHaveProp('importantForAccessibility', 'auto');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByText('Sign out?')).toBeOnTheScreen();
    expect(content()).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(content()).toHaveProp('accessibilityElementsHidden', true);
    // What's behind is out of TalkBack's reach (RNTL treats hidden elements as not there)
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();

    // (The scrim sits beside the sheet; RNTL applies iOS's accessibilityViewIsModal and hides it)
    await fireEvent.press(screen.getByRole('button', { name: 'Close', includeHiddenElements: true }));
    expect(screen.queryByText('Sign out?')).toBeNull();
    expect(content()).toHaveProp('importantForAccessibility', 'auto');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
  });
});

describe('input edges on screens', () => {
  it('setup number inputs carry an underline in the 3:1 colour (their tiles have no edge)', async () => {
    const { NumberInput } = jest.requireActual<typeof import('@/setup/ui')>('@/setup/ui');
    await render(wrap(<NumberInput accessibilityLabel="Weight" />));
    expect(StyleSheet.flatten(screen.getByLabelText('Weight').props.style)).toMatchObject({
      borderBottomWidth: 1,
      borderBottomColor: tokens.dark.inputBorder,
    });
  });

  it.each([
    ['features/today/LogBox.tsx', 1],
    ['features/history/HistoryDayScreen.tsx', 1],
    // The weigh-in field, shared by History's day and Today's weight chip (UX deep dive #4)
    ['features/progress/WeighInSheet.tsx', 1],
    // The number cells, and the "Fix this" text field (meal-finetune §C).
    ['features/meal/MealDetailScreen.tsx', 2],
  ])('%s gives its inputs the inputBorder edge', (file, count) => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const src = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
    expect(src.match(/borderColor: t\.inputBorder/g)).toHaveLength(count);
  });
});
