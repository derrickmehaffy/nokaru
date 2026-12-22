/**
 * One connector, the app side (docs/contracts/mcp-one-connector.md §3, §6): every row comes from the
 * server's area table; a lower applies at once and a raise first shows its area's line; a Gym raise
 * carries gymLineShown; presets never touch the health areas and stop Gym at read; the PATCH sends
 * only what changes; a gym-connector grant can only be disconnected; a server from before the one
 * connector shows the levels without controls; the access history pages.
 */
import * as SecureStore from 'expo-secure-store';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { setClock } from '@/data/clock';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import {
  changedAreas,
  choicesFor,
  currentOption,
  lineFor,
  parseAreaTable,
  presetLevels,
  raisesBetween,
  unknownAreas,
  type AreaRow,
  type Levels,
} from '../areas';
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
const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockDims.value }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));
const secure = SecureStore as unknown as { __store: Map<string, string> };

/** A sample table in the server's shape: sample lines, not the server's own. */
const TABLE: AreaRow[] = [
  { id: 'meals', label: 'Meals', highest: 'write', presetHighest: 'write', health: false, readLine: 'See your meals.', writeLine: 'Log meals, and change or delete them.' },
  { id: 'weights', label: 'Weights', highest: 'write', presetHighest: 'write', health: false, readLine: 'See your weigh-ins.', writeLine: 'Log weigh-ins.' },
  { id: 'gym', label: 'Gym', highest: 'write', presetHighest: 'read', health: false, readLine: 'See your gym sessions and workouts.', writeLine: 'Log sets in your open workout, and see whether you’re working out right now.' },
  { id: 'steps', label: 'Steps', highest: 'read', presetHighest: 'read', health: false, readLine: 'See your steps.', writeLine: null },
  { id: 'health_connect', label: 'Health Connect', highest: 'read', presetHighest: 'none', health: true, readLine: 'See numbers from Health Connect.', writeLine: null },
  { id: 'hurt_reports', label: 'Hurt reports', highest: 'read', presetHighest: 'none', health: true, readLine: 'See when something hurt in a session.', writeLine: null },
];
const START: Levels = { meals: 'read', weights: 'read', gym: 'read', steps: 'read', health_connect: 'none', hurt_reports: 'none' };

