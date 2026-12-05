/**
 * M7, the app side of per-area access (docs/contracts/mcp-write.md §1–2, security's rules):
 * presets and Advanced move areas up to the consented ceiling only; a raise is confirmed in plain
 * words and asks for step-up when the server says so (the code with two-step on, else the
 * password); presets never touch health areas; a health raise carries its disclosure; offline,
 * nothing changes.
 */
import { breakableHost } from '../copy';
import * as SecureStore from 'expo-secure-store';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { applyPreset, choicesFor, currentOption, presetReachable, raisesBetween, raiseWords, type Levels } from '../areas';
import { ClaudeAccessScreen } from '../ClaudeAccessScreen';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
// The cover screen (narrow), at a text size the tests set
const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims.value }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));
let mockTwoStep = false;
jest.mock('@/auth/twoStep', () => ({ ...jest.requireActual('@/auth/twoStep'), twoStepEnabled: jest.fn(async () => mockTwoStep) }));
const secure = SecureStore as unknown as { __store: Map<string, string> };

const READ_ALL: Levels = { meals: 'read', weights: 'read', days_off: 'read', gym: 'read', checkins: 'read', steps: 'read', water: 'read', targets: 'read' };
const WRITE_CEILING: Levels = { ...READ_ALL, meals: 'write', weights: 'write', days_off: 'write', health_connect: 'read', hurt_reports: 'read' };

describe('the rules (areas.ts)', () => {
  it('presets stay within the ceiling and never touch the health areas', () => {
    const cur: Levels = { ...READ_ALL, health_connect: 'read', hurt_reports: 'none' };
    expect(applyPreset('read_write_all', cur, WRITE_CEILING)).toEqual({ ...cur, meals: 'write', weights: 'write', days_off: 'write' });
    // A read-only ceiling: Read & write all can't write anything
    expect(applyPreset('read_write_all', cur, { ...READ_ALL })).toEqual(cur);
    expect(presetReachable('read_write_all', { ...READ_ALL })).toBe(false);
    expect(presetReachable('read_write_all', WRITE_CEILING)).toBe(true);
    // Health areas untouched both ways
    const writing: Levels = { ...cur, meals: 'write', health_connect: 'read' };
    expect(applyPreset('read_only', writing, WRITE_CEILING).health_connect).toBe('read');
    expect(applyPreset('read_write_all', { ...cur, health_connect: 'none' }, WRITE_CEILING).health_connect).toBe('none');
  });

  it("an area's choices stop at its highest; above the ceiling they're disabled", () => {
    expect(choicesFor('gym', WRITE_CEILING)).toEqual([
      { level: 'none', allowed: true },
      { level: 'read', allowed: true },
    ]);
    expect(choicesFor('meals', { ...READ_ALL })).toEqual([
      { level: 'none', allowed: true },
      { level: 'read', allowed: true },
      { level: 'write', allowed: false },
    ]);
    expect(choicesFor('hurt_reports', {}).map((c) => c.allowed)).toEqual([true, false]);
  });

  it('raises and their plain words; the current option', () => {
    const cur = { ...READ_ALL };
    const next = applyPreset('read_write_all', cur, WRITE_CEILING);
    expect(raisesBetween(cur, next).map((r) => r.id)).toEqual(['meals', 'weights', 'days_off']);
    expect(raiseWords(raisesBetween(cur, next), 'claude.ai')).toBe(
      'claude.ai will be able to log meals, and change or delete them, log weigh-ins and mark days off.',
    );
    expect(raisesBetween(next, cur)).toEqual([]);
    expect(currentOption(cur, WRITE_CEILING)).toBe('read_only');
    expect(currentOption(next, WRITE_CEILING)).toBe('read_write_all');
    expect(currentOption({ ...cur, meals: 'write' }, WRITE_CEILING)).toBe('custom');
  });

  describe('Water (mcp-write.md req. 22): write only once the server logs water (app-config mcpWater)', () => {
    afterEach(() => useAppConfig.setState({ mcpWater: false }));
    const WATER_CEILING: Levels = { ...WRITE_CEILING, water: 'write' };

    it('an older server: Water stops at read, even with water write in the ceiling', () => {
      expect(choicesFor('water', WATER_CEILING).map((c) => c.level)).toEqual(['none', 'read']);
      expect(applyPreset('read_write_all', { ...READ_ALL }, WATER_CEILING).water).toBe('read');
      expect(presetReachable('read_write_all', { ...READ_ALL, water: 'write' })).toBe(false);
    });

    it('with the flag: write is offered within the ceiling, and Read & write all logs water', () => {
      useAppConfig.setState({ mcpWater: true });
      expect(choicesFor('water', WATER_CEILING)).toEqual([
        { level: 'none', allowed: true },
        { level: 'read', allowed: true },
        { level: 'write', allowed: true },
      ]);
      // An existing grant keeps water at read in its ceiling: write shows, disabled (reconnect)
      expect(choicesFor('water', WRITE_CEILING).at(-1)).toEqual({ level: 'write', allowed: false });
      expect(applyPreset('read_write_all', { ...READ_ALL }, WRITE_CEILING).water).toBe('read');
      const next = applyPreset('read_write_all', { ...READ_ALL }, WATER_CEILING);
      expect(next.water).toBe('write');
      expect(presetReachable('read_write_all', { ...READ_ALL, water: 'write' })).toBe(true);
      expect(raiseWords([{ id: 'water', level: 'write' }], 'claude.ai')).toBe('claude.ai will be able to log water.');
      expect(currentOption(next, WATER_CEILING)).toBe('read_write_all');
    });
  });
});

