/**
 * Developer options › Claude access demo (__DEV__ only): swaps the connected-apps API for an
 * in-memory fake (two sample apps), so the screen can be seen and tried while the server's
 * endpoints aren't on a local server. Memory only: no kv, no database, no outbox, no network.
 * Refuses outside __DEV__, and api.ts / DeveloperScreen require it only under __DEV__, so a
 * release bundle never contains it.
 */
import { create } from 'zustand';

import type { AccessChange, AccessResult, ClaudeChange, ConnectedApp, ConnectedApps, UndoResult } from './api';
import { above, GYM, levelOf, presetLevels, type AreaRow, type Levels, type Preset } from './areas';

/** A sample area table in the server's shape (mcp-one-connector.md §3): sample lines, not the server's. */
export const DEMO_TABLE: AreaRow[] = [
  { id: 'meals', label: 'Meals', highest: 'write', presetHighest: 'write', health: false, readLine: 'See your meals.', writeLine: 'Log meals, and change or delete them.' },
  { id: 'weights', label: 'Weights', highest: 'write', presetHighest: 'write', health: false, readLine: 'See your weigh-ins.', writeLine: 'Log weigh-ins.' },
  { id: 'days_off', label: 'Days off', highest: 'write', presetHighest: 'write', health: false, readLine: 'See your days off.', writeLine: 'Mark days off.' },
  {
    id: 'gym',
    label: 'Gym',
    highest: 'write',
    presetHighest: 'read',
    health: false,
    readLine: 'See your gyms, gym sessions, workouts and push-up surface.',
    writeLine: 'Log sets in your open workout, and see whether you’re working out right now.',
  },
  { id: 'steps', label: 'Steps', highest: 'read', presetHighest: 'read', health: false, readLine: 'See your steps.', writeLine: null },
  { id: 'targets', label: 'Targets', highest: 'read', presetHighest: 'read', health: false, readLine: 'See your targets.', writeLine: null },
  { id: 'health_connect', label: 'Health Connect', highest: 'read', presetHighest: 'none', health: true, readLine: 'See numbers from Health Connect.', writeLine: null },
  { id: 'hurt_reports', label: 'Hurt reports', highest: 'read', presetHighest: 'none', health: true, readLine: 'See when something hurt in a session.', writeLine: null },
];

const START: Levels = { meals: 'read', weights: 'read', days_off: 'read', gym: 'read', steps: 'read', targets: 'read', health_connect: 'none', hurt_reports: 'none' };

function sampleApps(now: number): ConnectedApp[] {
  return [
    {
      id: 'demo-claude',
      clientHost: 'claude.ai',
      verified: true,
      scopes: ['nokaru.read', 'nokaru.write'],
      includeHealthConnect: false,
      connectedAt: new Date(now - 2 * 86_400_000).toISOString(),
      lastUsedAt: new Date(now - 2 * 3_600_000).toISOString(),
      // A grant lowered at migration: Gym off, the rest at the starting levels
      areas: { ...START, gym: 'none' },
      connector: 'main',
      stopsAt: null,
    },
    {
      id: 'demo-gym',
      // Its own host, so the two rows are easy to tell apart in the demo
      clientHost: 'mcp-inspector.example',
      verified: true,
      scopes: ['gym'],
      includeHealthConnect: false,
      connectedAt: new Date(now - 20 * 86_400_000).toISOString(),
      lastUsedAt: null,
      // The old gym connector: it can only be disconnected, and stops on its date
      areas: { gym: 'write' },
      connector: 'gym',
      stopsAt: new Date(now + 30 * 86_400_000).toISOString(),
    },
  ];
}

interface DemoState {
  on: boolean;
  sharing: boolean;
  apps: ConnectedApp[];
  history: Record<string, AccessChange[]>;
}
export const useClaudeDemo = create<DemoState>()(() => ({ on: false, sharing: true, apps: [], history: {} }));

function refuseOutsideDev(): void {
  if (!__DEV__) throw new Error('The Claude access demo exists only in development builds');
}

export function setClaudeDemo(on: boolean, now: number = Date.now()): void {
  refuseOutsideDev();
  useClaudeDemo.setState(
    on
      ? { on: true, sharing: true, apps: sampleApps(now), history: { 'demo-claude': [{ at: new Date(now - 86_400_000).toISOString(), area: 'gym', from: 'read', to: 'none', reason: 'migration' }] } }
      : { on: false, sharing: true, apps: [], history: {} },
  );
}

export function isClaudeDemoOn(): boolean {
  return __DEV__ && useClaudeDemo.getState().on;
}