describe('the rules (areas.ts)', () => {
  it('reads the server table: drops a malformed or repeated row, holds presetHighest to highest, and has no write line at read', () => {
    const t = parseAreaTable([
      ...TABLE,
      { id: 'meals', label: 'Again', highest: 'read', presetHighest: 'read', health: false, readLine: 'x', writeLine: null },
      { id: 'bad', label: 'Bad', highest: 'admin', presetHighest: 'read', health: false, readLine: 'x', writeLine: null },
      { id: 'odd', label: 'Odd', highest: 'read', presetHighest: 'write', health: false, readLine: 'See odd.', writeLine: 'Change odd.' },
      'not a row',
    ])!;
    expect(t.map((a) => a.id)).toEqual(['meals', 'weights', 'gym', 'steps', 'health_connect', 'hurt_reports', 'odd']);
    expect(t.find((a) => a.id === 'meals')!.label).toBe('Meals');
    expect(t.find((a) => a.id === 'odd')).toMatchObject({ presetHighest: 'read', writeLine: null });
    expect(parseAreaTable(undefined)).toBeNull();
    expect(parseAreaTable({ meals: 'read' })).toBeNull();
    expect(parseAreaTable([])).toEqual([]);
  });

  it("an area's toggle goes up to its highest", () => {
    expect(choicesFor(TABLE[0])).toEqual(['none', 'read', 'write']);
    expect(choicesFor(TABLE[3])).toEqual(['none', 'read']);
  });

  it('presets: read only sets read, read & write all sets presetHighest (Gym read); health areas never change', () => {
    const cur: Levels = { ...START, meals: 'write', gym: 'none', health_connect: 'read' };
    expect(presetLevels('read_only', TABLE, cur)).toEqual({ ...START, health_connect: 'read' });
    expect(presetLevels('read_write_all', TABLE, cur)).toEqual({ ...START, meals: 'write', weights: 'write', gym: 'read', health_connect: 'read' });
    // Gym at write stays capped: read & write all lowers it to read rather than keep presence on
    expect(presetLevels('read_write_all', TABLE, { ...START, gym: 'write' }).gym).toBe('read');
  });

  it('no preset raises an area whose presetHighest is none, such as My foods (mcp-food-tools.md §1)', () => {
    const FOODS: AreaRow = { id: 'foods', label: 'My foods', highest: 'write', presetHighest: 'none', health: false, readLine: 'See your foods.', writeLine: 'Add and change your foods.' };
    const table = [...TABLE, FOODS];
    expect(presetLevels('read_only', table, START).foods).toBe('none');
    expect(presetLevels('read_write_all', table, START).foods).toBe('none');
    // Set by hand, it's a custom choice: neither preset matches
    expect(currentOption({ ...presetLevels('read_only', table, START), foods: 'read' }, table)).toBe('custom');
  });

  it('the current option matches a preset exactly, else custom', () => {
    expect(currentOption(START, TABLE)).toBe('read_only');
    expect(currentOption({ ...START, health_connect: 'read' }, TABLE)).toBe('read_only');
    expect(currentOption({ ...START, meals: 'write', weights: 'write' }, TABLE)).toBe('read_write_all');
    expect(currentOption({ ...START, meals: 'write' }, TABLE)).toBe('custom');
    expect(currentOption({ ...START, gym: 'write', meals: 'write', weights: 'write' }, TABLE)).toBe('custom');
    // A table with nothing above read: both presets are the same, called read only
    expect(currentOption({ steps: 'read' }, [TABLE[3]])).toBe('read_only');
  });

  it('only what changes is sent, and the raises come in table order with their lines', () => {
    const next: Levels = { ...START, meals: 'write', gym: 'none', steps: 'read' };
    expect(changedAreas(START, next, TABLE)).toEqual({ meals: 'write', gym: 'none' });
    expect(raisesBetween(START, { ...START, gym: 'write', meals: 'write' }, TABLE).map((r) => [r.row.id, r.level])).toEqual([
      ['meals', 'write'],
      ['gym', 'write'],
    ]);
    expect(lineFor(TABLE[2], 'write')).toBe('Log sets in your open workout, and see whether you’re working out right now.');
    expect(lineFor(TABLE[2], 'read')).toBe('See your gym sessions and workouts.');
    expect(lineFor(TABLE[3], 'write')).toBe('See your steps.');
    expect(lineFor(TABLE[3], 'none')).toBeNull();
  });

  it('areas the table doesn’t list are shown as they are, unless off', () => {
    expect(unknownAreas({ ...START, foods: 'read', body: 'none' }, TABLE)).toEqual(['foods']);
  });
});

