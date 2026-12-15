/**
 * Developer options › Claude access demo: a __DEV__-only in-memory fake of the connected-apps API,
 * for screenshots and QA before the server's endpoints are on a local server. It never touches
 * the network, kv storage or the outbox, and it can't exist in a release build.
 */
import { breakableHost } from '../copy';
import Storage from 'expo-sqlite/kv-store';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { fetchConnectedApps } from '../api';
import { ClaudeAccessScreen } from '../ClaudeAccessScreen';
import { DevClaudeRows } from '../DevClaudeRows';
import { isClaudeDemoOn, setClaudeDemo, useClaudeDemo } from '../devDemo';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));

const dev = globalThis as unknown as { __DEV__: boolean };
const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
let fetchSpy: jest.Mock;
let kvWrites: jest.SpyInstance;

beforeEach(() => {
  dev.__DEV__ = true;
  setClock(() => NOW);
  useClaudeDemo.setState({ on: false, sharing: true, apps: [] });
  // The app config was just read (no refresh due): the screen's own public read isn't the demo's
  useAppConfig.setState({ fetchedAt: NOW });
  fetchSpy = jest.fn(async () => {
    throw new Error('no network in this test');
  });
  (globalThis as { fetch: unknown }).fetch = fetchSpy;
  kvWrites = jest.spyOn(Storage, 'setItemSync');
});
afterEach(() => {
  dev.__DEV__ = true;
  setClock(null);
  kvWrites.mockRestore();
});

const renderAll = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <DevClaudeRows />
        <ClaudeAccessScreen />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

describe('in development', () => {
  it('the switch shows two sample apps; Disconnect and sharing work in memory only', async () => {
    setClaudeDemo(true, NOW);
    await renderAll();
    expect(await screen.findByText(breakableHost('claude.ai'))).toBeOnTheScreen();
    const gym = `${breakableHost('claude.ai')} · gym connector (closing)`;
    expect(screen.getByText(gym)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect claude.ai · gym connector (closing)' }));
    await fireEvent.press(screen.getAllByRole('button', { name: 'Disconnect' }).pop()!);
    await waitFor(() => expect(screen.queryByText(gym)).toBeNull());
    await fireEvent.press(screen.getByRole('switch', { name: /^Let apps I connect/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Stop sharing' }));
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
    // Never the network, never kv storage (and there is no database or outbox in it at all)
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(kvWrites).not.toHaveBeenCalled();
  });

  it('Developer options toggles it', async () => {
    await render(
      <ThemeProvider>
        <DevClaudeRows />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByText('Claude access demo'));
    expect(isClaudeDemoOn()).toBe(true);
    await fireEvent.press(screen.getByText('Stop the Claude access demo'));
    expect(isClaudeDemoOn()).toBe(false);
  });
});

describe('release builds (__DEV__ false)', () => {
  it('the row is not rendered, the switch refuses, and the API uses the real server', async () => {
    useClaudeDemo.setState({ on: true });
    dev.__DEV__ = false;
    await render(
      <ThemeProvider>
        <DevClaudeRows />
      </ThemeProvider>,
    );
    expect(screen.queryByText('Claude access demo')).toBeNull();
    expect(() => setClaudeDemo(true)).toThrow('only in development builds');
    expect(isClaudeDemoOn()).toBe(false);
    await expect(fetchConnectedApps()).rejects.toBeTruthy();
  });

  it('the demo is only ever required under __DEV__ (never a static import)', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const api = fs.readFileSync(require.resolve('../api'), 'utf8');
    expect(api).not.toMatch(/import [^;]*['"]\.\/devDemo['"]/);
    expect(api).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('\.\/devDemo'\)/);
    // The fake imports no storage, database, outbox or network code at all
    const demoSrc = fs.readFileSync(require.resolve('../devDemo'), 'utf8');
    const imports = demoSrc.split('\n').filter((l) => /^\s*import\b|require\(/.test(l));
    expect(imports.join('\n')).not.toMatch(/@\/data|kv-store|expo-sqlite|outbox|apiFetch|@\/api/);
    expect(demoSrc).not.toMatch(/\b(enqueue|apiFetch|Storage)\(/);
    const screenSrc = fs.readFileSync(require.resolve('../ClaudeAccessScreen'), 'utf8');
    expect(screenSrc).not.toMatch(/devDemo|DevClaudeRows/);
    const devScreen = fs.readFileSync(require.resolve('@/features/settings/DeveloperScreen'), 'utf8');
    expect(devScreen).not.toMatch(/import [^;]*features\/claudeAccess\/(DevClaudeRows|devDemo)/);
    expect(devScreen).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('@\/features\/claudeAccess\/DevClaudeRows'\)/);
  });
});