export async function demoFetch(): Promise<ConnectedApps> {
  const s = useClaudeDemo.getState();
  return { sharing: s.sharing, apps: [...s.apps], areaTable: DEMO_TABLE };
}

export async function demoSetSharing(enabled: boolean): Promise<{ sharing: boolean; revoked: number }> {
  const revoked = enabled ? 0 : useClaudeDemo.getState().apps.length;
  useClaudeDemo.setState((s) => ({ sharing: enabled, apps: enabled ? s.apps : [] }));
  return { sharing: enabled, revoked };
}

export async function demoDisconnect(id: string): Promise<void> {
  useClaudeDemo.setState((s) => ({ apps: s.apps.filter((a) => a.id !== id) }));
}

export async function demoDisconnectAll(): Promise<{ revoked: number }> {
  const revoked = useClaudeDemo.getState().apps.length;
  useClaudeDemo.setState({ apps: [] });
  return { revoked };
}

/**
 * The demo's PATCH, by the contract's rules: `areas` is a merge; an unknown area or a level above
 * its highest is invalid_areas; a Gym raise without `gymLineShown` is gym_line_required; each
 * change is a history row.
 */
export async function demoSetAccess(id: string, body: { areas?: Levels; preset?: Preset; gymLineShown?: true }): Promise<AccessResult> {
  refuseOutsideDev();
  const s = useClaudeDemo.getState();
  const app = s.apps.find((a) => a.id === id);
  if (!app || !app.areas || app.connector !== 'main') return { ok: false, reason: 'invalid_areas' };
  const merged: Levels = { ...(body.preset ? presetLevels(body.preset, DEMO_TABLE, app.areas) : app.areas), ...body.areas };
  for (const [k, l] of Object.entries(body.areas ?? {})) {
    const row = DEMO_TABLE.find((a) => a.id === k);
    if (!row || above(l, row.highest)) return { ok: false, reason: 'invalid_areas' };
  }
  if (above(levelOf(merged, GYM), levelOf(app.areas, GYM)) && !body.gymLineShown) return { ok: false, reason: 'gym_line_required' };
  const at = new Date().toISOString();
  const rows: AccessChange[] = DEMO_TABLE.filter((a) => levelOf(merged, a.id) !== levelOf(app.areas!, a.id)).map((a) => ({
    at,
    area: a.id,
    from: levelOf(app.areas!, a.id),
    to: levelOf(merged, a.id),
    reason: 'app',
  }));
  useClaudeDemo.setState({
    apps: s.apps.map((a) => (a.id === id ? { ...a, areas: merged, includeHealthConnect: merged.health_connect === 'read' } : a)),
    history: { ...s.history, [id]: [...rows, ...(s.history[id] ?? [])] },
  });
  return { ok: true, areas: merged };
}

/** The demo's access history: newest first, one page. */
export async function demoHistory(id: string, before?: string): Promise<{ history: AccessChange[]; nextBefore: string | null }> {
  refuseOutsideDev();
  return { history: before ? [] : [...(useClaudeDemo.getState().history[id] ?? [])], nextBefore: null };
}

/** The demo's changes by Claude: a logged meal (undoable), an edited one changed since, and a day off already undone. */
let demoList: ClaudeChange[] | null = null;
function changes(): ClaudeChange[] {
  const now = Date.now();
  demoList ??= [
    { id: 'c3', at: new Date(now - 20 * 60_000).toISOString(), tool: 'log_meal', type: 'meal', documentId: 'd1', clientId: null, byClient: 'claude.ai', undoable: true, undoneAt: null },
    { id: 'c2', at: new Date(now - 26 * 3_600_000).toISOString(), tool: 'update_meal', type: 'meal', documentId: 'd2', clientId: null, byClient: 'claude.ai', undoable: false, undoneAt: null },
    { id: 'c1', at: new Date(now - 3 * 86_400_000).toISOString(), tool: 'mark_day_off', type: 'day_off', documentId: 'd3', clientId: null, byClient: 'claude.ai', undoable: false, undoneAt: new Date(now - 2 * 86_400_000).toISOString() },
  ];
  return demoList;
}
export async function demoChanges(before?: string): Promise<{ changes: ClaudeChange[]; nextBefore: string | null }> {
  refuseOutsideDev();
  return { changes: before ? [] : [...changes()], nextBefore: null };
}
export async function demoUndo(id: string): Promise<UndoResult> {
  refuseOutsideDev();
  const c = changes().find((x) => x.id === id);
  if (!c) return 'already';
  if (!c.undoable) return c.undoneAt ? 'already' : 'changed_since';
  demoList = changes().map((x) => (x.id === id ? { ...x, undoable: false, undoneAt: new Date().toISOString() } : x));
  return 'undone';
}
