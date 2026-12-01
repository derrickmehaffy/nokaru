/**
 * Developer options › Claude access demo (__DEV__ only): swaps the connected-apps API for an
 * in-memory fake (two sample apps), so the screen can be seen and tried while the server's
 * endpoints aren't on a local server. Memory only: no kv, no database, no outbox, no network.
 * Refuses outside __DEV__, and api.ts / DeveloperScreen require it only under __DEV__, so a
 * release bundle never contains it.
 */
import { create } from 'zustand';

import type { AccessResult, ConnectedApp, ConnectedApps, StepUp } from './api';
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
    const v = 'totp' in body.stepUp ? body.stepUp.totp : body.stepUp.password;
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
