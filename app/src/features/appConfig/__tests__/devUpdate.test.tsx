/**
 * Developer options › App update: a __DEV__-only switch that pretends the server needs a newer app,
 * for screenshots and QA (no network). It can't exist in a release build: no row, the function
 * refuses, and DeveloperScreen only requires it under __DEV__.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { resetAppConfig, useAppConfig, versionCodeOf } from '../appConfig';
import { DevUpdateRows } from '../DevUpdateRows';
import { DEV_MIN_VERSION_CODE, simulateMinVersion } from '../devUpdate';
import { UpdatePrompt } from '../UpdatePrompt';

jest.mock('expo-application', () => ({ __esModule: true, nativeBuildVersion: '2', nativeApplicationVersion: '1.1.0' }));

const dev = globalThis as unknown as { __DEV__: boolean };
const NOW = Date.parse('2026-11-29T12:00:00.000Z');

beforeEach(() => {
  dev.__DEV__ = true;
  setClock(() => NOW);
  resetAppConfig();
  // No network: a fresh fetch would be a bug in this test
  useAppConfig.setState({ fetchedAt: NOW });
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => {
    throw new Error('no network in this test');
  });
});
afterEach(() => {
  dev.__DEV__ = true;
  setClock(null);
});

it('versionCodeOf: an integer build number, else null', () => {
  expect(versionCodeOf('10200')).toBe(10200);
  expect(versionCodeOf('2')).toBe(2);
  expect(versionCodeOf(null)).toBeNull();
  expect(versionCodeOf('1.2')).toBeNull();
  expect(versionCodeOf('')).toBeNull();
});

it('in development, Show makes the prompt appear without the server; Stop takes it away', async () => {
  await render(
    <ThemeProvider>
      <DevUpdateRows />
      <UpdatePrompt />
    </ThemeProvider>,
  );
  expect(screen.queryByText('Update available')).toBeNull();
  await fireEvent.press(screen.getByText('Show the update prompt'));
  expect(useAppConfig.getState().minVersionCode).toBe(DEV_MIN_VERSION_CODE);
  expect(await screen.findByText('Update available')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Stop the update prompt'));
  expect(screen.queryByText('Update available')).toBeNull();
});

describe('release builds (__DEV__ false)', () => {
  it('the row is not rendered and the switch refuses', async () => {
    dev.__DEV__ = false;
    await render(
      <ThemeProvider>
        <DevUpdateRows />
      </ThemeProvider>,
    );
    expect(screen.queryByText('Show the update prompt')).toBeNull();
    expect(() => simulateMinVersion(true)).toThrow('only in development builds');
    expect(useAppConfig.getState().minVersionCode).toBeNull();
  });

  it('Developer options require the rows only under __DEV__', () => {
    const src = jest.requireActual<typeof import('fs')>('fs').readFileSync(
      require.resolve('@/features/settings/DeveloperScreen'),
      'utf8',
    );
    expect(src).not.toMatch(/import [^;]*features\/appConfig\/(DevUpdateRows|devUpdate)/);
    expect(src).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('@\/features\/appConfig\/DevUpdateRows'\)/);
  });
});
