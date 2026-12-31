/**
 * Changes by Claude (spec §6, requirements 20 and 22): the list (newest first, 50 a page, `before`
 * paging, no entry text from the server: the app looks it up on the phone), each with Undo while
 * undoable; undo's answers in words; the app's host as plain text.
 */
import * as SecureStore from 'expo-secure-store';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import { createMemoryDb } from '@/data/db.memory';
import type { Db } from '@/data/db';
import { DbProvider } from '@/data/DbProvider';
import { dayOffs, mealEntries, savedMeals } from '@/data/schema';
import { myFoods } from '@/features/foods/schema';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ChangesScreen } from '../ChangesScreen';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { waterEntries } from '@/features/water/schema';
import { workoutSessions } from '@/features/gym/schema';
import { userRecipes } from '@/features/recipes/mine/schema';
import { eq } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { rungAt } from '@/features/gym/pushupLadder';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn() }) }));
// The pull after an undo: by default a pass that changes nothing
const mockSyncAll = jest.fn(async (..._args: unknown[]) => ({}));
jest.mock('@/data/sync', () => ({ ...jest.requireActual('@/data/sync'), syncAll: (...args: unknown[]) => mockSyncAll(...args) }));
// The profile read after a push-up surface undo
const mockRefreshAuth = jest.fn(async () => 'signedIn');
jest.mock('@/auth/state', () => ({ ...jest.requireActual('@/auth/state'), refreshAuth: () => mockRefreshAuth() }));
const secure = SecureStore as unknown as { __store: Map<string, string> };

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
type Change = { id: string; at: string; tool: string; type: string; documentId: string | null; clientId: string | null; byClient: string | null; undoable: boolean; undoneAt: string | null };
let db: Db;
let list: Change[];
let undoAnswer: { status: number; code?: string };
const calls: string[] = [];
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const change = (id: string, p: Partial<Change> = {}): Change => ({
  id,
  at: '2026-12-01T11:40:00.000Z',
  tool: 'log_meal',
  type: 'meal',
  documentId: `doc-${id}`,
  clientId: null,
  byClient: 'claude.ai',
  undoable: true,
  undoneAt: null,
  ...p,
});