// --- the screen, against a fake server that follows the spec ---------------------------------
type App = Record<string, unknown>;
let server: { apps: App[]; recent: boolean; wrongs: number; calls: { method: string; path: string; body: Record<string, unknown> | undefined }[] };
const RANK = { none: 0, read: 1, write: 2 } as const;
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const app = (id: string, areas: Levels, ceiling: Levels, p: Partial<App> = {}): App => ({
  id,
  clientHost: 'claude.ai',
  verified: true,
  scopes: ['read'],
  includeHealthConnect: false,
  connectedAt: '2026-11-28T10:00:00.000Z',
  lastUsedAt: null,
  areas,
  ceiling,
  ...p,
});

beforeEach(() => {
  setClock(() => Date.parse('2026-11-30T12:00:00.000Z'));
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  setServerUrl('https://api.example.test');
  resetAppConfig();
  useAppConfig.setState({ fetchedAt: Date.parse('2026-11-30T12:00:00.000Z') });
  useNetwork.setState({ online: true });
  mockTwoStep = false;
  server = { apps: [], recent: false, wrongs: 0, calls: [] };
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    server.calls.push({ method, path: url.pathname, body });
    if (method === 'GET' && url.pathname === '/api/me/connected-apps') return json(200, { sharing: true, apps: server.apps });
    const one = /^\/api\/me\/connected-apps\/([^/]+)$/.exec(url.pathname);
    if (method === 'PATCH' && one) {
      const a = server.apps.find((x) => x.id === one[1])!;
      const next = body!.areas as Levels;
      const ceiling = a.ceiling as Levels;
      const cur = a.areas as Levels;
      if (Object.entries(next).some(([k, l]) => RANK[l] > RANK[ceiling[k] ?? 'none'])) {
        return json(400, { error: { status: 400, details: { code: 'reconsent_required' } } });
      }
      const raise = Object.entries(next).some(([k, l]) => RANK[l] > RANK[cur[k] ?? 'none']);
      if (raise && !server.recent) {
        const step = body!.stepUp as { code?: string; password?: string } | undefined;
        if (!step) return json(401, { error: { status: 401, details: { code: 'step_up_required' } } });
        if (server.wrongs >= 3) return json(429, { error: { status: 429 } });
        const good = mockTwoStep ? step.code === '123456' : step.password === 'right horse';
        if (!good) {
          server.wrongs++;
          return json(401, { error: { status: 401 } });
        }
      }
      if (next.health_connect === 'read' && cur.health_connect !== 'read' && body!.healthConnectDisclosureShown !== true) return json(400, {});
      a.areas = next;
      return json(200, { areas: next });
    }
    return json(404, {});
  });
});
afterEach(() => {
  setClock(null);
  mockDims.value = { ...mockDims.value, fontScale: 1 };
});

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 24, left: 0, right: 0, bottom: 0 } };
const renderIt = () =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <ClaudeAccessScreen />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
const patches = () => server.calls.filter((c) => c.method === 'PATCH');

