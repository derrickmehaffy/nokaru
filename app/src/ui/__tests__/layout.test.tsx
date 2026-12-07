/**
 * Layout primitives (task D1): the 600 dp breakpoint, the split pane and the adaptive
 * sheet (spec §15; phase 2 brief §5).
 */
import React, { useState } from 'react';
import { AccessibilityInfo, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { AdaptiveSheet, SheetRoot } from '@/ui/AdaptiveSheet';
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

/**
 * Spies on the screen reader focus calls. `expectFocus` checks the exact list of targets (by
 * testID), in order, all as 'focus' events; on a mismatch it names every call and the line of
 * AdaptiveSheet that sent it, so a flake says which call was extra (app-tests-node26, #421).
 */
function spyFocus() {
  const calls: { target: string | undefined; event: string; from: string }[] = [];
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation((target, event) => {
    // Every AdaptiveSheet frame: focusOn's own line, then the timer that called it (title or return)
    const frames = (new Error().stack ?? '').split('\n').filter((l) => l.includes('AdaptiveSheet.tsx'));
    const from = frames.map((l) => l.trim().replace(/^at /, '').replace(/\(.*\/(AdaptiveSheet\.tsx:\d+):\d+\)$/, '$1')).join(' < ') || 'unknown';
    calls.push({ target: (target as unknown as { props?: { testID?: string } } | null)?.props?.testID, event, from });
  });
  const expectFocus = (want: string[]) => {
    const got = calls.map((c) => (c.event === 'focus' ? c.target : `${c.event}:${c.target}`));
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      throw new Error(`focus calls ${JSON.stringify(got)}, expected ${JSON.stringify(want)}:\n${calls.map((c) => `  ${c.event} ${c.target} from ${c.from}`).join('\n')}`);
    }
  };
  return { focus, expectFocus };
}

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