beforeEach(() => {
  mockSyncAll.mockClear();
  setClock(() => NOW);
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  setServerUrl('https://api.example.test');
  useNetwork.setState({ online: true });
  useProfile.setState({ profile: { timezone: 'UTC', units: 'imperial', theme: 'dark' } as unknown as Profile });
  db = createMemoryDb();
  list = [];
  undoAnswer = { status: 200 };
  calls.length = 0;
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${url.pathname}${url.search}`);
    if (method === 'GET' && url.pathname === '/api/me/claude-changes') {
      const before = url.searchParams.get('before');
      const from = before ? list.findIndex((c) => c.id === before) + 1 : 0;
      const page = list.slice(from, from + Number(url.searchParams.get('limit')));
      const last = from + page.length < list.length ? page.at(-1)!.id : null;
      return json(200, { changes: page, nextBefore: last });
    }
    if (method === 'POST' && /\/undo$/.test(url.pathname)) {
      return undoAnswer.status === 200 ? json(200, { change: {} }) : json(undoAnswer.status, { error: { status: undoAnswer.status, details: undoAnswer.code ? { code: undoAnswer.code } : {} } });
    }
    return json(404, {});
  });
});
afterEach(() => setClock(null));

const renderIt = () =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <DbProvider db={db}>
          <ChangesScreen />
        </DbProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

/** Undo, then the confirm's Undo. */
async function undoIt(id: string) {
  await fireEvent.press(await screen.findByTestId(`claude-change-undo-${id}`));
  await fireEvent.press(await screen.findByTestId('claude-undo-confirm-ok'));
}

it("lists what Claude did with the phone's own words for the entry, when, and the app's host as plain text", async () => {
  db.insert(mealEntries)
    .values({ clientId: 'm1', documentId: 'doc-c3', updatedAt: '2026-12-01T11:40:00.000Z', eatenAt: '2026-12-01T11:40:00.000Z', localDate: '2026-12-01', slot: 'lunch', description: 'Chicken salad', source: 'ai' } as never)
    .run();
  db.insert(dayOffs).values({ clientId: 'o1', documentId: 'doc-c1', updatedAt: NOW.toString(), localDate: '2026-11-28', note: null } as never).run();
  list = [
    change('c3'),
    change('c2', { tool: 'update_meal', documentId: 'gone', undoable: false }),
    change('c1', { tool: 'mark_day_off', type: 'day_off', undoable: false, undoneAt: '2026-11-30T09:00:00.000Z', byClient: 'evil<script>.example' }),
    { bad: true } as unknown as Change,
  ];
  await renderIt();
  expect(await screen.findByTestId('claude-change-c3')).toHaveTextContent(/^Logged a meal · Chicken salad20 min ago · claude\.\u200Bai/);
  // Not on this phone: just what was done
  expect(screen.getByTestId('claude-change-c2')).toHaveTextContent(/^Edited a meal/);
  expect(screen.getByTestId('claude-change-c1')).toHaveTextContent(/Marked a day off · Nov 28.*evil<script>\.\u200Bexample.*Undone/);
  // Undo only while undoable; a malformed item is dropped
  expect(screen.getByTestId('claude-change-undo-c3')).toBeOnTheScreen();
  expect(screen.queryByTestId('claude-change-undo-c2')).toBeNull();
  expect(screen.queryByTestId('claude-change-undo-c1')).toBeNull();
  expect(screen.queryAllByTestId(/^claude-change-c/)).toHaveLength(3);
  expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50');
});

it('Undo: "Undone"; edited since: in words; a second undo: "Already undone."', async () => {
  list = [change('c3'), change('c2')];
  await renderIt();
  await undoIt('c3');
  expect(await screen.findByTestId('claude-change-note-c3')).toHaveTextContent('Undone');
  expect(screen.queryByTestId('claude-change-undo-c3')).toBeNull();
  expect(calls).toContain('POST /api/me/claude-changes/c3/undo');
  undoAnswer = { status: 409, code: 'changed_since' };
  await undoIt('c2');
  expect(await screen.findByTestId('claude-change-note-c2')).toHaveTextContent('You’ve changed this since, so it can’t be undone here.');
});

it('409 already_undone and 404 (the entry is gone) each say so; offline, Undo is disabled', async () => {
  list = [change('c4'), change('c3'), change('c2')];
  undoAnswer = { status: 409, code: 'already_undone' };
  await renderIt();
  await undoIt('c4');
  expect(await screen.findByTestId('claude-change-note-c4')).toHaveTextContent('Already undone.');
  undoAnswer = { status: 404 };
  await undoIt('c3');
  expect(await screen.findByTestId('claude-change-note-c3')).toHaveTextContent('This can’t be undone any more: the entry is gone.');
  useNetwork.setState({ online: false });
  expect(await screen.findByText('Needs a connection')).toBeOnTheScreen();
  expect(screen.getByTestId('claude-change-undo-c2').props.accessibilityState).toMatchObject({ disabled: true });
});

// Server #887 (mcp-food-tools.md §5): an expired leftover's undo is refused for good; a full cap
// can clear, so that row keeps its Undo
it('409 leftover_expired says so and drops Undo; a full cap says which and keeps Undo for a retry', async () => {
  list = [change('c4'), change('c3'), change('c2')];
  undoAnswer = { status: 409, code: 'leftover_expired' };
  await renderIt();
  await undoIt('c4');
  expect(await screen.findByTestId('claude-change-note-c4')).toHaveTextContent('That leftover has expired, so this can’t be undone.');
  expect(screen.queryByTestId('claude-change-undo-c4')).toBeNull();
  undoAnswer = { status: 400, code: 'too_many_saved_meals' };
  await undoIt('c3');
  expect(await screen.findByTestId('claude-change-note-c3')).toHaveTextContent('Your saved meals are full. Remove one, then try again.');
  expect(screen.getByTestId('claude-change-undo-c3')).toBeOnTheScreen();
  undoAnswer = { status: 400, code: 'too_many_foods' };
  await undoIt('c2');
  expect(await screen.findByTestId('claude-change-note-c2')).toHaveTextContent('My foods is full. Remove one, then try again.');
  // Room made: the retry goes through
  undoAnswer = { status: 200 };
  await undoIt('c2');
  expect(await screen.findByTestId('claude-change-note-c2')).toHaveTextContent('Undone');
  expect(screen.queryByTestId('claude-change-undo-c2')).toBeNull();
});

// QA 1 on #256: an undo deletes what Claude logged and can't itself be undone, so it asks first,
// naming the entry from the phone's own row
it('Undo asks first, naming the meal; Cancel sends nothing', async () => {
  db.insert(mealEntries)
    .values({ clientId: 'm1', documentId: 'doc-c3', updatedAt: '2026-12-01T11:40:00.000Z', eatenAt: '2026-12-01T11:40:00.000Z', localDate: '2026-12-01', slot: 'lunch', description: 'Chicken salad', source: 'ai' } as never)
    .run();
  list = [change('c3')];
  await renderIt();
  await fireEvent.press(await screen.findByTestId('claude-change-undo-c3'));
  expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the meal Claude logged\?Chicken saladThis can’t be redone\./);
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByTestId('claude-undo-confirm')).toBeNull();
  expect(calls.filter((c) => c.startsWith('POST'))).toEqual([]);
  await undoIt('c3');
  expect(await screen.findByTestId('claude-change-note-c3')).toHaveTextContent('Undone');
  expect(calls).toContain('POST /api/me/claude-changes/c3/undo');
});

it('no Undo says why: changed since (still here), entry deleted, or neither known', async () => {
  db.insert(mealEntries)
    .values({ clientId: 'm1', documentId: 'doc-e1', updatedAt: '2026-12-01T11:40:00.000Z', eatenAt: '2026-12-01T11:40:00.000Z', localDate: '2026-12-01', slot: 'lunch', description: 'Soup', source: 'ai' } as never)
    .run();
  db.insert(dayOffs).values({ clientId: 'o1', documentId: 'doc-d1', updatedAt: NOW.toString(), deletedAt: NOW.toString(), localDate: '2026-11-28', note: null } as never).run();
  list = [
    change('e1', { tool: 'update_meal', documentId: 'doc-e1', clientId: null, undoable: false }),
    change('d1', { tool: 'mark_day_off', type: 'day_off', documentId: 'doc-d1', clientId: null, undoable: false }),
    change('x1', { tool: 'log_weight', type: 'weight', documentId: 'nowhere', clientId: null, undoable: false }),
  ];
  await renderIt();
  expect(await screen.findByTestId('claude-change-note-e1')).toHaveTextContent('Changed since, so it can’t be undone here.');
  expect(screen.getByTestId('claude-change-note-d1')).toHaveTextContent('Entry deleted, so it can’t be undone here.');
  expect(screen.getByTestId('claude-change-note-x1')).toHaveTextContent('Can’t be undone any more.');
});

it('pages of 50, following nextBefore until it is null', async () => {
  list = Array.from({ length: 60 }, (_, i) => change(`c${100 - i}`));
  await renderIt();
  expect(await screen.findAllByTestId(/^claude-change-c\d+$/)).toHaveLength(50);
  await fireEvent.press(screen.getByTestId('claude-changes-more'));
  expect(await screen.findByTestId('claude-change-c41')).toBeOnTheScreen();
  expect(calls).toContain('GET /api/me/claude-changes?limit=50&before=c51');
  expect(screen.queryByTestId('claude-changes-more')).toBeNull();
});

it('empty', async () => {
  await renderIt();
  expect(await screen.findByTestId('claude-changes-empty')).toHaveTextContent('No changes by Claude in the last 30 days.');
});

describe('voice-logged gym commands (mcp-live-gym.md §8a)', () => {
  afterEach(() => useAppConfig.setState({ liveCommands: false }));
  const gymItem = (id: string, tool: string, status: 'pending' | 'applied' | 'refused' | null) =>
    change(id, { tool, type: 'gym', documentId: null, clientId: `cmd-${id}`, undoable: false, undoneAt: null, live: { sessionClientId: 'sess-1', status } } as Partial<Change>);

  it('asks for them only while the server takes live commands', async () => {
    await renderIt();
    await screen.findByTestId('claude-changes-empty');
    expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50');
    calls.length = 0;
    useAppConfig.setState({ liveCommands: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym'));
  });

  it('each says what was done and where it stands, with no Undo, no numbers and no exercise', async () => {
    useAppConfig.setState({ liveCommands: true });
    list = [
      gymItem('g4', 'log_set', 'pending'),
      gymItem('g3', 'log_set', 'applied'),
      gymItem('g2', 'do_later', 'refused'),
      gymItem('g1', 'undo_last', null),
      change('c1'),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-g4')).toHaveTextContent(/^Logged a set by voice · waiting for your phone20 min ago · claude\.​ai$/);
    expect(screen.getByTestId('claude-change-g3')).toHaveTextContent(/^Logged a set by voice · added on your phone/);
    expect(screen.getByTestId('claude-change-g2')).toHaveTextContent(/^Moved a lift to later · not added/);
    // Purged while still pending: unknown, so no suffix
    expect(screen.getByTestId('claude-change-g1')).toHaveTextContent(/^Undid a voice-logged set20 min ago/);
    for (const id of ['g4', 'g3', 'g2', 'g1']) {
      expect(screen.queryByTestId(`claude-change-undo-${id}`)).toBeNull();
      expect(screen.queryByTestId(`claude-change-note-${id}`)).toBeNull();
    }
    // The meal still has its Undo
    expect(screen.getByTestId('claude-change-undo-c1')).toBeOnTheScreen();
  });
});

describe('water logged by Claude (mcp-write.md req. 22, log_water)', () => {
  afterEach(() => useAppConfig.setState({ liveCommands: false, mcpWater: false }));
  const drink = (clientId: string, documentId: string, amountMl: number, deletedAt: string | null = null) =>
    db
      .insert(waterEntries)
      .values({ clientId, documentId, updatedAt: '2026-12-01T11:40:00.000Z', deletedAt, loggedAt: '2026-12-01T11:40:00.000Z', localDate: '2026-12-01', amountMl, source: 'manual', timeZone: 'UTC' })
      .run();
  const waterItem = (id: string, p: Partial<Change> = {}) => change(id, { tool: 'log_water', type: 'water', ...p });

  it('asks for them only while the server says its connector logs water, beside gym in one include', async () => {
    useAppConfig.setState({ mcpWater: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=water'));
    calls.length = 0;
    useAppConfig.setState({ liveCommands: true, mcpWater: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym%2Cwater'));
  });

  it("each shows the phone's own amount in the profile's unit, with Undo while undoable", async () => {
    useAppConfig.setState({ mcpWater: true });
    drink('w-1', 'doc-w2', 500);
    drink('w-2', 'doc-w1', 250, NOW.toString());
    list = [waterItem('w3', { documentId: 'not-here' }), waterItem('w2'), waterItem('w1', { undoable: false })];
    await renderIt();
    expect(await screen.findByTestId('claude-change-w2')).toHaveTextContent(/^Logged water · 17 fl oz20 min ago · claude\.​aiUndo$/);
    expect(screen.getByTestId('claude-change-undo-w2')).toBeOnTheScreen();
    // Not on this phone yet: just what was done, still undoable
    expect(screen.getByTestId('claude-change-w3')).toHaveTextContent(/^Logged water20 min ago/);
    // Deleted since on the phone: no Undo, and says why
    expect(screen.queryByTestId('claude-change-undo-w1')).toBeNull();
    expect(screen.getByTestId('claude-change-note-w1')).toHaveTextContent('Entry deleted, so it can’t be undone here.');
  });

  it('metric shows ml; Undo asks first, naming the amount, then undoes', async () => {
    useAppConfig.setState({ mcpWater: true });
    useProfile.setState({ profile: { timezone: 'UTC', units: 'metric', theme: 'dark' } as unknown as Profile });
    drink('w-1', 'doc-w2', 500);
    list = [waterItem('w2')];
    await renderIt();
    expect(await screen.findByTestId('claude-change-w2')).toHaveTextContent(/^Logged water · 500 ml/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-w2'));
    expect(await screen.findByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the water Claude logged\?500 ml/);
    await fireEvent.press(screen.getByTestId('claude-undo-confirm-ok'));
    expect(await screen.findByTestId('claude-change-note-w2')).toHaveTextContent('Undone');
    expect(calls).toContain('POST /api/me/claude-changes/w2/undo');
  });
});

describe('your own recipes (mcp-recipes.md §4)', () => {
  afterEach(() => useAppConfig.setState({ liveCommands: false, mcpRecipes: false }));
  const recipe = (clientId: string, documentId: string, title: string, deletedAt: string | null = null) =>
    db.insert(userRecipes)
      .values({ clientId, documentId, updatedAt: '2026-12-01T11:40:00.000Z', deletedAt, title, summary: null, ingredients: [], steps: [], servings: 2, prepMinutes: 10, tags: [] } as never)
      .run();

  it('asks for them only while the server has recipe writes, alongside gym', async () => {
    useAppConfig.setState({ mcpRecipes: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=recipes'));
    calls.length = 0;
    useAppConfig.setState({ liveCommands: true, mcpRecipes: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym%2Crecipes'));
  });

  it('each names the recipe from the phone, and Undo asks in its own words', async () => {
    useAppConfig.setState({ mcpRecipes: true });
    recipe('r1', 'doc-r1', 'Lentil soup');
    recipe('r2', 'doc-r2', 'Oat bars');
    recipe('r3', 'doc-r3', 'Bean chili', NOW.toString());
    list = [
      change('r1', { tool: 'create_recipe', type: 'recipe' }),
      change('r2', { tool: 'update_recipe', type: 'recipe' }),
      change('r3', { tool: 'delete_recipe', type: 'recipe' }),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-r1')).toHaveTextContent(/^Added a recipe/);
    expect(screen.getByTestId('claude-change-r1')).toHaveTextContent(/Lentil soup/);
    expect(screen.getByTestId('claude-change-r2')).toHaveTextContent(/^Edited a recipe/);
    expect(screen.getByTestId('claude-change-r3')).toHaveTextContent(/^Deleted a recipe/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-r1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the recipe Claude added\?Lentil soup/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByTestId('claude-change-undo-r2'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Put the recipe back as it was\?Oat bars/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await undoIt('r3');
    expect(await screen.findByTestId('claude-change-note-r3')).toHaveTextContent('Undone');
    expect(calls).toContain('POST /api/me/claude-changes/r3/undo');
  });

  it('a deleted recipe\'s Undo asks to bring it back, by name (QA 2 mutation on #662)', async () => {
    recipe('r8', 'doc-r8', 'Bean chili', NOW.toString());
    list = [change('r8', { tool: 'delete_recipe', type: 'recipe', documentId: 'doc-r8' })];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-change-undo-r8'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/^Bring back the recipe Claude deleted\?Bean chiliThis can’t be redone\./);
    expect(screen.getByTestId('claude-undo-confirm')).not.toHaveTextContent(/Undo this change\?/);
  });

  it('no Undo: a deleted recipe says changed since for delete_recipe, entry deleted for an edit', async () => {
    recipe('r4', 'doc-r4', 'Soup', NOW.toString());
    list = [
      change('r4', { tool: 'delete_recipe', type: 'recipe', documentId: 'doc-r4', undoable: false }),
      change('r5', { tool: 'update_recipe', type: 'recipe', documentId: 'doc-r4', undoable: false }),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-note-r4')).toHaveTextContent('Changed since, so it can’t be undone here.');
    expect(screen.getByTestId('claude-change-note-r5')).toHaveTextContent('Entry deleted, so it can’t be undone here.');
  });

  it('after an edit is undone, the row pulls and names the recipe as it is now (QA 2 on #662)', async () => {
    useAppConfig.setState({ mcpRecipes: true });
    recipe('r6', 'doc-r6', 'Spicy oat bars');
    mockSyncAll.mockImplementationOnce(async () => {
      // The pull lands after the undo's own render, bringing the recipe back as it was before Claude's edit
      await new Promise((r) => setTimeout(r, 20));
      db.update(userRecipes).set({ title: 'Oat bars' } as never).where(eq(userRecipes.clientId, 'r6')).run();
      return {};
    });
    list = [change('r6', { tool: 'update_recipe', type: 'recipe', documentId: 'doc-r6' })];
    await renderIt();
    expect(await screen.findByTestId('claude-change-r6')).toHaveTextContent(/^Edited a recipe · Spicy oat bars/);
    await undoIt('r6');
    expect(await screen.findByTestId('claude-change-note-r6')).toHaveTextContent('Undone');
    await waitFor(() => expect(screen.getByTestId('claude-change-r6')).toHaveTextContent(/^Edited a recipe · Oat bars/));
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
  });

  it('no pull when the undo did not happen', async () => {
    undoAnswer = { status: 409, code: 'changed_since' };
    list = [change('r7', { tool: 'update_recipe', type: 'recipe' })];
    await renderIt();
    await undoIt('r7');
    expect(await screen.findByTestId('claude-change-note-r7')).toBeOnTheScreen();
    expect(mockSyncAll).not.toHaveBeenCalled();
  });
});

describe('usuals and My foods (mcp-food-tools.md §5)', () => {
  afterEach(() => useAppConfig.setState({ claudeFoodChanges: false, liveCommands: false }));

  it('asks for them only while the server lists them, beside gym in one include', async () => {
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
    calls.length = 0;
    useAppConfig.setState({ claudeFoodChanges: true, liveCommands: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym%2Csaved_meals%2Cmy_foods'));
  });

  it('each names the usual or the food from the phone, and Undo asks in its own words', async () => {
    useAppConfig.setState({ claudeFoodChanges: true });
    db.insert(savedMeals).values({ clientId: 's1', documentId: 'doc-s1', updatedAt: '2026-12-01T11:40:00.000Z', name: 'Oat bowl', description: 'Oats and berries', items: [], calories: 300, proteinG: 10, kind: 'usual' } as never).run();
    db.insert(myFoods).values({ clientId: 'f1', documentId: 'doc-f1', updatedAt: '2026-12-01T11:40:00.000Z', name: 'Seed crackers', servingSize: '4 crackers', kcalPerServing: 120, proteinPerServing: 3, source: 'manual' } as never).run();
    db.insert(myFoods).values({ clientId: 'f2', documentId: 'doc-f2', updatedAt: '2026-12-01T11:40:00.000Z', deletedAt: NOW.toString(), name: 'Bean dip', servingSize: '2 tbsp', kcalPerServing: 60, proteinPerServing: 3, source: 'manual' } as never).run();
    list = [
      change('s1', { tool: 'save_usual', type: 'saved_meal' }),
      change('f1', { tool: 'update_food', type: 'my_food' }),
      change('f2', { tool: 'delete_food', type: 'my_food' }),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-s1')).toHaveTextContent(/^Saved a usual/);
    expect(screen.getByTestId('claude-change-s1')).toHaveTextContent(/Oat bowl/);
    expect(screen.getByTestId('claude-change-f1')).toHaveTextContent(/^Edited a food in My foods/);
    expect(screen.getByTestId('claude-change-f1')).toHaveTextContent(/Seed crackers/);
    expect(screen.getByTestId('claude-change-f2')).toHaveTextContent(/^Deleted a food from My foods/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-s1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the usual Claude saved\?Oat bowl/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByTestId('claude-change-undo-f2'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Bring back the food Claude deleted\?Bean dip/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await undoIt('f1');
    expect(await screen.findByTestId('claude-change-note-f1')).toHaveTextContent('Undone');
  });

  it('a usual or food not on this phone reads as no entry, never as a day off', async () => {
    db.insert(dayOffs).values({ clientId: 'doc-x', documentId: 'doc-x', updatedAt: NOW.toString(), localDate: '2026-11-28', note: null } as never).run();
    list = [change('x', { tool: 'update_usual', type: 'saved_meal', documentId: 'doc-x' }), change('y', { tool: 'create_food', type: 'my_food', documentId: 'doc-x' })];
    await renderIt();
    expect(await screen.findByTestId('claude-change-x')).toHaveTextContent(/^Edited a usual/);
    expect(screen.getByTestId('claude-change-x')).not.toHaveTextContent(/Nov 28/);
    expect(screen.getByTestId('claude-change-y')).not.toHaveTextContent(/Nov 28/);
  });
});

describe('food preferences (mcp-food-profile.md §4, §5)', () => {
  afterEach(() => useAppConfig.setState({ foodProfileConnector: false, claudeFoodChanges: false }));

  it('asks for them only while the server offers the area', async () => {
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
    calls.length = 0;
    useAppConfig.setState({ foodProfileConnector: true, claudeFoodChanges: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=saved_meals%2Cmy_foods%2Cfood_profile'));
  });

  it('names the question, never the answer, and Undo asks in its own words', async () => {
    useAppConfig.setState({ foodProfileConnector: true });
    list = [
      change('p1', { tool: 'update_food_profile', type: 'food_profile', documentId: null, clientId: null, foodProfile: { question: 'spice' } } as never),
      change('p2', { tool: 'update_food_profile', type: 'food_profile', documentId: null, clientId: null, foodProfile: { question: 'someLaterQuestion' } } as never),
      change('p3', { tool: 'update_food_profile', type: 'food_profile', documentId: null, clientId: null, foodProfile: { question: 'toString' } } as never),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p1')).toHaveTextContent(/^Changed a food preferences answer/);
    expect(screen.getByTestId('claude-change-p1')).toHaveTextContent(/Spice/);
    // A question the app doesn't know names nothing, never its key
    expect(screen.getByTestId('claude-change-p2')).toHaveTextContent(/^Changed a food preferences answer/);
    expect(screen.getByTestId('claude-change-p2')).not.toHaveTextContent(/someLaterQuestion/);
    // An inherited name is never read as a question (QA 2)
    expect(screen.getByTestId('claude-change-p3')).not.toHaveTextContent(/function|native code/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-p1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Put your answer back as it was\?Spice/);
  });
});

describe('the weight goal (mcp-set-goal.md §4)', () => {
  beforeEach(() => mockRefreshAuth.mockClear());
  afterEach(() => useAppConfig.setState({ goalConnector: false, foodProfileConnector: false }));

  it('asks for goal changes only while the server offers the area', async () => {
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
    calls.length = 0;
    useAppConfig.setState({ goalConnector: true, foodProfileConnector: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=food_profile%2Cgoal'));
  });

  it('reads "Changed your weight goal", asks in its own words, and reads the profile again after Undo', async () => {
    useAppConfig.setState({ goalConnector: true });
    list = [change('g1', { tool: 'set_goal', type: 'goal', documentId: null, clientId: null } as never)];
    await renderIt();
    expect(await screen.findByTestId('claude-change-g1')).toHaveTextContent(/^Changed your weight goal/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-g1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Put your weight goal back as it was\?/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await undoIt('g1');
    expect(await screen.findByTestId('claude-change-note-g1')).toHaveTextContent('Undone');
    await waitFor(() => expect(mockRefreshAuth).toHaveBeenCalled());
    expect(mockSyncAll).not.toHaveBeenCalled();
  });
});

describe('planned breaks (mcp-plan-break.md §4)', () => {
  afterEach(() => useAppConfig.setState({ breakWrites: false }));
  const brk = (id: string, action: 'add' | 'end' | 'cancel', fromDate: string, toDate: string) =>
    change(id, { tool: 'plan_break', type: 'pause', documentId: 'doc-' + id, clientId: null, pause: { action, fromDate, toDate } } as never);

  it('asks for break changes only while the server announces breakWrites', async () => {
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
    calls.length = 0;
    useAppConfig.setState({ breakWrites: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=pauses'));
  });

  it('each action in its own words with its dates, and Undo asks in its own words', async () => {
    useAppConfig.setState({ breakWrites: true });
    list = [brk('b1', 'add', '2026-03-16', '2026-03-22'), brk('b2', 'end', '2026-03-16', '2026-03-19'), brk('b3', 'cancel', '2026-04-01', '2026-04-05')];
    await renderIt();
    expect(await screen.findByTestId('claude-change-b1')).toHaveTextContent(/^Planned a break/);
    expect(screen.getByTestId('claude-change-b1')).toHaveTextContent(/Mar 16 – Mar 22/);
    expect(screen.getByTestId('claude-change-b2')).toHaveTextContent(/^Ended a break early/);
    expect(screen.getByTestId('claude-change-b2')).toHaveTextContent(/now ends Mar 19/);
    expect(screen.getByTestId('claude-change-b3')).toHaveTextContent(/^Cancelled a break/);
    await fireEvent.press(screen.getByTestId('claude-change-undo-b3'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Bring back the break Claude cancelled\?/);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByTestId('claude-change-undo-b1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the break Claude planned\?/);
  });

  it.each([
    ['pause_overlap', 'That would overlap another break.'],
    ['too_many_pauses', 'You already have 5 breaks planned.'],
    ['pause_too_far_back', 'That break is now too far back to bring back.'],
  ])('an Undo the rules now refuse (%s) says why plainly', async (code, line) => {
    useAppConfig.setState({ breakWrites: true });
    undoAnswer = { status: 409, code };
    list = [brk('b4', 'cancel', '2026-03-01', '2026-03-03')];
    await renderIt();
    await undoIt('b4');
    expect(await screen.findByTestId('claude-change-note-b4')).toHaveTextContent(line);
  });
});

describe('the push-up surface (profile.md, pushupRung)', () => {
  beforeEach(() => {
    mockRefreshAuth.mockClear();
    Storage.removeItemSync('gym.pushupRung');
  });
  afterEach(() => useAppConfig.setState({ liveCommands: false, mcpRecipes: false, pushupRung: false }));

  it('asks for them only while the server has the push-up rung, alongside gym and recipes', async () => {
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
    calls.length = 0;
    useAppConfig.setState({ pushupRung: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=pushup_rung'));
    calls.length = 0;
    useAppConfig.setState({ liveCommands: true, mcpRecipes: true, pushupRung: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym%2Crecipes%2Cpushup_rung'));
  });

  it('names the surface as it is on the phone, and Undo asks in its own words', async () => {
    Storage.setItemSync('gym.pushupRung', 'bench');
    list = [{ ...change('p1', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: 'profile-doc' }), pushupRung: { from: 'floor', to: 'bench' } } as Change];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p1')).toHaveTextContent(/^Changed your push-up surface · /);
    expect(screen.getByTestId('claude-change-p1')).toHaveTextContent(new RegExp(rungAt('bench').name));
    await fireEvent.press(screen.getByTestId('claude-change-undo-p1'));
    expect(screen.getByTestId('claude-undo-confirm')).toHaveTextContent(/^Put your push-up surface back as it was\?/);
    expect(screen.getByTestId('claude-undo-confirm')).not.toHaveTextContent(/Undo this change\?/);
  });

  it("names the surface Claude set, not the phone's since (QA 1 on #712); an unknown value falls back to the phone's", async () => {
    Storage.setItemSync('gym.pushupRung', 'bench');
    list = [
      { ...change('p4', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: 'profile-doc', undoable: false }), pushupRung: { from: 'counter', to: 'desk' } } as Change,
      { ...change('p5', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: 'profile-doc' }), pushupRung: { from: null, to: 'trampoline' } } as Change,
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p4')).toHaveTextContent(new RegExp(`^Changed your push-up surface · ${rungAt('desk').name}`));
    expect(screen.getByTestId('claude-change-p4')).not.toHaveTextContent(new RegExp(rungAt('bench').name));
    expect(screen.getByTestId('claude-change-p5')).toHaveTextContent(new RegExp(`^Changed your push-up surface · ${rungAt('bench').name}`));
  });

  it("Claude's first choice (from: null) still names the surface Claude set (QA 1 on #720, M5)", async () => {
    Storage.setItemSync('gym.pushupRung', 'bench');
    list = [{ ...change('p6', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: 'profile-doc' }), pushupRung: { from: null, to: 'desk' } } as Change];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p6')).toHaveTextContent(new RegExp(`^Changed your push-up surface · ${rungAt('desk').name}`));
  });

  it('after an undo, reads the profile again (not a table pull) and names the surface as it is now', async () => {
    Storage.setItemSync('gym.pushupRung', 'floor');
    mockRefreshAuth.mockImplementationOnce(async () => {
      Storage.setItemSync('gym.pushupRung', 'knees');
      return 'signedIn';
    });
    list = [change('p2', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: null })];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p2')).toHaveTextContent(new RegExp(rungAt('floor').name));
    await undoIt('p2');
    expect(await screen.findByTestId('claude-change-note-p2')).toHaveTextContent('Undone');
    await waitFor(() => expect(screen.getByTestId('claude-change-p2')).toHaveTextContent(new RegExp(rungAt('knees').name)));
    expect(mockRefreshAuth).toHaveBeenCalledTimes(1);
    expect(mockSyncAll).not.toHaveBeenCalled();
  });

  it('no refresh when the undo did not happen', async () => {
    undoAnswer = { status: 409, code: 'changed_since' };
    list = [change('p3', { tool: 'set_pushup_rung', type: 'pushup_rung', documentId: null })];
    await renderIt();
    await undoIt('p3');
    expect(await screen.findByTestId('claude-change-note-p3')).toBeOnTheScreen();
    expect(mockRefreshAuth).not.toHaveBeenCalled();
  });
});

describe('past-session set edits (mcp-past-sets.md §4; Security on #826)', () => {
  afterEach(() => useAppConfig.setState({ liveCommands: false, pastSetChanges: false }));
  const ws = (exerciseId: string, setIndex: number, o: Record<string, unknown> = {}) => ({
    exerciseId,
    setIndex,
    warmup: false,
    weight: 100,
    unit: 'lb',
    reps: 10,
    done: true,
    ...o,
  });
  const session = (documentId: string, sets: unknown[], deletedAt: string | null = null) =>
    db
      .insert(workoutSessions)
      .values({
        clientId: `c-${documentId}`,
        documentId,
        updatedAt: '2026-12-01T11:40:00.000Z',
        deletedAt,
        localDate: '2026-11-28',
        startedAt: '2026-11-28T18:00:00.000Z',
        endedAt: '2026-11-28T18:50:00.000Z',
        sequenceNo: 7,
        planWeek: 3,
        sets,
        cardio: [],
      } as never)
      .run();
  const item = (id: string, tool: string, pastSet: unknown, p: Partial<Change> = {}) =>
    ({ ...change(id, { tool, type: 'workout_set', documentId: 'doc-s1', clientId: 'call-1', ...p }), pastSet }) as unknown as Change;

  it('asks for them only while the server lists them, beside gym in one include', async () => {
    useAppConfig.setState({ pastSetChanges: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=workout_sets'));
    calls.length = 0;
    useAppConfig.setState({ liveCommands: true, pastSetChanges: true });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50&include=gym%2Cworkout_sets'));
    calls.length = 0;
    useAppConfig.setState({ liveCommands: false, pastSetChanges: false });
    await renderIt();
    await waitFor(() => expect(calls[0]).toBe('GET /api/me/claude-changes?limit=50'));
  });

  it("each names the lift, the set and the day from the phone's copy of the session, found by its documentId only", async () => {
    useAppConfig.setState({ pastSetChanges: true });
    // Leg press: a warm-up (0), then working sets 1..3 (shifted by one warm-up); chest press as the dumbbell bench
    session('doc-s1', [
      ws('leg-press', 0, { warmup: true }),
      ws('leg-press', 1),
      ws('leg-press', 2),
      ws('leg-press', 3),
      ws('chest-press', 1, { swapId: 'db-bench' }),
    ]);
    list = [
      item('p1', 'update_past_set', { action: 'update', exerciseId: 'leg-press', setIndex: 2, warmup: false }),
      item('p2', 'add_past_set', { action: 'add', exerciseId: 'chest-press', setIndex: 1, warmup: false }),
      item('p3', 'remove_past_set', { action: 'remove', exerciseId: 'leg-press', setIndex: 4, warmup: false }),
      item('p4', 'update_past_set', { action: 'update', exerciseId: 'leg-press', setIndex: 0, warmup: true }),
      // Written before the server kept which set: the day only
      item('p5', 'update_past_set', null),
      // A session this phone doesn't have: the tool's line only
      item('p6', 'add_past_set', null, { documentId: 'not-here' }),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p1')).toHaveTextContent(/^Edited a set in a past workout · Leg press, set 2 · Nov 28/);
    // The set as stored now: the swap's name
    expect(screen.getByTestId('claude-change-p2')).toHaveTextContent(/^Added a set to a past workout · Dumbbell .*, set 1 · Nov 28/);
    // A removed set isn't there any more: no number
    expect(screen.getByTestId('claude-change-p3')).toHaveTextContent(/^Removed a set from a past workout · Leg press · Nov 28/);
    expect(screen.getByTestId('claude-change-p4')).toHaveTextContent(/^Edited a set in a past workout · Leg press, warm-up · Nov 28/);
    expect(screen.getByTestId('claude-change-p5')).toHaveTextContent(/^Edited a set in a past workout · Nov 28/);
    expect(screen.getByTestId('claude-change-p6')).toHaveTextContent(/^Added a set to a past workout20 min ago/);
    // The call's clientId (call-1) never stands in for the session's
    expect(screen.getByTestId('claude-change-undo-p1')).toBeOnTheScreen();
  });

  it('Undo asks in its own words, naming the set, then undoes and pulls the session back', async () => {
    useAppConfig.setState({ pastSetChanges: true });
    session('doc-s1', [ws('leg-press', 1), ws('leg-press', 2)]);
    list = [item('p1', 'add_past_set', { action: 'add', exerciseId: 'leg-press', setIndex: 2, warmup: false })];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-change-undo-p1'));
    expect(await screen.findByTestId('claude-undo-confirm')).toHaveTextContent(/Remove the set Claude added\?Leg press, set 2 · Nov 28/);
    await fireEvent.press(screen.getByTestId('claude-undo-confirm-ok'));
    expect(await screen.findByTestId('claude-change-note-p1')).toHaveTextContent('Undone');
    expect(calls).toContain('POST /api/me/claude-changes/p1/undo');
    // Through normal sync: the server wrote the sets back, the phone pulls them
    await waitFor(() => expect(mockSyncAll).toHaveBeenCalled());
  });

  it("the other confirms, and no Undo says why: edited since, or the workout deleted", async () => {
    useAppConfig.setState({ pastSetChanges: true });
    session('doc-s1', [ws('leg-press', 1)]);
    session('doc-gone', [ws('leg-press', 1)], NOW.toString());
    list = [
      item('p1', 'update_past_set', { action: 'update', exerciseId: 'leg-press', setIndex: 1, warmup: false }),
      item('p2', 'remove_past_set', { action: 'remove', exerciseId: 'leg-press', setIndex: 2, warmup: false }),
      item('p3', 'update_past_set', { action: 'update', exerciseId: 'leg-press', setIndex: 1, warmup: false }, { undoable: false }),
      item('p4', 'update_past_set', { action: 'update', exerciseId: 'leg-press', setIndex: 1, warmup: false }, { undoable: false, documentId: 'doc-gone' }),
    ];
    await renderIt();
    await fireEvent.press(await screen.findByTestId('claude-change-undo-p1'));
    expect(await screen.findByTestId('claude-undo-confirm')).toHaveTextContent(/^Put the set back as it was\?/);
    await fireEvent.press(screen.getByText('Cancel'));
    await fireEvent.press(screen.getByTestId('claude-change-undo-p2'));
    expect(await screen.findByTestId('claude-undo-confirm')).toHaveTextContent(/^Bring back the set Claude removed\?/);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(screen.getByTestId('claude-change-note-p3')).toHaveTextContent('Changed since, so it can’t be undone here.');
    expect(screen.getByTestId('claude-change-note-p4')).toHaveTextContent('Entry deleted, so it can’t be undone here.');
  });

  it('a lift changed or added (§7c, pastLift): the library names and the day; an id that isn’t a Nokaru lift is never shown', async () => {
    useAppConfig.setState({ pastSetChanges: true });
    session('doc-s1', [ws('leg-press', 1), ws('barbell-bench-press', 0)]);
    list = [
      item('l1', 'change_past_lift', null, { pastLift: { action: 'change', from: 'db-bench', to: 'barbell-bench-press' } } as Partial<Change>),
      item('l2', 'add_past_lift', null, { pastLift: { action: 'add', from: null, to: 'chest-dip' } } as Partial<Change>),
      item('l3', 'change_past_lift', null, { pastLift: { action: 'change', from: 'evil<id>', to: 'also-not-a-lift' } } as Partial<Change>),
    ];
    await renderIt();
    expect(await screen.findByTestId('claude-change-l1')).toHaveTextContent(/^Changed a lift in a past workout · [^·]+ → [^·]+ · Nov 28/);
    expect(screen.getByTestId('claude-change-l2')).toHaveTextContent(/^Added a lift to a past workout · [^·→]+ · Nov 28/);
    // Neither id is a Nokaru lift: the day only, never the stored text
    expect(screen.getByTestId('claude-change-l3')).toHaveTextContent(/^Changed a lift in a past workout · Nov 28/);
    expect(screen.queryByText(/evil|also-not-a-lift/)).toBeNull();
    await fireEvent.press(screen.getByTestId('claude-change-undo-l1'));
    expect(await screen.findByTestId('claude-undo-confirm')).toHaveTextContent(/^Put the lift back as it was\?/);
  });

  it('a malformed pastSet reads as none: the row stays, with the day only', async () => {
    useAppConfig.setState({ pastSetChanges: true });
    session('doc-s1', [ws('leg-press', 1)]);
    list = [item('p1', 'update_past_set', { action: 'drop-table', exerciseId: 'leg-press', setIndex: 1, warmup: false })];
    await renderIt();
    expect(await screen.findByTestId('claude-change-p1')).toHaveTextContent(/^Edited a set in a past workout · Nov 28/);
  });
});
