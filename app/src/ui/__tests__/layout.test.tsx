/**
 * Layout primitives (task D1): the 600 dp breakpoint, the split pane and the adaptive
 * sheet (spec §15; phase 2 brief §5).
 */
import React, { useState } from 'react';
import { AccessibilityInfo, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { AdaptiveSheet, SheetBackground, SheetHost } from '@/ui/AdaptiveSheet';
import { useIsWide, WIDE_MIN_DP } from '@/ui/layout';
import { SplitPane } from '@/ui/SplitPane';

// A reactive stand-in for useWindowDimensions so the width can change mid-test.
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => setDims({ width: 360, height: 840, fontScale: 1 }));

function WideProbe() {
  return <Text testID="wide">{String(useIsWide())}</Text>;
}

describe('useIsWide', () => {
  it('useIsWide is false at 599 and true at 600', async () => {
    expect(WIDE_MIN_DP).toBe(600);
    setDims({ width: 599 });
    await wrap(<WideProbe />);
    expect(screen.getByTestId('wide')).toHaveTextContent('false');
    await act(async () => setDims({ width: 600 }));
    expect(screen.getByTestId('wide')).toHaveTextContent('true');
  });
});

describe('SplitPane', () => {
  const ui = (
    <SplitPane list={<Text>The list</Text>} detail={<Text>The detail</Text>} />
  );

  it('SplitPane renders the list only at 360 and list plus detail at 752', async () => {
    await wrap(ui);
    expect(screen.getByText('The list')).toBeOnTheScreen();
    expect(screen.queryByText('The detail')).toBeNull();
    await act(async () => setDims({ width: 752 }));
    expect(screen.getByText('The list')).toBeOnTheScreen();
    expect(screen.getByText('The detail')).toBeOnTheScreen();
  });

  it('the list pane is 280 dp by default and takes listWidth', async () => {
    setDims({ width: 752 });
    await wrap(ui);
    expect(StyleSheet.flatten(screen.getByTestId('split-list').props.style).width).toBe(280);
    await screen.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <SplitPane list={<Text>The list</Text>} detail={null} listWidth={320} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('split-list').props.style).width).toBe(320);
    // A null detail still keeps the right pane, empty.
    expect(screen.getByTestId('split-detail')).toBeOnTheScreen();
  });
});

function Counter() {
  const [n, setN] = useState(0);
  return (
    <Pressable accessibilityRole="button" onPress={() => setN((x) => x + 1)}>
      <Text>{`Count ${n}`}</Text>
    </Pressable>
  );
}

describe('AdaptiveSheet', () => {
  const sheet = (over: Partial<React.ComponentProps<typeof AdaptiveSheet>> = {}) => (
    <View style={{ flex: 1 }}>
      <AdaptiveSheet open onClose={() => undefined} cover="bottom" inner="side" title="Options" testID="s" {...over}>
        <Counter />
      </AdaptiveSheet>
    </View>
  );
  const panel = () => StyleSheet.flatten(screen.getByTestId('s-panel').props.style);

  it('Android Back closes an open sheet (and only while it is open), and unregisters on close and unmount', async () => {
    type BackHandlerFn = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers = new Set<BackHandlerFn>();
    const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handlers.add(h);
      return { remove: () => handlers.delete(h) };
    });
    const pressBack = () => [...handlers].reverse().some((h) => h({} as never) === true);
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <View style={{ flex: 1 }}>
          <Text>{open ? 'open' : 'closed'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Reopen" onPress={() => setOpen(true)} />
          <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="pane" title="Edit" testID="s">
            <Counter />
          </AdaptiveSheet>
        </View>
      );
    }
    await wrap(<Host />);
    expect(handlers.size).toBe(1);
    let handled = false;
    await act(async () => {
      handled = pressBack();
    });
    expect(handled).toBe(true);
    expect(screen.getByText('closed')).toBeOnTheScreen();
    expect(screen.queryByTestId('s-panel')).toBeNull();
    // Closed: Back is no longer taken (the screen handles it as usual).
    expect(handlers.size).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Reopen' }));
    expect(handlers.size).toBe(1);
    await act(async () => screen.unmount());
    expect(handlers.size).toBe(0);
    add.mockRestore();
  });

  it('AdaptiveSheet is a bottom sheet at 360 and a side sheet at 752', async () => {
    await wrap(sheet());
    expect(panel()).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
    expect(panel().top).toBeUndefined();
    await act(async () => setDims({ width: 752 }));
    expect(panel()).toMatchObject({ position: 'absolute', top: 0, right: 0, bottom: 0 });
    expect(panel().left).toBeUndefined();
    expect(typeof panel().width).toBe('number');
    expect(screen.getByRole('header', { name: 'Options' })).toBeOnTheScreen();
  });

  it('AdaptiveSheet keeps its children\'s state across a 360 → 752 width change', async () => {
    await wrap(sheet());
    await fireEvent.press(screen.getByRole('button', { name: 'Count 0' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Count 1' }));
    await act(async () => setDims({ width: 752 }));
    expect(screen.getByText('Count 2')).toBeOnTheScreen();
    await act(async () => setDims({ width: 360 }));
    expect(screen.getByText('Count 2')).toBeOnTheScreen();
  });

  it('a full cover sheet fills the screen; an anchored inner one sits at the anchor', async () => {
    await wrap(sheet({ cover: 'full', inner: 'anchored', anchor: { x: 500, y: 120 } }));
    expect(panel()).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 });
    await act(async () => setDims({ width: 752 }));
    const p = panel();
    expect(p.top).toBe(120);
    // Kept on screen: the 280 dp menu ends 16 dp before the right edge at most.
    expect(p.left).toBeLessThanOrEqual(752 - 280 - 16);
    expect(p.width).toBe(280);
  });

  it('a pane sheet fills its parent and offers Back', async () => {
    const onClose = jest.fn();
    setDims({ width: 752 });
    await wrap(sheet({ inner: 'pane', onClose }));
    expect(panel()).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 });
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the scrim closes it; closed renders nothing', async () => {
    const onClose = jest.fn();
    await wrap(sheet({ onClose }));
    await fireEvent.press(screen.getByTestId('s-scrim', { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await screen.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>{sheet({ open: false })}</ThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.queryByTestId('s-panel')).toBeNull();
  });
});

