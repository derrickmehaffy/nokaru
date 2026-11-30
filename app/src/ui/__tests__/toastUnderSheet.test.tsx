/**
 * Toasts while a sheet is open (PM ruling on #183): a toast is drawn by its screen, behind the
 * sheet host, so a modal sheet hides it from screen readers. It is announced instead, with a note
 * when its action waits for the sheet; with no sheet open its own live region speaks.
 */
import React, { useState } from 'react';
import { AccessibilityInfo, Pressable, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GymsToastView } from '@/features/gyms/GymsList';
import { noticeDefaultMoved, useGymsNotice } from '@/features/gyms/notice';
import { Toast as SettingsToast } from '@/features/settings/ui';
import { SCREEN_READER_UNDO_MS, UNDO_MS, UndoToast, useUndoToast, type Toast } from '@/features/today/UndoToast';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { AdaptiveSheet, SheetRoot, toastUnderSheet } from '@/ui/AdaptiveSheet';

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const hidden = { includeHiddenElements: true };

let announce: jest.SpyInstance;
beforeEach(() => {
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  useGymsNotice.getState().hide();
});
afterEach(() => {
  announce.mockRestore();
  useGymsNotice.getState().hide();
});

/** A screen with a sheet, and a toast the test shows while the sheet is open or not. */
function Screen({ initial, toast }: { initial: boolean; toast: (show: boolean) => React.ReactNode }) {
  const [open, setOpen] = useState(initial);
  const [show, setShow] = useState(false);
  return (
    <View style={{ flex: 1 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Show toast" onPress={() => setShow(true)} />
      <Pressable accessibilityRole="button" accessibilityLabel="Open sheet" onPress={() => setOpen(true)} />
      {toast(show)}
      <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="side" title="Options" testID="s">
        <Pressable accessibilityRole="button" accessibilityLabel="Show toast now" onPress={() => setShow(true)} />
        <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
      </AdaptiveSheet>
    </View>
  );
}
const wrap = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>{ui}</SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

const undoToast: Toast = { id: 1, message: 'Meal deleted', onUndo: () => undefined };
const undo = (show: boolean) => <UndoToast toast={show ? undoToast : null} onUndo={() => undefined} />;

describe('a toast while a sheet is open', () => {
  it('the wording: the words, and the action waits for the sheet', () => {
    expect(toastUnderSheet('Meal deleted', 'Undo')).toBe('Meal deleted. Undo available after closing');
    expect(toastUnderSheet('Saved')).toBe('Saved');
  });

  it('with no sheet open nothing is announced: the toast is reachable and its live region speaks', async () => {
    await wrap(<Screen initial={false} toast={undo} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show toast' }));
    expect(screen.getByText('Meal deleted')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    expect(announce).not.toHaveBeenCalled();
  });

  it('an Undo toast under an open sheet stays hidden and is announced once, with the Undo hint', async () => {
    await wrap(<Screen initial toast={undo} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show toast now' }));
    // Hidden with the rest of the app: TalkBack stays in the sheet.
    expect(screen.queryByText('Meal deleted')).toBeNull();
    expect(screen.getByText('Meal deleted', hidden)).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Meal deleted. Undo available after closing');
    // Closing the sheet doesn't say it again; the toast is reachable, Undo with it.
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('a toast already showing when a sheet opens is not announced again (its live region spoke)', async () => {
    await wrap(<Screen initial={false} toast={undo} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show toast' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open sheet' }));
    expect(screen.queryByText('Meal deleted')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });

  it('a plain settings toast under a sheet is announced as it reads', async () => {
    await wrap(<Screen initial toast={(show) => <SettingsToast message={show ? 'Copied' : null} onHide={() => undefined} />} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show toast now' }));
    expect(announce).toHaveBeenCalledWith('Copied');
  });

  it('the My gyms toast with Change under a sheet says Change waits', async () => {
    await wrap(<Screen initial toast={() => <GymsToastView onChange={() => undefined} />} />);
    await act(async () => noticeDefaultMoved({ name: 'Downtown' }));
    expect(announce).toHaveBeenCalledWith('Downtown is now your default. Change available after closing');
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });
});

describe("the Undo toast's time while a sheet covers it", () => {
  const onExpire = jest.fn();
  const onUndo = jest.fn();
  function UndoScreen({ initialOpen = false }: { initialOpen?: boolean }) {
    const { toast, show, undo } = useUndoToast();
    const [open, setOpen] = useState(initialOpen);
    return (
      <View style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete" onPress={() => show('Meal deleted', onUndo, onExpire)} />
        <Pressable accessibilityRole="button" accessibilityLabel="Open sheet" onPress={() => setOpen(true)} />
        <UndoToast toast={toast} onUndo={undo} />
        <AdaptiveSheet open={open} onClose={() => setOpen(false)} cover="bottom" inner="side" title="Options" testID="s">
          <Pressable accessibilityRole="button" accessibilityLabel="Delete from sheet" onPress={() => show('Meal deleted', onUndo, onExpire)} />
          <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => setOpen(false)} />
        </AdaptiveSheet>
      </View>
    );
  }
  const advance = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
    });
  async function mount(reader: boolean, initialOpen = false) {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(reader);
    jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockResolvedValue(UNDO_MS);
    await wrap(<UndoScreen initialOpen={initialOpen} />);
    // The screen reader and the timeout are read asynchronously at mount.
    await act(async () => undefined);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    onExpire.mockReset();
    onUndo.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('screen reader on: the time stands still while a sheet is open, then Undo stays for at least 15 s after it closes', async () => {
    await mount(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await advance(2000);
    await fireEvent.press(screen.getByRole('button', { name: 'Open sheet' }));
    // A long-open sheet: far past the toast's own 15 s.
    await advance(60_000);
    expect(onExpire).not.toHaveBeenCalled();
    expect(screen.getByText('Meal deleted', hidden)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    // 13 s were left; it runs again with max(13 s, 15 s).
    await advance(SCREEN_READER_UNDO_MS - 100);
    expect(onExpire).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('screen reader on: a toast shown while a sheet is already open starts held, and ends 15 s after the sheet closes', async () => {
    await mount(true, true);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete from sheet' }));
    await advance(120_000);
    expect(onExpire).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    await advance(SCREEN_READER_UNDO_MS - 1);
    expect(onExpire).not.toHaveBeenCalled();
    await advance(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Meal deleted', hidden)).toBeNull();
  });

  it('screen reader on, no sheet: the time runs normally (15 s)', async () => {
    await mount(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await advance(SCREEN_READER_UNDO_MS - 1);
    expect(onExpire).not.toHaveBeenCalled();
    await advance(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('no screen reader: the time runs as before, sheet or not (5 s)', async () => {
    await mount(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await advance(UNDO_MS);
    expect(onExpire).toHaveBeenCalledTimes(1);
    // Under an open sheet too: nothing is held.
    await fireEvent.press(screen.getByRole('button', { name: 'Open sheet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete from sheet' }));
    await advance(UNDO_MS - 1);
    expect(onExpire).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(onExpire).toHaveBeenCalledTimes(2);
  });
});
