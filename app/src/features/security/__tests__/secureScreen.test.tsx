/**
 * FS: FLAG_SECURE through the local module (modules/nokaru-flag-secure), reference-counted so
 * two secure steps never clear each other's flag.
 */
import { useState } from 'react';
import { AppState, Pressable, Text } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import { NoScreenCapture } from '../NoScreenCapture';
import { holdSecureScreen, isScreenSecure, useSecureScreen } from '../secureScreen';

jest.mock('../../../../modules/nokaru-flag-secure', () => ({ __esModule: true, default: { setSecure: jest.fn() } }));
const setSecure = (jest.requireMock('../../../../modules/nokaru-flag-secure') as { default: { setSecure: jest.Mock } }).default
  .setSecure;

beforeEach(() => setSecure.mockClear());
afterEach(() => expect(isScreenSecure()).toBe(false));

describe('holdSecureScreen', () => {
  it('coming back to the foreground re-applies the flag while held, and not once released (#182)', () => {
    const listeners: ((s: string) => void)[] = [];
    const remove = jest.fn();
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
      listeners.push(fn as (s: string) => void);
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const release = holdSecureScreen();
    expect(spy).toHaveBeenCalledTimes(1);
    setSecure.mockClear();
    listeners.forEach((fn) => fn('background'));
    expect(setSecure).not.toHaveBeenCalled();
    // A recreated activity (font or density change) comes back: the flag goes on again
    listeners.forEach((fn) => fn('active'));
    expect(setSecure.mock.calls).toEqual([[true]]);
    release();
    expect(remove).toHaveBeenCalledTimes(1);
    setSecure.mockClear();
    listeners.forEach((fn) => fn('active'));
    expect(setSecure).not.toHaveBeenCalledWith(true);
    spy.mockRestore();
  });

  it('turns the flag on with the first hold and off with the last release', () => {
    const a = holdSecureScreen();
    expect(setSecure.mock.calls).toEqual([[true]]);
    const b = holdSecureScreen();
    expect(setSecure.mock.calls).toEqual([[true]]);
    a();
    expect(setSecure.mock.calls).toEqual([[true]]);
    expect(isScreenSecure()).toBe(true);
    b();
    expect(setSecure.mock.calls).toEqual([[true], [false]]);
  });

  it('a release is idempotent: releasing one hold twice never clears another', () => {
    const a = holdSecureScreen();
    const b = holdSecureScreen();
    a();
    a();
    expect(isScreenSecure()).toBe(true);
    expect(setSecure).not.toHaveBeenCalledWith(false);
    b();
    expect(setSecure).toHaveBeenLastCalledWith(false);
  });

  it('fails soft when the native call throws', () => {
    setSecure.mockImplementationOnce(() => {
      throw new Error('no activity');
    });
    const a = holdSecureScreen();
    expect(isScreenSecure()).toBe(true);
    a();
    expect(setSecure).toHaveBeenLastCalledWith(false);
  });
});

function Steps() {
  const [first, setFirst] = useState(true);
  const [second, setSecond] = useState(true);
  return (
    <>
      {first ? <NoScreenCapture /> : null}
      {second ? <NoScreenCapture /> : null}
      <Pressable accessibilityRole="button" onPress={() => setFirst(false)}>
        <Text>Drop first</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => setSecond(false)}>
        <Text>Drop second</Text>
      </Pressable>
    </>
  );
}

function Toggle() {
  const [active, setActive] = useState(false);
  useSecureScreen(active);
  return (
    <Pressable accessibilityRole="button" onPress={() => setActive((v) => !v)}>
      <Text>Toggle</Text>
    </Pressable>
  );
}

describe('useSecureScreen', () => {
  it('one step unmounting while another is still secure keeps the flag on', async () => {
    await renderRouter({ index: Steps });
    expect(await screen.findByText('Drop first')).toBeOnTheScreen();
    expect(setSecure.mock.calls).toEqual([[true]]);

    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Drop first' })));
    expect(isScreenSecure()).toBe(true);
    expect(setSecure).not.toHaveBeenCalledWith(false);

    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Drop second' })));
    expect(setSecure.mock.calls).toEqual([[true], [false]]);
  });

  it('only while active, and released on unmount', async () => {
    await renderRouter({ index: Toggle });
    expect(await screen.findByText('Toggle')).toBeOnTheScreen();
    expect(setSecure).not.toHaveBeenCalled();

    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Toggle' })));
    expect(setSecure.mock.calls).toEqual([[true]]);
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Toggle' })));
    expect(setSecure.mock.calls).toEqual([[true], [false]]);

    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Toggle' })));
    await screen.unmount();
    expect(setSecure).toHaveBeenLastCalledWith(false);
  });
});
