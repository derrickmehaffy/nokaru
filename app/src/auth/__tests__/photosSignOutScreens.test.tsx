/**
 * The other ways to sign out say so before progress photos go (P10 PR B, S5):
 * - "Can't reach the server": with photos on the phone, the first Sign out says how many and the
 *   second signs out; without photos it signs out at once;
 * - the account-switch sheet: either choice deletes them, and it says so with the count.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { signOut } from '@/auth/client';
import { AccountSwitchSheet } from '@/auth/ui/AccountSwitchSheet';
import { Unreachable } from '@/auth/ui/Unreachable';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockNames: string[] = [];
jest.mock('../../../modules/nokaru-body-camera', () => ({
  __esModule: true,
  default: { photosUri: () => 'file:///nb/body', keep: jest.fn(), remove: jest.fn(), names: () => [...mockNames], clear: jest.fn() },
  BodyCameraView: null,
}));
jest.mock('@/auth/client', () => ({ ...jest.requireActual<object>('@/auth/client'), signOut: jest.fn(async () => undefined) }));
const signedOut = signOut as jest.Mock;

const wrap = async (ui: React.ReactElement) =>
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  mockNames.length = 0;
  signedOut.mockClear();
});

it("can't reach the server, with photos: the first Sign out warns with the count, the second signs out", async () => {
  mockNames.push(`${'a'.repeat(32)}.jpg`, `${'b'.repeat(32)}.jpg`, `${'c'.repeat(32)}.jpg`);
  await wrap(<Unreachable />);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  expect(screen.getByText('Signing out deletes your 3 progress photos from this phone.')).toBeOnTheScreen();
  expect(signedOut).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out and delete them' }));
  expect(signedOut).toHaveBeenCalledTimes(1);
});

it("can't reach the server, no photos: Sign out signs out at once", async () => {
  await wrap(<Unreachable />);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  expect(screen.queryByTestId('signout-photos-warning')).toBeNull();
  expect(signedOut).toHaveBeenCalledTimes(1);
});

it('the account-switch sheet says the photos go either way, with the count', async () => {
  mockNames.push(`${'a'.repeat(32)}.jpg`);
  await wrap(<AccountSwitchSheet />);
  expect(screen.getByText('Either way, the 1 progress photo on this phone is deleted.')).toBeOnTheScreen();
});
