/**
 * The weigh-in sheet's one-save-at-a-time guard (QA 2 and Security on #739): freed however the
 * save ends, so Save always works again after a failure, and a rejection never goes unhandled.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { WeighInSheet } from '../WeighInSheet';

const renderSheet = (onSave: (kg: number) => Promise<unknown> | void) =>
  render(
    <ThemeProvider>
      <WeighInSheet visible title="Log a weigh-in" units="imperial" onClose={() => undefined} onSave={onSave} />
    </ThemeProvider>,
  );

async function typeAndSave() {
  await fireEvent.changeText(screen.getByLabelText('Weight in pounds'), '150.2');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
}

it('a host that throws at once: Save works again', async () => {
  const onSave = jest.fn(() => {
    throw new Error('disk full');
  });
  await renderSheet(onSave);
  await typeAndSave();
  await act(async () => undefined);
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenCalledTimes(2);
});

it("a rejection the host didn't catch: freed, and not left unhandled", async () => {
  const unhandled = jest.fn();
  process.on('unhandledRejection', unhandled);
  try {
    const onSave = jest.fn(() => Promise.reject(new Error('offline')));
    await renderSheet(onSave);
    await typeAndSave();
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledTimes(2);
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off('unhandledRejection', unhandled);
  }
});

it('the error example is a clearly synthetic weight', async () => {
  await renderSheet(jest.fn());
  await fireEvent.changeText(screen.getByLabelText('Weight in pounds'), '2x');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Enter a weight like 150.2.')).toBeOnTheScreen();
});