it('"Read & write all": a plain-words confirm, then step-up (password, two-step off); a wrong one says so; the health areas are never sent changed', async () => {
  server.apps = [app('g1', { ...READ_ALL, health_connect: 'read', hurt_reports: 'none' }, WRITE_CEILING)];
  await renderIt();
  expect((await screen.findByTestId('claude-option-read_only')).props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(screen.getByTestId('claude-option-read_write_all'));
  expect(screen.getByTestId('claude-dialog-words')).toHaveTextContent(
    'claude.ai will be able to log meals, and change or delete them, log weigh-ins and mark days off.',
  );
  await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
  // Signed in over 10 minutes ago: the server asks; two-step is off, so the password
  expect(await screen.findByTestId('claude-dialog-stepUp')).toHaveTextContent(/Enter your password/);
  await fireEvent.changeText(screen.getByTestId('claude-stepup-input'), 'nope');
  await fireEvent.press(screen.getByTestId('claude-stepup-ok'));
  expect(await screen.findByTestId('claude-stepup-wrong')).toHaveTextContent('That didn’t match. Try again.');
  await fireEvent.changeText(screen.getByTestId('claude-stepup-input'), 'right horse');
  await fireEvent.press(screen.getByTestId('claude-stepup-ok'));
  await waitFor(() => expect(screen.getByTestId('claude-option-read_write_all').props.accessibilityState).toMatchObject({ checked: true }));
  const last = patches().at(-1)!.body!;
  expect(last).toMatchObject({ preset: 'read_write_all', stepUp: { password: 'right horse' } });
  expect((last.areas as Levels).health_connect).toBe('read');
  expect((last.areas as Levels).hurt_reports).toBe('none');
  // The first try carried no step-up at all
  expect(patches()[0].body!.stepUp).toBeUndefined();
});

it('two-step on: the 6-digit code; within 10 minutes of signing in, no step-up at all', async () => {
  mockTwoStep = true;
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  await renderIt();
  await fireEvent.press(await screen.findByTestId('claude-option-read_write_all'));
  await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
  expect(await screen.findByTestId('claude-dialog-stepUp')).toHaveTextContent(/6-digit code/);
  await fireEvent.changeText(screen.getByTestId('claude-stepup-input'), '12a3456');
  expect(screen.getByTestId('claude-stepup-input').props.value).toBe('123456');
  await fireEvent.press(screen.getByTestId('claude-stepup-ok'));
  await waitFor(() => expect(patches().at(-1)!.body).toMatchObject({ stepUp: { code: '123456' } }));
});

it('a lower needs no step-up (Read only confirms in words); a migrated grant needs a reconnect to write', async () => {
  server.recent = false;
  server.apps = [
    app('g1', { ...READ_ALL, meals: 'write', weights: 'write', days_off: 'write' }, WRITE_CEILING),
    app('g2', { ...READ_ALL }, { ...READ_ALL }, { clientHost: 'old.example' }),
  ];
  await renderIt();
  const [rw, rw2] = await screen.findAllByTestId('claude-option-read_write_all');
  expect(rw.props.accessibilityState).toMatchObject({ checked: true });
  expect(rw2.props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText('Reconnect in Claude to allow writing')).toBeOnTheScreen();
  await fireEvent.press(screen.getAllByTestId('claude-option-read_only')[0]);
  expect(screen.getByTestId('claude-dialog-words')).toHaveTextContent(/^claude\.ai won't be able to log or change anything\./);
  await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
  await waitFor(() => expect(patches()).toHaveLength(1));
  expect(patches()[0].body).toEqual({ areas: { ...READ_ALL }, preset: 'read_only' });
});

// QA 1 on #256: TalkBack said "Meals: Write, checked, disabled" for the current level
it('Advanced: the current level is checked but not disabled, and tapping it sends nothing', async () => {
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  await renderIt();
  await fireEvent.press(await screen.findByTestId('claude-advanced-g1'));
  const cur = screen.getByTestId('claude-area-meals-read');
  expect(cur.props.accessibilityState).toEqual({ checked: true, disabled: false });
  await fireEvent.press(cur);
  expect(patches()).toEqual([]);
  expect(screen.queryByTestId('claude-dialog-raise')).toBeNull();
});

// QA 1 on #256: at 200% on the cover, Disconnect squeezed the text column and broke words mid-way
const flatStyle = (el: { props: { style?: unknown } }) => Object.assign({}, ...[el.props.style].flat(3).filter(Boolean)) as { flexDirection?: string };

it('normal text: Disconnect sits beside the app text', async () => {
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  await renderIt();
  expect(flatStyle(await screen.findByTestId('claude-app-g1')).flexDirection).toBe('row');
});

it('large text (200%) on the cover: Disconnect goes under the app text', async () => {
  mockDims.value = { ...mockDims.value, fontScale: 2 };
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  await renderIt();
  expect(flatStyle(await screen.findByTestId('claude-app-g1')).flexDirection).toBe('column');
});

it('Advanced: above the ceiling is disabled with "Reconnect in Claude to allow"; a health raise shows its disclosure and sends the flag', async () => {
  server.recent = true;
  server.apps = [app('g1', { ...READ_ALL, health_connect: 'none' }, { ...WRITE_CEILING, meals: 'read' })];
  await renderIt();
  await fireEvent.press(await screen.findByTestId('claude-advanced-g1'));
  expect(screen.getByTestId('claude-area-meals-write').props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByTestId('claude-area-meals-write').props.accessibilityLabel).toBe('Meals: Write, Reconnect in Claude to allow');
  await fireEvent.press(screen.getByTestId('claude-area-health_connect-read'));
  expect(screen.getByTestId('claude-dialog-words')).toHaveTextContent(/Health Connect will also be available to claude\.ai/);
  await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
  await waitFor(() => expect(patches().at(-1)!.body).toMatchObject({ healthConnectDisclosureShown: true }));
  expect((patches().at(-1)!.body!.areas as Levels).health_connect).toBe('read');
});

it('above the ceiling the server refuses: "Reconnect in Claude"; offline: no changes', async () => {
  server.recent = true;
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  // The server's ceiling moved down since the list was read
  await renderIt();
  await screen.findByTestId('claude-option-read_write_all');
  server.apps[0].ceiling = { ...READ_ALL };
  await fireEvent.press(screen.getByTestId('claude-option-read_write_all'));
  await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
  expect(await screen.findByTestId('claude-access-note')).toHaveTextContent(/Reconnect in Claude to allow more\.$/);
  useNetwork.setState({ online: false });
  await waitFor(() => expect(screen.getByTestId('claude-option-read_write_all').props.accessibilityState).toMatchObject({ disabled: true }));
  expect(screen.getByText('Needs a connection')).toBeOnTheScreen();
});

it('an older server without levels: the app is listed as before, with no controls', async () => {
  server.apps = [{ ...app('g1', {}, {}), areas: undefined, ceiling: undefined }];
  await renderIt();
  expect(await screen.findByText(breakableHost('claude.ai'))).toBeOnTheScreen();
  expect(screen.queryByTestId('claude-access-g1')).toBeNull();
  expect(screen.queryByTestId('claude-changes-row')).toBeNull();
  expect(screen.getByTestId('claude-intro')).toHaveTextContent(/They can’t change anything\.$/);
});

it('"Changes by Claude ›" is its own row (the cover screen stays short), with M7 servers', async () => {
  server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
  await renderIt();
  expect(await screen.findByTestId('claude-changes-row')).toHaveTextContent(/Changes by Claude/);
  // With per-area access the intro no longer says apps can't change anything
  expect(screen.getByTestId('claude-intro')).toHaveTextContent(/only where you allow it below\.$/);
  expect(screen.getByTestId('claude-intro')).not.toHaveTextContent(/water|recipe/);
});

it('the intro names water once the server logs water (app-config mcpWater; QA 2 on #584)', async () => {
  useAppConfig.setState({ mcpWater: true });
  try {
    server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
    await renderIt();
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, and log or change meals, weigh-ins, water and days off only where you allow it below.');
  } finally {
    useAppConfig.setState({ mcpWater: false });
  }
});

it('the intro names recipes, as read only, once the server has the Recipes area; with water too (#627, #680)', async () => {
  useAppConfig.setState({ mcpRecipesArea: true });
  try {
    server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
    await renderIt();
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, your recipes too, and log or change meals, weigh-ins and days off only where you allow it below.');
  } finally {
    useAppConfig.setState({ mcpRecipesArea: false });
  }
});

it('with recipe writes too, the intro lists your own recipes among what apps can change; with water as well (#650)', async () => {
  useAppConfig.setState({ mcpRecipesArea: true, mcpRecipes: true });
  try {
    server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
    await renderIt();
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, and log or change meals, weigh-ins, days off and your own recipes only where you allow it below.');
    useAppConfig.setState({ mcpWater: true });
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, and log or change meals, weigh-ins, water, days off and your own recipes only where you allow it below.');
  } finally {
    useAppConfig.setState({ mcpRecipesArea: false, mcpRecipes: false, mcpWater: false });
  }
});

it("recipe writes without the Recipes area name no recipes (there's no Recipes row)", async () => {
  useAppConfig.setState({ mcpRecipes: true });
  try {
    server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
    await renderIt();
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, and log or change meals, weigh-ins and days off only where you allow it below.');
  } finally {
    useAppConfig.setState({ mcpRecipes: false });
  }
});

it('with the Recipes area and water writes, the intro names both', async () => {
  useAppConfig.setState({ mcpRecipesArea: true, mcpWater: true });
  try {
    server.apps = [app('g1', { ...READ_ALL }, WRITE_CEILING)];
    await renderIt();
    expect(await screen.findByTestId('claude-intro')).toHaveTextContent('Apps you connect can read your data, your recipes too, and log or change meals, weigh-ins, water and days off only where you allow it below.');
  } finally {
    useAppConfig.setState({ mcpRecipesArea: false, mcpWater: false });
  }
});

// QA 1 on #256: at 200% the bare host wrapped as "mcp-inspector.exampl/e"
it('a shown host may wrap after "." and "-"; the spoken label keeps the plain host', async () => {
  expect(breakableHost('mcp-inspector.example')).toBe('mcp-​inspector.​example');
  server.apps = [{ ...app('g1', { ...READ_ALL }, WRITE_CEILING), clientHost: 'mcp-inspector.example' }];
  await renderIt();
  expect(await screen.findByText('mcp-​inspector.​example')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^mcp-inspector\.example\. Connected/)).toBeOnTheScreen();
});

// #627: the connector's `recipes` area. A server without it refuses any levels change carrying the
// key (400 invalid_areas), so without app-config `mcpRecipesArea: true` the app never shows or sends it.
describe('the Recipes area (mcpRecipesArea)', () => {
  const WITH_RECIPES: Levels = { ...WRITE_CEILING, recipes: 'read' };

  it('rules: without the flag, presets and raises leave recipes out; with it, Recipes is read within the ceiling', () => {
    for (const p of ['read_only', 'read_write_all'] as const) expect(applyPreset(p, { ...READ_ALL }, WITH_RECIPES)).not.toHaveProperty('recipes');
    expect(raisesBetween({ ...READ_ALL }, { ...READ_ALL, recipes: 'read' })).toEqual([]);
    useAppConfig.setState({ mcpRecipesArea: true });
    expect(applyPreset('read_only', { ...READ_ALL }, WITH_RECIPES).recipes).toBe('read');
    // A grant from before #627 has no recipes in its ceiling: the preset sets it to none, never above
    expect(applyPreset('read_write_all', { ...READ_ALL }, WRITE_CEILING).recipes).toBe('none');
    expect(choicesFor('recipes', WITH_RECIPES)).toEqual([
      { level: 'none', allowed: true },
      { level: 'read', allowed: true },
    ]);
    const raises = raisesBetween({ ...READ_ALL }, { ...READ_ALL, recipes: 'read' });
    expect(raises).toEqual([{ id: 'recipes', level: 'read' }]);
    expect(raiseWords(raises, 'claude.ai')).toBe('claude.ai will be able to see your recipes and the recipe library.');
  });

  it('preset matching: a recipes level the app can’t show never makes a preset look Custom; with the flag it counts', () => {
    // The server already has the area (its levels carry recipes) but this app hasn't read the flag yet
    const levels: Levels = { ...READ_ALL, recipes: 'none' };
    expect(currentOption(levels, WITH_RECIPES)).toBe('read_only');
    expect(currentOption({ ...levels, meals: 'write', weights: 'write', days_off: 'write' }, WITH_RECIPES)).toBe('read_write_all');
    // Once the app shows Recipes, Read only means recipes read too
    useAppConfig.setState({ mcpRecipesArea: true });
    expect(currentOption(levels, WITH_RECIPES)).toBe('custom');
    expect(currentOption({ ...levels, recipes: 'read' }, WITH_RECIPES)).toBe('read_only');
  });

  it('the Recipes row appears when app-config turns the flag on while Claude access is open', async () => {
    server.apps = [app('g1', { ...READ_ALL }, WITH_RECIPES)];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-advanced-g1'));
    expect(screen.queryByTestId('claude-area-recipes-read')).toBeNull();
    await act(async () => {
      useAppConfig.setState({ mcpRecipesArea: true });
    });
    expect(await screen.findByTestId('claude-area-recipes-read')).toBeOnTheScreen();
  });

  it('without the flag: no Recipes row, and a preset sends no recipes key', async () => {
    server.apps = [app('g1', { ...READ_ALL, meals: 'write' }, WRITE_CEILING)];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-advanced-g1'));
    expect(screen.getByTestId('claude-area-water-read')).toBeOnTheScreen();
    expect(screen.queryByTestId('claude-area-recipes-read')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-option-read_only'));
    await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0].body!.areas).not.toHaveProperty('recipes');
  });

  it('with the flag: the Recipes row; a grant from before it needs a reconnect, and a raise confirms in words', async () => {
    useAppConfig.setState({ mcpRecipesArea: true });
    server.recent = true;
    server.apps = [
      app('g1', { ...READ_ALL, recipes: 'none' }, WITH_RECIPES),
      app('g2', { ...READ_ALL }, WRITE_CEILING, { clientHost: 'old.example' }),
    ];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-advanced-g2'));
    expect(screen.getByTestId('claude-area-recipes-read').props.accessibilityLabel).toBe('Recipes: Read, Reconnect in Claude to allow');
    expect(screen.getByTestId('claude-area-recipes-read').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByTestId('claude-area-recipes-write')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-advanced-g1'));
    const [row] = screen.getAllByTestId('claude-area-recipes-read');
    await fireEvent.press(row);
    expect(screen.getByTestId('claude-dialog-words')).toHaveTextContent('claude.ai will be able to see your recipes and the recipe library.');
    await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect((patches()[0].body!.areas as Levels).recipes).toBe('read');
  });

  // #650: the recipe write tools. Write is offered only when app-config also says `mcpRecipes: true`
  describe('Recipes write (mcpRecipes)', () => {
    const RECIPES_WRITE: Levels = { ...WRITE_CEILING, recipes: 'write' };

    it('rules: Read is the highest until mcpRecipes; then Write within the ceiling, with its words', () => {
      useAppConfig.setState({ mcpRecipesArea: true });
      expect(choicesFor('recipes', RECIPES_WRITE)).toEqual([
        { level: 'none', allowed: true },
        { level: 'read', allowed: true },
      ]);
      expect(applyPreset('read_write_all', { ...READ_ALL }, RECIPES_WRITE).recipes).toBe('read');
      useAppConfig.setState({ mcpRecipes: true });
      expect(choicesFor('recipes', RECIPES_WRITE)).toEqual([
        { level: 'none', allowed: true },
        { level: 'read', allowed: true },
        { level: 'write', allowed: true },
      ]);
      // A ceiling of read: Write is shown, needing a reconnect
      expect(choicesFor('recipes', WITH_RECIPES)[2]).toEqual({ level: 'write', allowed: false });
      expect(applyPreset('read_write_all', { ...READ_ALL }, RECIPES_WRITE).recipes).toBe('write');
      expect(applyPreset('read_write_all', { ...READ_ALL }, WITH_RECIPES).recipes).toBe('read');
      const raises = raisesBetween({ ...READ_ALL, recipes: 'read' }, { ...READ_ALL, recipes: 'write' });
      expect(raises).toEqual([{ id: 'recipes', level: 'write' }]);
      expect(raiseWords(raises, 'claude.ai')).toBe('claude.ai will be able to add, change and delete your own recipes.');
    });

    it('mcpRecipes without the area flag still shows no Recipes row', () => {
      useAppConfig.setState({ mcpRecipes: true });
      expect(applyPreset('read_write_all', { ...READ_ALL }, RECIPES_WRITE)).not.toHaveProperty('recipes');
    });

    it('with both flags: a Write choice on the Recipes row; raising to it confirms in words and sends write', async () => {
      useAppConfig.setState({ mcpRecipesArea: true, mcpRecipes: true });
      server.recent = true;
      server.apps = [app('g1', { ...READ_ALL, recipes: 'read' }, RECIPES_WRITE)];
      await renderIt();
      await fireEvent.press(await screen.findByTestId('claude-advanced-g1'));
      await fireEvent.press(screen.getByTestId('claude-area-recipes-write'));
      expect(screen.getByTestId('claude-dialog-words')).toHaveTextContent('claude.ai will be able to add, change and delete your own recipes.');
      await fireEvent.press(screen.getByTestId('claude-dialog-ok'));
      await waitFor(() => expect(patches()).toHaveLength(1));
      expect((patches()[0].body!.areas as Levels).recipes).toBe('write');
    });
  });
});
