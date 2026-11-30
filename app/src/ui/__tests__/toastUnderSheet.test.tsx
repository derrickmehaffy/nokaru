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
import { UndoToast, type Toast } from '@/features/today/UndoToast';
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
