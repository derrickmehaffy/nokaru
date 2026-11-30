/**
 * SEC-060b: buttons under a text field stay above the keyboard (ui/keyboard.tsx, after GD5).
 *
 * The app is edge to edge, so the window doesn't resize under the keyboard. While it's up, the
 * screens lift themselves by the keyboard's height plus the navigation bar's inset (RN's Android
 * height leaves the bar out), and the button is scrolled into the lifted window from its onLayout
 * boxes. Layouts are fired by hand; scrollTo is the preset's ScrollView mock. Insets: top 24,
 * bottom 48. Cover 360 × 840, inner 752 × 835.
 */
import { DeviceEventEmitter, Keyboard, ScrollView, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import Login from '@/app/(auth)/login';
import { ChangeEmailScreen } from '@/features/security/ChangeEmailScreen';
import { ChangePasswordScreen } from '@/features/security/ChangePasswordScreen';
import { securityCopy } from '@/features/security/copy';
import { TwoStepScreen } from '@/features/security/TwoStepScreen';
import { TwoStepSignIn } from '@/features/security/TwoStepSignIn';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { KEYBOARD_SETTLE_IDLE_MS, KEYBOARD_SETTLE_MS } from '../keyboard';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
  return {
    useRouter: () => router,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});
jest.mock('@/auth/twoStepChallenge', () => ({
  getChallenge: () => ({ live: true }),
  challengeEmail: () => null,
  clearChallenge: () => undefined,
}));
jest.mock('@/auth/twoStep', () => ({
  ...jest.requireActual('@/auth/twoStep'),
  twoStepEnabled: jest.fn(async () => true),
}));
jest.mock('@/auth/client', () => ({
  ...jest.requireActual('@/auth/client'),
  getMe: jest.fn(() => new Promise(() => undefined)),
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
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

const COVER = { width: 360, height: 840 };
const INNER = { width: 752, height: 835 };
const KEYBOARD = 300;
const NAV = 48;

const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  scrollTo.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function open(ui: React.ReactElement) {
  const m = mockDims.value;
  const metrics = { frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: NAV } };
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      {/* As in the root layout: the app's sheet host is around every screen. */}
      <ThemeProvider>
        <SheetRoot>{ui}</SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

const layout = async (testID: string, y: number, height: number) =>
  fireEvent(screen.getByTestId(testID), 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
const keyboardShow = async (height = KEYBOARD) =>
  act(async () => {
    DeviceEventEmitter.emit('keyboardDidShow', {
      endCoordinates: { height, screenX: 0, screenY: mockDims.value.height - height, width: mockDims.value.width },
    });
  });
const keyboardHide = async () =>
  act(async () => {
    DeviceEventEmitter.emit('keyboardDidHide', null);
  });

describe.each([
  ['cover 360', COVER],
  ['inner 752', INNER],
] as const)('%s: the two-step code sign-in keeps Sign in above the keyboard', (_n, size) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));

  /** The content column at 64 in the scroll content, Sign in at 380–436 in it: 444–500. */
  async function place(windowHeight: number) {
    await layout('auth-scroll', 0, windowHeight);
    await layout('auth-content', 64, 440);
    await layout('two-step-submit-wrap', 380, 56);
  }

  it('lifts the column by the keyboard and the navigation bar, then scrolls Sign in clear of it', async () => {
    await open(<TwoStepSignIn />);
    await place(size.height - 80); // the whole window, above the footer
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: 0 });
    await keyboardShow();
    // Edge to edge the window doesn't resize: the column ends at the keyboard's top instead.
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: KEYBOARD + NAV });
    expect(scrollTo).not.toHaveBeenCalled(); // the window hasn't been laid out lifted yet
    // Lifted, the scroll window is 412 high (a 80 dp footer under it): Sign in must end by 404.
    await layout('auth-scroll', 0, size.height - KEYBOARD - NAV - 80);
    const limit = size.height - KEYBOARD - NAV - 80 - 8;
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 500 - limit, animated: true });
  });

  it('without a keyboard nothing moves, even with Sign in low', async () => {
    await open(<TwoStepSignIn />);
    await place(300);
    await fireEvent.scroll(screen.getByTestId('auth-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    jest.advanceTimersByTime(KEYBOARD_SETTLE_MS);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: 0 });
  });

  it('Sign in already clear stays put', async () => {
    await open(<TwoStepSignIn />);
    await place(size.height - 80);
    await keyboardShow();
    await layout('auth-scroll', 0, 520);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("is checked again when Android's own scroll lands after ours, only just after the keyboard opens", async () => {
    await open(<TwoStepSignIn />);
    await place(size.height - 80);
    await keyboardShow();
    await layout('auth-scroll', 0, 412);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 96, animated: true });
    // Android's focus scroll replaces ours: the list stops at 40, Sign in under the keyboard again.
    await fireEvent.scroll(screen.getByTestId('auth-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 40 } } });
    jest.advanceTimersByTime(KEYBOARD_SETTLE_IDLE_MS);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 96, animated: true });
    // Later, the user's own scrolling while typing is left alone.
    jest.advanceTimersByTime(KEYBOARD_SETTLE_MS);
    await fireEvent.scroll(screen.getByTestId('auth-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    jest.advanceTimersByTime(KEYBOARD_SETTLE_IDLE_MS);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('never scrolls the focused field off the top: when both do not fit, the field wins', async () => {
    // Large text, a short window: Sign in would need 96, but the code field's input is at 60.
    const proto = ScrollView.prototype as unknown as { getInnerViewRef?: () => unknown };
    const inner = {};
    proto.getInnerViewRef = jest.fn(() => inner);
    const measureLayout = jest.fn((rel: unknown, ok: (x: number, y: number) => void) => {
      expect(rel).toBe(inner);
      ok(0, 60);
    });
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({ measureLayout } as never);
    try {
      await open(<TwoStepSignIn />);
      await place(size.height - 80);
      await keyboardShow();
      await layout('auth-scroll', 0, 412);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith({ y: 52, animated: true }); // 8 dp under the window's top
    } finally {
      delete proto.getInnerViewRef;
    }
  });

  it('a finger on the list: nothing is scrolled', async () => {
    await open(<TwoStepSignIn />);
    await place(size.height - 80);
    await fireEvent(screen.getByTestId('auth-scroll'), 'touchStart');
    await keyboardShow();
    await layout('auth-scroll', 0, 412);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('the keyboard going down puts the column back', async () => {
    await open(<TwoStepSignIn />);
    await keyboardShow();
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: KEYBOARD + NAV });
    await keyboardHide();
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: 0 });
  });
});

