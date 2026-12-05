/**
 * ConfirmSheet (UX review 1.7): a yes-or-no question in the app's own sheet, not the stock Android
 * dialog. Yes and no call back; Back and the scrim mean no; while busy nothing closes it.
 */
import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { ConfirmSheet, type ConfirmSheetProps } from '@/ui/ConfirmSheet';

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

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
async function pressBack(): Promise<boolean> {
  let taken = false;
  await act(async () => {
    taken = [...handlers].reverse().some((h) => h() === true);
  });
  return taken;
}

async function show(props: Partial<ConfirmSheetProps> = {}) {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <ConfirmSheet open title="Discard this?" message="It isn't saved yet." confirm="Discard" cancel="Keep editing" onConfirm={onConfirm} onCancel={onCancel} testID="ask" {...props} />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  return { onConfirm, onCancel, panel: () => within(screen.getByTestId('ask-panel')) };
}

it('asks with its title and message; yes and no each call back once', async () => {
  const { onConfirm, onCancel, panel } = await show();
  expect(screen.getByText('Discard this?')).toBeOnTheScreen();
  expect(panel().getByText("It isn't saved yet.")).toBeOnTheScreen();
  await fireEvent.press(panel().getByRole('button', { name: 'Discard' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await fireEvent.press(panel().getByRole('button', { name: 'Keep editing' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('Android Back means no', async () => {
  const { onConfirm, onCancel } = await show();
  expect(await pressBack()).toBe(true);
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('closed, it shows nothing and leaves Back alone', async () => {
  await show({ open: false });
  expect(screen.queryByTestId('ask-panel')).toBeNull();
  expect(await pressBack()).toBe(false);
});

it('while busy, Back and the no button do nothing', async () => {
  const { onCancel, panel } = await show({ busy: true });
  await pressBack();
  await fireEvent.press(panel().getByRole('button', { name: 'Keep editing' }));
  expect(onCancel).not.toHaveBeenCalled();
});