// --- the screen, against a fake server that follows the contract --------------------------------
type App = Record<string, unknown>;
type Call = { method: string; path: string; search: string; body: Record<string, unknown> | undefined };
let server: { apps: App[]; table: AreaRow[] | undefined; history: Record<string, unknown>[]; pageAt: number; next: (string | number | null)[]; status: number | null; calls: Call[] };
const RANK = { none: 0, read: 1, write: 2 } as const;
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code?: string) => json(status, { error: { status, ...(code ? { details: { code } } : {}) } });
const app = (id: string, areas: Levels, p: Partial<App> = {}): App => ({
  id,
  clientHost: 'claude.ai',
  verified: true,
  scopes: ['nokaru.read', 'nokaru.write'],
  includeHealthConnect: false,
  connectedAt: '2026-11-28T10:00:00.000Z',
  lastUsedAt: null,
  areas,
  connector: 'main',
  stopsAt: null,
  // Still answered for 1.8 apps: this app must never send or depend on it
  ceiling: { meals: 'write', gym: 'read' },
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
  server = { apps: [], table: TABLE, history: [], pageAt: 0, next: [null], status: null, calls: [] };
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    server.calls.push({ method, path: url.pathname, search: url.search, body });
    if (method === 'GET' && url.pathname === '/api/me/connected-apps') return json(200, { sharing: true, apps: server.apps, ...(server.table ? { areaTable: server.table } : {}) });
    const hist = /^\/api\/me\/connected-apps\/([^/]+)\/access-history$/.exec(url.pathname);
    if (method === 'GET' && hist) {
      if (server.status) return err(server.status);
      const at = server.pageAt++;
      return json(200, { history: at === 0 ? server.history : [{ at: '2026-11-01T09:00:00.000Z', area: 'meals', from: 'none', to: 'read', reason: 'app' }], nextBefore: server.next[at] ?? null });
    }
    const one = /^\/api\/me\/connected-apps\/([^/]+)$/.exec(url.pathname);
    if (method === 'PATCH' && one) {
      if (server.status) return err(server.status, server.status === 400 ? 'invalid_areas' : undefined);
      const a = server.apps.find((x) => x.id === one[1])!;
      const cur = a.areas as Levels;
      const table = server.table!;
      let next: Levels = { ...cur };
      if (body!.preset === 'read_only' || body!.preset === 'read_write_all') {
        for (const r of table) if (!r.health) next[r.id] = body!.preset === 'read_only' ? (RANK[r.presetHighest] < RANK.read ? r.presetHighest : 'read') : r.presetHighest;
      }
      for (const [k, l] of Object.entries((body!.areas ?? {}) as Levels)) {
        const r = table.find((x) => x.id === k);
        if (!r || RANK[l] > RANK[r.highest]) return err(400, 'invalid_areas');
        next = { ...next, [k]: l };
      }
      if (RANK[next.gym ?? 'none'] > RANK[cur.gym ?? 'none'] && body!.gymLineShown !== true) return err(400, 'gym_line_required');
      if ('stepUp' in body! || 'healthConnectDisclosureShown' in body! || 'ceiling' in body!) return err(400, 'unexpected');
      a.areas = next;
      return json(200, { id: a.id, areas: next, ceiling: {} });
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
const patches = () => server.calls.filter((c) => c.method === 'PATCH').map((c) => c.body);
const checked = (id: string) => screen.getByTestId(id).props.accessibilityState.checked as boolean;

describe('Settings › Claude access, one connector', () => {
  it('builds every row from the server table, with its lines, the health areas under their own heading, and no step-up or ceiling', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    const areas = await screen.findByTestId('claude-areas-g1');
    expect(within(areas).getByText('Meals')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-area-meals-read-line')).toHaveTextContent('Read: See your meals.', { exact: false });
    expect(screen.getByTestId('claude-area-meals-write-line')).toHaveTextContent('Write: Log meals, and change or delete them.', { exact: false });
    expect(screen.getByTestId('claude-area-gym-write-line')).toHaveTextContent(/see whether you’re working out right now/);
    expect(screen.queryByTestId('claude-area-steps-write-line')).toBeNull();
    expect(screen.queryByTestId('claude-area-steps-write')).toBeNull();
    expect(screen.getByRole('header', { name: 'Health' })).toBeOnTheScreen();
    expect(checked('claude-area-health_connect-none')).toBe(true);
    expect(screen.getByTestId('claude-intro')).toHaveTextContent(/applies at once, with no reconnecting/);
    expect(screen.queryByText(/Reconnect in Claude/)).toBeNull();
    expect(screen.queryByText(/Confirm it’s you/)).toBeNull();
    expect(checked('claude-option-read_only')).toBe(true);
  });

  it('a lower applies at once and sends only that area', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-area-meals-none'));
    await waitFor(() => expect(patches()).toEqual([{ areas: { meals: 'none' } }]));
    expect(screen.queryByTestId('claude-raise-confirm')).toBeNull();
    await waitFor(() => expect(checked('claude-area-meals-none')).toBe(true));
    expect(screen.getByTestId('claude-access-note')).toHaveTextContent('Saved', { exact: false });
  });

  it('a raise shows its line first; Cancel sends nothing, Allow sends only that area', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-area-meals-write'));
    const confirm = await screen.findByTestId('claude-raise-confirm');
    expect(within(confirm).getByText('Allow claude.ai to:')).toBeOnTheScreen();
    expect(screen.getByTestId('claude-raise-meals')).toHaveTextContent('Meals: Write', { exact: false });
    expect(screen.getByTestId('claude-raise-meals')).toHaveTextContent('Log meals, and change or delete them.', { exact: false });
    // One Cancel for TalkBack: the backdrop is hidden from it (QA 2 on #762), though a tap on it still cancels
    const backdrop = screen.getByTestId('claude-raise-backdrop', { includeHiddenElements: true });
    expect(backdrop.props).toMatchObject({ accessible: false, importantForAccessibility: 'no' });
    expect(backdrop.props.accessibilityLabel).toBeUndefined();
    expect(within(confirm).getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(patches()).toEqual([]);
    await fireEvent.press(screen.getByTestId('claude-area-meals-write'));
    await fireEvent.press(await screen.findByTestId('claude-raise-backdrop', { includeHiddenElements: true }));
    await waitFor(() => expect(screen.queryByTestId('claude-raise-confirm')).toBeNull());
    expect(patches()).toEqual([]);
    await fireEvent.press(screen.getByTestId('claude-area-meals-write'));
    await fireEvent.press(await screen.findByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()).toEqual([{ areas: { meals: 'write' } }]));
    await waitFor(() => expect(checked('claude-area-meals-write')).toBe(true));
  });

  it('a Gym raise shows the Gym line and carries gymLineShown; other raises never do', async () => {
    server.apps = [app('g1', { ...START, gym: 'none' })];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-area-gym-read'));
    expect(await screen.findByTestId('claude-raise-gym')).toHaveTextContent('See your gym sessions and workouts.', { exact: false });
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()).toEqual([{ areas: { gym: 'read' }, gymLineShown: true }]));
    await waitFor(() => expect(checked('claude-area-gym-read')).toBe(true));
    // Write: the presence line
    await fireEvent.press(screen.getByTestId('claude-area-gym-write'));
    expect(await screen.findByTestId('claude-raise-gym')).toHaveTextContent('see whether you’re working out right now', { exact: false });
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()[1]).toEqual({ areas: { gym: 'write' }, gymLineShown: true }));
    // Lowering Gym needs nothing
    await fireEvent.press(screen.getByTestId('claude-area-gym-none'));
    await waitFor(() => expect(patches()[2]).toEqual({ areas: { gym: 'none' } }));
  });

  it('a health area is an ordinary toggle, raised with its own line (the disclosure)', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-area-health_connect-read'));
    expect(await screen.findByTestId('claude-raise-health_connect')).toHaveTextContent('See numbers from Health Connect.', { exact: false });
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()).toEqual([{ areas: { health_connect: 'read' } }]));
  });

  it('"Read & write all" confirms its raises (Gym to read, with its line), sends the preset and the changed areas, never the health areas', async () => {
    server.apps = [app('g1', { ...START, gym: 'none', health_connect: 'read' })];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-option-read_write_all'));
    const confirm = await screen.findByTestId('claude-raise-confirm');
    expect(within(confirm).queryByTestId('claude-raise-health_connect')).toBeNull();
    expect(screen.getByTestId('claude-raise-gym')).toHaveTextContent('Gym: Read', { exact: false });
    expect(screen.getByTestId('claude-raise-weights')).toHaveTextContent('Weights: Write', { exact: false });
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() =>
      expect(patches()).toEqual([{ areas: { meals: 'write', weights: 'write', gym: 'read' }, preset: 'read_write_all', gymLineShown: true }]),
    );
    await waitFor(() => expect(checked('claude-option-read_write_all')).toBe(true));
    expect(checked('claude-area-health_connect-read')).toBe(true);
  });

  it('"Read only" from write only lowers: no confirm, no gymLineShown', async () => {
    server.apps = [app('g1', { ...START, meals: 'write', weights: 'write', gym: 'write' })];
    await renderIt();
    await waitFor(() => expect(screen.getByTestId('claude-option-custom')).toBeOnTheScreen());
    await fireEvent.press(screen.getByTestId('claude-option-read_only'));
    await waitFor(() => expect(patches()).toEqual([{ areas: { meals: 'read', weights: 'read', gym: 'read' }, preset: 'read_only' }]));
    expect(screen.queryByTestId('claude-raise-confirm')).toBeNull();
  });

  it('My foods (mcp-food-tools.md §1): asked for with include=foods, off by default, never raised by a preset, raised only by hand', async () => {
    const FOODS: AreaRow = { id: 'foods', label: 'My foods', highest: 'write', presetHighest: 'none', health: false, readLine: 'See your foods.', writeLine: 'Add and change your foods.' };
    server.table = [...TABLE, FOODS];
    server.apps = [app('g1', START)];
    await renderIt();
    expect(await screen.findByTestId('claude-area-foods')).toBeOnTheScreen();
    expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/api/me/connected-apps', search: '?include=foods' });
    expect(checked('claude-area-foods-none')).toBe(true);
    await fireEvent.press(screen.getByTestId('claude-option-read_write_all'));
    const confirm = await screen.findByTestId('claude-raise-confirm');
    expect(within(confirm).queryByTestId('claude-raise-foods')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.areas).not.toHaveProperty('foods');
    await waitFor(() => expect(checked('claude-option-read_write_all')).toBe(true));
    expect(checked('claude-area-foods-none')).toBe(true);
    await fireEvent.press(screen.getByTestId('claude-area-foods-read'));
    expect(screen.getByTestId('claude-raise-foods')).toHaveTextContent('See your foods.', { exact: false });
    await fireEvent.press(await screen.findByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches().at(-1)).toEqual({ areas: { foods: 'read' } }));
    expect(server.calls.filter((c) => c.method === 'PATCH').every((c) => c.search === '?include=foods')).toBe(true);
    await waitFor(() => expect(checked('claude-area-foods-read')).toBe(true));
    // Set by hand, the levels no longer match a preset
    expect(checked('claude-option-read_write_all')).toBe(false);
  });

  it('Food preferences (mcp-food-profile.md §1): asked for only with foodProfileConnector, a health area no preset touches', async () => {
    const FOOD_PROFILE: AreaRow = { id: 'food_profile', label: 'Food preferences', highest: 'write', presetHighest: 'none', health: true, readLine: 'See your food questions’ answers.', writeLine: 'Update your food questions’ answers.' };
    server.apps = [app('g1', START)];
    await renderIt();
    await waitFor(() => expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/api/me/connected-apps', search: '?include=foods' }));
    server.calls.length = 0;
    useAppConfig.setState({ foodProfileConnector: true });
    server.table = [...TABLE, FOOD_PROFILE];
    await renderIt();
    expect(await screen.findByTestId('claude-area-food_profile')).toBeOnTheScreen();
    expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/api/me/connected-apps', search: '?include=foods,food_profile' });
    expect(checked('claude-area-food_profile-none')).toBe(true);
    await fireEvent.press(screen.getByTestId('claude-area-food_profile-read'));
    await fireEvent.press(await screen.findByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches().at(-1)).toEqual({ areas: { food_profile: 'read' } }));
    expect(server.calls.filter((c) => c.method === 'PATCH').every((c) => c.search === '?include=foods,food_profile')).toBe(true);
    useAppConfig.setState({ foodProfileConnector: false });
  });

  it('Weight goal (mcp-set-goal.md §1): asked for only with goalConnector, a health area no preset touches', async () => {
    const GOAL: AreaRow = { id: 'goal', label: 'Weight goal', highest: 'write', presetHighest: 'none', health: true, readLine: 'Change your weight goal, after asking you.', writeLine: 'Change your weight goal, after asking you.' };
    useAppConfig.setState({ goalConnector: true });
    server.table = [...TABLE, GOAL];
    server.apps = [app('g1', START)];
    await renderIt();
    expect(await screen.findByTestId('claude-area-goal')).toBeOnTheScreen();
    expect(server.calls[0]).toMatchObject({ method: 'GET', path: '/api/me/connected-apps', search: '?include=foods,goal' });
    expect(checked('claude-area-goal-none')).toBe(true);
    // None or write only (§1): no Read choice
    expect(screen.queryByTestId('claude-area-goal-read')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-option-read_write_all'));
    const confirm = await screen.findByTestId('claude-raise-confirm');
    expect(within(confirm).queryByTestId('claude-raise-goal')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.areas).not.toHaveProperty('goal');
    await fireEvent.press(screen.getByTestId('claude-area-goal-write'));
    expect(screen.getByTestId('claude-raise-goal')).toHaveTextContent('Change your weight goal, after asking you.', { exact: false });
    await fireEvent.press(await screen.findByTestId('claude-raise-allow'));
    await waitFor(() => expect(patches().at(-1)).toEqual({ areas: { goal: 'write' } }));
    expect(server.calls.filter((c) => c.method === 'PATCH').every((c) => c.search === '?include=foods,goal')).toBe(true);
    useAppConfig.setState({ goalConnector: false });
  });

  it('a new area in the server table gets its toggle, off, with no app release', async () => {
    server.table = [...TABLE, { id: 'sleep', label: 'Sleep', highest: 'read', presetHighest: 'read', health: false, readLine: 'See your sleep.', writeLine: null }];
    server.apps = [app('g1', START)];
    await renderIt();
    expect(await screen.findByTestId('claude-area-sleep')).toBeOnTheScreen();
    expect(checked('claude-area-sleep-none')).toBe(true);
    expect(screen.getByTestId('claude-area-sleep-read-line')).toHaveTextContent('Read: See your sleep.', { exact: false });
  });

  it('a gym-connector grant shows its stop date and only Disconnect; without a date, the plain line', async () => {
    server.apps = [
      app('gym1', { gym: 'write' }, { connector: 'gym', stopsAt: '2027-01-15T12:00:00.000Z' }),
      app('gym2', { gym: 'write' }, { connector: 'gym', stopsAt: null }),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-gym-grant-gym1')).toHaveTextContent('This connection stops on Jan 15. Your main Claude connection can log sets once Gym changes are on.', { exact: false });
    expect(screen.getByTestId('claude-gym-grant-gym2')).toHaveTextContent('This is the old gym connection.', { exact: false });
    expect(screen.queryByTestId('claude-areas-gym1')).toBeNull();
    expect(screen.queryByTestId('claude-history-gym1')).toBeNull();
    // Each card says which it is (QA 2 on #762), on screen and to TalkBack
    expect(screen.getAllByText('claude.\u200bai · gym connector (closing)')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Disconnect claude.ai · gym connector (closing)' })).toHaveLength(2);
    expect(screen.getAllByLabelText(/^claude\.ai · gym connector \(closing\)\. Connected/)).toHaveLength(2);
    // ...and the confirm names it too
    await fireEvent.press(screen.getAllByRole('button', { name: 'Disconnect claude.ai · gym connector (closing)' })[0]);
    expect(await screen.findByText('Disconnect claude.ai · gym connector (closing)?')).toBeOnTheScreen();
  });

  it('a server from before the one connector: the levels, with no controls, and a line saying why', async () => {
    server.table = undefined;
    server.apps = [app('g1', START)];
    await renderIt();
    expect(await screen.findByTestId('claude-levels-g1')).toHaveTextContent(/meals: Read/);
    expect(screen.queryByTestId('claude-areas-g1')).toBeNull();
    expect(screen.queryByTestId('claude-option-read_only')).toBeNull();
    expect(screen.getByTestId('claude-intro')).toHaveTextContent('To change it here, your Nokaru server needs an update.', { exact: false });
  });

  it('offline: the toggles are disabled and say why', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    await screen.findByTestId('claude-areas-g1');
    await act(async () => useNetwork.setState({ online: false }));
    expect(screen.getByTestId('claude-area-meals-write').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('Needs a connection to change')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('claude-area-meals-write'));
    expect(screen.queryByTestId('claude-raise-confirm')).toBeNull();
  });

  it('a refused change says so and changes nothing', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    server.status = 429;
    await fireEvent.press(await screen.findByTestId('claude-area-meals-none'));
    expect(await screen.findByTestId('claude-access-note')).toHaveTextContent('Too many tries. Try again later.', { exact: false });
    expect(checked('claude-area-meals-read')).toBe(true);
    server.status = 400;
    await fireEvent.press(screen.getByTestId('claude-area-meals-none'));
    await waitFor(() => expect(screen.getByTestId('claude-access-note')).toHaveTextContent('That didn’t go through. Try again.', { exact: false }));
    expect(checked('claude-area-meals-read')).toBe(true);
  });

  it('the access history opens on a tap, names areas from the table, marks migration and cutoff rows, and pages', async () => {
    server.apps = [app('g1', { ...START, gym: 'none' })];
    server.history = [
      { at: '2026-11-29T09:00:00.000Z', area: 'meals', from: 'read', to: 'write', reason: 'app' },
      { at: '2026-11-20T09:00:00.000Z', area: 'gym', from: 'read', to: 'none', reason: 'migration' },
      { at: '2026-11-19T09:00:00.000Z', area: 'gym', from: 'write', to: 'none', reason: 'cutoff' },
      { at: '2026-11-18T09:00:00.000Z', area: 'mystery', from: 'none', to: 'read', reason: 'something-new' },
      { at: 'x', area: 'bad', from: 'nope', to: 'read', reason: 'app' },
    ];
    server.next = [42, null];
    await renderIt();
    const toggle = await screen.findByTestId('claude-history-toggle-g1');
    expect(server.calls.some((c) => c.path.endsWith('/access-history'))).toBe(false);
    await fireEvent.press(toggle);
    expect(await screen.findByTestId('claude-history-row-0')).toHaveTextContent('Meals: Read → Write', { exact: false });
    expect(screen.getByTestId('claude-history-row-1')).toHaveTextContent('Gym: Read → Off', { exact: false });
    expect(screen.getByTestId('claude-history-row-1')).toHaveTextContent('Lowered at migration', { exact: false });
    expect(screen.getByTestId('claude-history-row-2')).toHaveTextContent('Stopped at the cutoff', { exact: false });
    // An area the table doesn't name, and a reason this app doesn't know: a plain row
    expect(screen.getByTestId('claude-history-row-3')).toHaveTextContent('mystery: Off → Read', { exact: false });
    expect(screen.queryByTestId('claude-history-row-4')).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-history-more-g1'));
    expect(await screen.findByTestId('claude-history-row-4')).toHaveTextContent('Meals: Off → Read', { exact: false });
    const pages = server.calls.filter((c) => c.path.endsWith('/access-history'));
    expect(new URLSearchParams(pages[1].search).get('before')).toBe('42');
    expect(screen.queryByTestId('claude-history-more-g1')).toBeNull();
  });

  it('the access history says when it can’t load, and tries again', async () => {
    server.apps = [app('g1', START)];
    server.status = 503;
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-history-toggle-g1'));
    expect(await screen.findByText(/Can’t load the access history right now/)).toBeOnTheScreen();
    server.status = null;
    server.history = [{ at: '2026-11-29T09:00:00.000Z', area: 'meals', from: 'read', to: 'write', reason: 'app' }];
    await fireEvent.press(screen.getByText(/Try again/));
    expect(await screen.findByTestId('claude-history-row-0')).toHaveTextContent('Meals: Read → Write', { exact: false });
  });

  it('every toggle sits under its name, so a long name keeps the full width at large text', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    for (const id of ['hurt_reports', 'steps', 'meals']) {
      const row = (await screen.findByTestId(`claude-area-${id}`)).children[0] as unknown as { props: { style: unknown } };
      const style = [row.props.style].flat(3).reduce((acc: Record<string, unknown>, x: unknown) => ({ ...acc, ...(x as object) }), {});
      expect(style.flexDirection ?? 'column').toBe('column');
    }
  });

  it('every control has a 48 dp target and is spoken with its area and level', async () => {
    server.apps = [app('g1', START)];
    await renderIt();
    const seg = await screen.findByTestId('claude-area-gym-write');
    expect(seg.props.accessibilityLabel).toBe('Gym: Write');
    for (const id of ['claude-area-gym-write', 'claude-option-read_only', 'claude-history-toggle-g1']) {
      const style = [screen.getByTestId(id).props.style].flat(3).reduce((a: Record<string, unknown>, s: unknown) => ({ ...a, ...(s as object) }), {});
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }
  });
});
