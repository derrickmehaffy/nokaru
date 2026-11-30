/**
 * Android Back closes the top sheet only (QA 1 on #183): one Back closes one sheet, the newest
 * first, in every AdaptiveSheet mode and for the settings Sheet; with no sheet open Back is not
 * taken (navigation gets it, as before).
 */
import React, { useState } from 'react';
import { BackHandler, Pressable, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Sheet as SettingsSheet } from '@/features/settings/ui';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { AdaptiveSheet, SheetRoot } from '@/ui/AdaptiveSheet';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

// Android's BackHandler: the newest handler is asked first, and the first to return true wins.
type Handler = () => boolean | null | undefined;
let handlers: Handler[] = [];
beforeEach(() => {
  handlers = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
    handlers.push(h as Handler);
    return { remove: () => void (handlers = handlers.filter((x) => x !== h)) };
  });
});
afterEach(() => jest.restoreAllMocks());
/** One press of Back; true when something took it (false: navigation would get it). */
async function pressBack(): Promise<boolean> {
  let taken = false;
  await act(async () => {
    taken = [...handlers].reverse().some((h) => h() === true);
  });
  return taken;
}

const wrap = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>{ui}</SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

describe('Back closes only the top sheet', () => {
  it.each([
    ['bottom', 360, 'side'],
    ['side', 752, 'side'],
    ['anchored', 752, 'anchored'],
    ['pane', 752, 'pane'],
  ] as const)('an AdaptiveSheet (%s): one Back closes it and keeps the screen; then Back is not taken', async (_mode, width, inner) => {
    mockDims.value = { ...mockDims.value, width };
    function Screen() {
      const [open, setOpen] = useState(true);
      return (
        <View style={{ flex: 1 }}>
          <Text>The screen</Text>
          <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner={inner} title="Options" testID="s">
            <Text>Inside</Text>
          </AdaptiveSheet>
        </View>
      );
    }
    await wrap(<Screen />);
    expect(screen.getByText('Inside', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(await pressBack()).toBe(true);
    expect(screen.queryByText('Inside', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('The screen')).toBeOnTheScreen();
    // No sheet open: Back goes to navigation as before.
    expect(await pressBack()).toBe(false);
  });

  it('stacked sheets: one Back closes one, the top first (AdaptiveSheet, then the settings Sheet over it)', async () => {
    mockDims.value = { ...mockDims.value, width: 360 };
    function Stack() {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      const [c, setC] = useState(false);
      return (
        <View style={{ flex: 1 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open A" onPress={() => setA(true)} />
          <AdaptiveSheet open={a} onClose={() => setA(false)} cover="bottom" inner="side" title="A" testID="a">
            <Pressable accessibilityRole="button" accessibilityLabel="Open B" onPress={() => setB(true)} />
          </AdaptiveSheet>
          <AdaptiveSheet open={b} onClose={() => setB(false)} cover="bottom" inner="side" title="B" testID="b">
            <Pressable accessibilityRole="button" accessibilityLabel="Open C" onPress={() => setC(true)} />
          </AdaptiveSheet>
          {c ? (
            <SettingsSheet onDismiss={() => setC(false)}>
              <Text>C</Text>
            </SettingsSheet>
          ) : null}
        </View>
      );
    }
    await wrap(<Stack />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open A' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open B' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open C' }));
    const shown = () => ['a-panel', 'b-panel'].filter((id) => screen.queryByTestId(id, { includeHiddenElements: true }));
    expect(shown()).toEqual(['a-panel', 'b-panel']);
    expect(screen.getByTestId('settings-sheet', { includeHiddenElements: true })).toBeOnTheScreen();

    expect(await pressBack()).toBe(true);
    expect(screen.queryByTestId('settings-sheet', { includeHiddenElements: true })).toBeNull();
    expect(shown()).toEqual(['a-panel', 'b-panel']);
    expect(await pressBack()).toBe(true);
    expect(shown()).toEqual(['a-panel']);
    expect(await pressBack()).toBe(true);
    expect(shown()).toEqual([]);
    expect(await pressBack()).toBe(false);
  });

  it('the settings Sheet takes Back while it is open and calls its onDismiss (which may refuse while busy)', async () => {
    const onDismiss = jest.fn();
    await wrap(
      <SettingsSheet onDismiss={onDismiss}>
        <Text>Busy</Text>
      </SettingsSheet>,
    );
    // Taken even when the sheet stays (busy): Back never leaves the screen under a sheet.
    expect(await pressBack()).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Busy')).toBeOnTheScreen();
  });
});