describe.each([
  // Two-pane (inner), the frame already pads by the navigation bar.
  ['cover 360', COVER, KEYBOARD + NAV],
  ['inner 752', INNER, KEYBOARD],
] as const)('%s: the password sign-in keeps Sign in above the keyboard', (_n, size, lift) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));

  it('Sign in, nested in the form group, is scrolled clear', async () => {
    await open(<Login />);
    await layout('auth-scroll', 0, 700);
    await layout('auth-content', 64, 600);
    // The form group at 180 in the column; Sign in at 230–286 in it: 474–530 in the content.
    await layout('login-form', 180, 400);
    await layout('login-submit-wrap', 230, 56);
    await keyboardShow();
    expect(screen.getByTestId('auth-column')).toHaveStyle({ paddingBottom: lift });
    await layout('auth-scroll', 0, 400);
    expect(scrollTo).toHaveBeenCalledWith({ y: 530 - 392, animated: true });
  });
});

describe('Settings › Security forms', () => {
  beforeEach(() => setDims({ ...INNER, fontScale: 1 }));

  it.each([
    ['change password', () => <ChangePasswordScreen />, 'password-submit-wrap'],
    ['change email', () => <ChangeEmailScreen />, 'email-submit-wrap'],
  ] as const)('%s: the screen ends at the keyboard and the button is scrolled clear', async (_n, ui, wrapId) => {
    await open(ui());
    await layout('settings-scroll', 0, 760);
    await layout('settings-column', 4, 500);
    await layout(wrapId, 400, 56); // 404–460
    expect(screen.getByTestId('settings-screen-content')).toHaveStyle({ paddingBottom: 0 });
    await keyboardShow();
    expect(screen.getByTestId('settings-screen-content')).toHaveStyle({ paddingBottom: KEYBOARD + NAV });
    await layout('settings-scroll', 0, 380);
    expect(scrollTo).toHaveBeenCalledWith({ y: 460 - 372, animated: true });
  });

  it('a settings screen that is not a form is never lifted', async () => {
    const { SettingsScreen } = jest.requireActual<typeof import('@/features/settings/ui')>('@/features/settings/ui');
    await open(<SettingsScreen title="About">{null}</SettingsScreen>);
    await keyboardShow();
    expect(screen.getByTestId('settings-screen-content')).toHaveStyle({ paddingBottom: 0 });
  });
});

describe.each([
  ['cover 360', COVER],
  ['inner 752', INNER],
] as const)('%s: the turn-off confirm keeps Turn off above the keyboard', (_n, size) => {
  beforeEach(() => setDims({ ...size, fontScale: 1 }));

  it('the sheet sits on the keyboard, and back on the navigation bar when it goes down', async () => {
    await open(<TwoStepScreen />);
    await act(async () => fireEvent.press(await screen.findByRole('button', { name: securityCopy['twoStep.off.button'] })));
    expect(await screen.findByRole('button', { name: securityCopy['twoStep.off.submit'] })).toBeOnTheScreen();
    // The buttons are the sheet's last children, under its scrolling words and fields.
    expect(screen.getByTestId('settings-sheet')).toHaveStyle({ paddingBottom: NAV + 20, flexShrink: 1 });
    await keyboardShow();
    expect(screen.getByTestId('settings-sheet')).toHaveStyle({ paddingBottom: KEYBOARD + NAV + 12 });
    await keyboardHide();
    expect(screen.getByTestId('settings-sheet')).toHaveStyle({ paddingBottom: NAV + 20 });
  });
});
