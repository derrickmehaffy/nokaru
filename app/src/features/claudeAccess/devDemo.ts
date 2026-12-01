/**
 * Developer options › Claude access demo (__DEV__ only): swaps the connected-apps API for an
 * in-memory fake (two sample apps), so the screen can be seen and tried while the server's
 * endpoints aren't on a local server. Memory only: no kv, no database, no outbox, no network.
 * Refuses outside __DEV__, and api.ts / DeveloperScreen require it only under __DEV__, so a
 * release bundle never contains it.
 */
import { create } from 'zustand';

import type { AccessResult, ClaudeChange, ConnectedApp, ConnectedApps, StepUp, UndoResult } from './api';
import { above, AREAS, levelOf, raisesBetween, type Levels, type Preset } from './areas';

const READ_ALL: Levels = { meals: 'read', weights: 'read', days_off: 'read', gym: 'read', checkins: 'read', steps: 'read', water: 'read', targets: 'read' };

function sampleApps(now: number): ConnectedApp[] {
  return [
    {
      id: 'demo-claude',
      clientHost: 'claude.ai',
      verified: true,
      scopes: ['read'],
      includeHealthConnect: true,
      connectedAt: new Date(now - 2 * 86_400_000).toISOString(),
      lastUsedAt: new Date(now - 2 * 3_600_000).toISOString(),
      // Consented to write in Claude; reading only for now
      areas: { ...READ_ALL, health_connect: 'read', hurt_reports: 'none' },
      ceiling: { ...READ_ALL, meals: 'write', weights: 'write', days_off: 'write', health_connect: 'read', hurt_reports: 'read' },
    },
    {
      id: 'demo-desktop',
      clientHost: 'mcp-inspector.example',
      verified: false,
      scopes: ['read'],
      includeHealthConnect: false,
      connectedAt: new Date(now - 6 * 86_400_000).toISOString(),
      lastUsedAt: null,
      // A grant from before M7: read only, and its ceiling has no write (a reconnect is needed)
      areas: { ...READ_ALL },
      ceiling: { ...READ_ALL },
    },
  ];
}

interface DemoState {
  on: boolean;
  sharing: boolean;
  apps: ConnectedApp[];
}
export const useClaudeDemo = create<DemoState>()(() => ({ on: false, sharing: true, apps: [] }));

function refuseOutsideDev(): void {
  if (!__DEV__) throw new Error('The Claude access demo exists only in development builds');
}

export function setClaudeDemo(on: boolean, now: number = Date.now()): void {
  refuseOutsideDev();
  useClaudeDemo.setState(on ? { on: true, sharing: true, apps: sampleApps(now) } : { on: false, sharing: true, apps: [] });
}

export function isClaudeDemoOn(): boolean {
  return __DEV__ && useClaudeDemo.getState().on;
}

export async function demoFetch(): Promise<ConnectedApps> {
  const s = useClaudeDemo.getState();
  return { sharing: s.sharing, apps: [...s.apps] };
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
 * The demo's PATCH, by the spec's rules: above the ceiling is reconsent_required; a raise asks for
 * step-up once (any non-empty code or password passes; "000000" or "wrong" fails), and is then
 * remembered for this demo run, as a recent sign-in would be.
 */
let steppedUp = false;
export async function demoSetAccess(
  id: string,
  body: { areas: Levels; preset?: Preset; stepUp?: StepUp; healthConnectDisclosureShown?: boolean },
): Promise<AccessResult> {
  refuseOutsideDev();
  const s = useClaudeDemo.getState();
  const app = s.apps.find((a) => a.id === id);
  if (!app || !app.areas || !app.ceiling) return { ok: false, reason: 'reconsent_required' };
  if (AREAS.some((a) => above(levelOf(body.areas, a.id), levelOf(app.ceiling!, a.id)))) return { ok: false, reason: 'reconsent_required' };
  const raises = raisesBetween(app.areas, body.areas);
  if (raises.length && !steppedUp) {
    if (!body.stepUp) return { ok: false, reason: 'step_up_required' };
    const v = 'code' in body.stepUp ? body.stepUp.code : body.stepUp.password;
    if (!v || v === '000000' || v === 'wrong') return { ok: false, reason: 'step_up_failed' };
    steppedUp = true;
  }
  const areas = { ...body.areas };
  useClaudeDemo.setState({ apps: s.apps.map((a) => (a.id === id ? { ...a, areas, includeHealthConnect: areas.health_connect === 'read' } : a)) });
  return { ok: true, areas };
}

/** Tests: forget the demo's step-up. */
export function resetDemoStepUp(): void {
  steppedUp = false;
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
