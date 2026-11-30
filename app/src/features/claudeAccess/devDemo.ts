/**
 * Developer options › Claude access demo (__DEV__ only): swaps the connected-apps API for an
 * in-memory fake (two sample apps), so the screen can be seen and tried while the server's
 * endpoints aren't on a local server. Memory only: no kv, no database, no outbox, no network.
 * Refuses outside __DEV__, and api.ts / DeveloperScreen require it only under __DEV__, so a
 * release bundle never contains it.
 */
import { create } from 'zustand';

import type { ConnectedApp, ConnectedApps } from './api';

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
    },
    {
      id: 'demo-desktop',
      clientHost: 'mcp-inspector.example',
      verified: false,
      scopes: ['read'],
      includeHealthConnect: false,
      connectedAt: new Date(now - 6 * 86_400_000).toISOString(),
      lastUsedAt: null,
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