describe('AdaptiveSheet is modal for screen readers', () => {
  // A screen with a button behind its sheet: SheetHost scopes the sheets, SheetBackground hides.
  function Screen({ initial = false }: { initial?: boolean }) {
    const [open, setOpen] = useState(initial);
    return (
      <SheetHost>
        <View style={{ flex: 1 }}>
          <SheetBackground testID="bg" style={{ flex: 1 }}>
            <Pressable testID="opener" accessibilityRole="button" accessibilityLabel="Options" onPress={() => setOpen(true)} />
          </SheetBackground>
          <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="side" title="Choose" testID="s">
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
          </AdaptiveSheet>
        </View>
      </SheetHost>
    );
  }
  const bg = () => screen.getByTestId('bg', { includeHiddenElements: true });

  it.each([
    ['bottom sheet at 360', 360],
    ['side sheet at 752', 752],
  ])('the %s hides what is behind it while open, and only then', async (_name, width) => {
    setDims({ width });
    await wrap(<Screen />);
    expect(bg().props.importantForAccessibility).toBe('auto');
    expect(bg().props.accessibilityElementsHidden).toBe(false);
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Options' }));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(bg().props.accessibilityElementsHidden).toBe(true);
    // A screen reader reaches the sheet, not the screen behind it.
    expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Choose' })).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(bg().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
  });

  it('the background stays hidden across a fold while the sheet is open, and after an unmount it shows again', async () => {
    await wrap(<Screen initial />);
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    await act(async () => setDims({ width: 752 }));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    await act(async () => setDims({ width: 360 }));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('two sheets: the background shows again only when both have closed', async () => {
    function Two() {
      const [a, setA] = useState(true);
      const [b, setB] = useState(true);
      return (
        <SheetHost>
          <SheetBackground testID="bg" style={{ flex: 1 }}>
            <Text>Behind</Text>
          </SheetBackground>
          <AdaptiveSheet open={a} onClose={() => setA(false)} cover="bottom" inner="side" title="A" testID="a">
            <Pressable accessibilityRole="button" accessibilityLabel="Close A" onPress={() => setA(false)} />
          </AdaptiveSheet>
          {b ? (
            <AdaptiveSheet open onClose={() => setB(false)} cover="bottom" inner="side" title="B" testID="b">
              <Pressable accessibilityRole="button" accessibilityLabel="Close B" onPress={() => setB(false)} />
            </AdaptiveSheet>
          ) : null}
        </SheetHost>
      );
    }
    await wrap(<Two />);
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    // B unmounts (rather than closing): it still lets go of the background.
    await fireEvent.press(screen.getByRole('button', { name: 'Close B' }));
    expect(bg().props.importantForAccessibility).toBe('no-hide-descendants');
    await fireEvent.press(screen.getByRole('button', { name: 'Close A' }));
    expect(bg().props.importantForAccessibility).toBe('auto');
  });

  it('without a SheetHost a sheet still opens and closes (nothing is hidden)', async () => {
    await wrap(
      <View style={{ flex: 1 }}>
        <SheetBackground testID="bg">
          <Text>Behind</Text>
        </SheetBackground>
        <AdaptiveSheet open onClose={() => undefined} cover="bottom" inner="side" title="Lone" testID="s">
          <Text>Inside</Text>
        </AdaptiveSheet>
      </View>,
    );
    expect(bg().props.importantForAccessibility).toBe('auto');
    expect(screen.getByText('Inside')).toBeOnTheScreen();
  });

  it('focus moves to the title on open and back to the opener on close', async () => {
    const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 150)));
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    function WithReturn() {
      const [open, setOpen] = useState(false);
      const opener = React.useRef<React.ComponentRef<typeof View>>(null);
      return (
        <SheetHost>
          <SheetBackground style={{ flex: 1 }}>
            <Pressable ref={opener} testID="opener" accessibilityRole="button" accessibilityLabel="Options" onPress={() => setOpen(true)} />
          </SheetBackground>
          <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="side" title="Choose" testID="s" returnFocusRef={opener}>
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
          </AdaptiveSheet>
        </SheetHost>
      );
    }
    try {
      await wrap(<WithReturn />);
      const opener = screen.getByTestId('opener');
      await fireEvent.press(opener);
      await wait();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus.mock.calls[0][1]).toBe('focus');
      // The ref's target, named by its testID (a failing toBe would print the whole instance).
      const target = (n: number) => (focus.mock.calls[n][0] as unknown as { props?: { testID?: string } }).props?.testID;
      expect(target(0)).toBe('s-title');

      await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
      await wait();
      expect(focus).toHaveBeenCalledTimes(2);
      expect(focus.mock.calls[1][1]).toBe('focus');
      expect(target(1)).toBe('opener');
    } finally {
      focus.mockRestore();
    }
  });
});