describe('AdaptiveSheet is modal for screen readers by default (SheetRoot)', () => {
  const hidden = { includeHiddenElements: true };
  // The app's content behind every sheet (the root host's own wrapper).
  const app = () => screen.getByTestId('sheet-root-content', hidden);
  const rooted = (ui: React.ReactElement) => wrap(<SheetRoot>{ui}</SheetRoot>);

  // A screen with a button behind its sheet, and no sheet wiring of its own.
  function Screen({ initial = false, inner = 'side' as 'side' | 'anchored' | 'pane', modal }: { initial?: boolean; inner?: 'side' | 'anchored' | 'pane'; modal?: boolean }) {
    const [open, setOpen] = useState(initial);
    return (
      <View style={{ flex: 1 }}>
        <Pressable testID="opener" accessibilityRole="button" accessibilityLabel="Options" onPress={() => setOpen(true)} />
        <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner={inner} title="Choose" testID="s" modal={modal}>
          <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
          <Counter />
        </AdaptiveSheet>
      </View>
    );
  }

  it.each([
    ['bottom sheet at 360', 360, 'side'],
    ['side sheet at 752', 752, 'side'],
    ['anchored menu at 752', 752, 'anchored'],
  ] as const)('the %s hides everything behind it while open, and only then', async (_name, width, inner) => {
    setDims({ width });
    await rooted(<Screen inner={inner} />);
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(app().props.accessibilityElementsHidden).toBe(false);
    expect(screen.queryByTestId('sheet-root-layer', hidden)).toBeNull();
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Options' }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(app().props.accessibilityElementsHidden).toBe(true);
    // A screen reader reaches the sheet, not the screen behind it.
    expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Choose' })).toBeOnTheScreen();
    // The sheet is drawn by the host, above the app; an invisible stand-in keeps its place.
    expect(screen.getByTestId('sheet-root-layer')).toContainElement(screen.getByTestId('s-panel'));
    expect(app()).not.toContainElement(screen.getByTestId('s-panel', hidden));
    const standIn = screen.getByTestId('s-standin', hidden);
    expect(app()).toContainElement(standIn);
    expect(standIn.props.pointerEvents).toBe('none');
    expect(standIn.props.importantForAccessibility).toBe('no-hide-descendants');

    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
    expect(screen.queryByTestId('sheet-root-layer', hidden)).toBeNull();
    expect(screen.queryByTestId('s-standin', hidden)).toBeNull();
  });

  it("across a fold the app stays hidden and the sheet's children keep their state", async () => {
    await rooted(<Screen initial />);
    await fireEvent.press(screen.getByRole('button', { name: 'Count 0' }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    await act(async () => setDims({ width: 752 }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByText('Count 1')).toBeOnTheScreen();
    await act(async () => setDims({ width: 360 }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByText('Count 1')).toBeOnTheScreen();
  });

  it('a pane sheet at 752 is not modal (the list beside it stays reachable); on the cover it is', async () => {
    setDims({ width: 752 });
    await rooted(<Screen initial inner="pane" />);
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Count 0' }));
    // Folded: the same sheet is a bottom sheet over the list, and modal; its state is kept.
    await act(async () => setDims({ width: 360 }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByText('Count 1')).toBeOnTheScreen();
    await act(async () => setDims({ width: 752 }));
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByText('Count 1')).toBeOnTheScreen();
  });

  it('stacked sheets: only the top one is reachable, then the one under it, then the app', async () => {
    function Two() {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      return (
        <View style={{ flex: 1 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open A" onPress={() => setA(true)} />
          <AdaptiveSheet open={a} onClose={() => setA(false)} cover="bottom" inner="pane" title="A" testID="a">
            <Pressable accessibilityRole="button" accessibilityLabel="Open B" onPress={() => setB(true)} />
            <Pressable accessibilityRole="button" accessibilityLabel="Close A" onPress={() => setA(false)} />
          </AdaptiveSheet>
          {b ? (
            <AdaptiveSheet open onClose={() => setB(false)} cover="bottom" inner="side" title="B" testID="b">
              <Pressable accessibilityRole="button" accessibilityLabel="Close B" onPress={() => setB(false)} />
            </AdaptiveSheet>
          ) : null}
        </View>
      );
    }
    await rooted(<Two />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open A' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open B' }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByRole('button', { name: 'Close B' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Close A' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'A' })).toBeNull();
    // B unmounts (rather than closing): A is reachable again, the app still isn't.
    await fireEvent.press(screen.getByRole('button', { name: 'Close B' }));
    expect(screen.getByRole('button', { name: 'Close A' })).toBeOnTheScreen();
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    await fireEvent.press(screen.getByRole('button', { name: 'Close A' }));
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Open A' })).toBeOnTheScreen();
  });

  it('a sheet opened from inside another sheet is on top of it', async () => {
    function Nested() {
      const [inner, setInner] = useState(false);
      return (
        <AdaptiveSheet open onClose={() => undefined} cover="bottom" inner="side" title="Outer" testID="outer">
          <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={() => setInner(true)} />
          <AdaptiveSheet open={inner} onClose={() => setInner(false)} cover="bottom" inner="side" title="Inner" testID="inner">
            <Pressable accessibilityRole="button" accessibilityLabel="Back out" onPress={() => setInner(false)} />
          </AdaptiveSheet>
        </AdaptiveSheet>
      );
    }
    await rooted(<Nested />);
    await fireEvent.press(screen.getByRole('button', { name: 'More' }));
    expect(screen.getAllByTestId('sheet-root-layer', hidden)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Back out' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back out' }));
    expect(screen.getByRole('button', { name: 'More' })).toBeOnTheScreen();
  });

  it('opt-out: modal={false} renders in place and hides nothing', async () => {
    await rooted(<Screen initial modal={false} />);
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.queryByTestId('sheet-root-layer', hidden)).toBeNull();
    expect(screen.queryByTestId('s-standin', hidden)).toBeNull();
    expect(app()).toContainElement(screen.getByTestId('s-panel'));
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
  });

  it('without a SheetRoot a sheet still opens and closes in place (nothing is hidden)', async () => {
    await wrap(<Screen initial />);
    expect(screen.queryByTestId('sheet-root-content', hidden)).toBeNull();
    expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('s-panel')).toBeNull();
  });

  it('the host draws the sheet over the area its stand-in measures (no visual change)', async () => {
    // Jest's views don't measure (one shared mock); give the host and the stand-in boxes, as a
    // two-pane screen whose right pane starts at x 316 under a 40 dp header would.
    const probe = React.createRef<React.ComponentRef<typeof View>>();
    await wrap(<View ref={probe} />);
    const measureInWindow = probe.current!.measureInWindow as unknown as jest.Mock;
    const boxes: Record<string, number[]> = { 's-standin': [316, 40, 436, 795] };
    measureInWindow.mockImplementation(function (this: { props?: { testID?: string } }, cb: (...box: number[]) => void) {
      cb(...(boxes[this.props?.testID ?? ''] ?? [0, 0, 752, 835]));
    });
    try {
      setDims({ width: 752, height: 835 });
      await rooted(<Screen />);
      await fireEvent.press(screen.getByRole('button', { name: 'Options' }));
      expect(measureInWindow).toHaveBeenCalled();
      const layer = StyleSheet.flatten(screen.getByTestId('sheet-root-layer').props.style);
      expect(layer).toMatchObject({ position: 'absolute', top: 40, left: 316, right: 0, bottom: 0 });
      // The panel inside is styled exactly as it was in place.
      expect(StyleSheet.flatten(screen.getByTestId('s-panel').props.style)).toMatchObject({ position: 'absolute', top: 0, right: 0, bottom: 0, width: 360 });
    } finally {
      measureInWindow.mockReset();
    }
  });

  it('focus moves to the title on open and back to the opener on close', async () => {
    // The sheet moves focus from a timer: fire it deterministically, never a real sleep (it flaked
    // on a loaded CI runner when 150 ms of real time wasn't enough).
    jest.useFakeTimers();
    const wait = () => act(() => jest.runOnlyPendingTimers());
    const { focus, expectFocus } = spyFocus();
    function WithReturn() {
      const [open, setOpen] = useState(false);
      const opener = React.useRef<React.ComponentRef<typeof View>>(null);
      return (
        <View style={{ flex: 1 }}>
          <Pressable ref={opener} testID="opener" accessibilityRole="button" accessibilityLabel="Options" onPress={() => setOpen(true)} />
          <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="side" title="Choose" testID="s" returnFocusRef={opener}>
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
          </AdaptiveSheet>
        </View>
      );
    }
    try {
      await rooted(<WithReturn />);
      await fireEvent.press(screen.getByTestId('opener'));
      await wait();
      expectFocus(['s-title']);

      await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
      await wait();
      expectFocus(['s-title', 'opener']);
    } finally {
      focus.mockRestore();
      jest.useRealTimers();
    }
  });

  it('no opener: closing moves no focus and nothing breaks', async () => {
    // The sheet moves focus from a timer: fire it deterministically, never a real sleep (it flaked
    // on a loaded CI runner when 150 ms of real time wasn't enough).
    jest.useFakeTimers();
    const wait = () => act(() => jest.runOnlyPendingTimers());
    const { focus, expectFocus } = spyFocus();
    try {
      await rooted(<Screen />);
      await fireEvent.press(screen.getByRole('button', { name: 'Options' }));
      await wait();
      await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
      await wait();
      expectFocus(['s-title']);
      expect(screen.getByRole('button', { name: 'Options' })).toBeOnTheScreen();
    } finally {
      focus.mockRestore();
      jest.useRealTimers();
    }
  });
});
