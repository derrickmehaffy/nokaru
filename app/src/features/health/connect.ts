/**
 * Connecting Health Connect (steps read only) and the connection's state for the screens.
 *
 * The connection is device-only (healthState.ts): `connectedAt` is set when READ_STEPS is granted
 * and is never sent anywhere. Health Connect's own answer (installed? permission still held?) is
 * read when a screen mounts and whenever the app returns to the foreground, because the user can
 * revoke the permission in Health Connect at any time. A revoked permission keeps the stored days.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import { nowIso } from '@/data/clock';
import type { Db } from '@/data/db';
import { syncAll } from '@/data/sync';
import { deviceTimeZone } from '@/setup/profile';
import { hfmt } from './copy';
import { hasStepsPermission, hcStatus, requestStepsPermission, type HcStatus } from './hc';
import { readHealthState, setHealthState, useHealthState } from './healthState';
import { activeConnectedAt, currentUserId } from './connection';
import { readStepsBeforeSync } from './readSteps';

export { activeConnectedAt, canReadSteps } from './connection';

export type ConnectionKind = 'checking' | 'unavailable' | 'needsUpdate' | 'notConnected' | 'connected' | 'revoked';

export interface Probe {
  status: HcStatus;
  granted: boolean;
}

/** What the screens show, from the stored connection and Health Connect's answer (null: not asked yet). */
export function connectionKind(connectedAt: string | null, probe: Probe | null): ConnectionKind {
  if (!probe) return connectedAt ? 'checking' : 'notConnected';
  if (probe.status === 'unavailable') return 'unavailable';
  if (probe.status === 'needsUpdate') return 'needsUpdate';
  if (!connectedAt) return 'notConnected';
  return probe.granted ? 'connected' : 'revoked';
}

/** Asks Health Connect whether it is here and whether READ_STEPS is still held. Never throws. */
export async function probeHealthConnect(): Promise<Probe> {
  const status = await hcStatus();
  const granted = status === 'available' ? await hasStepsPermission() : false;
  return { status, granted };
}

export type ConnectResult = 'granted' | 'denied' | 'unavailable' | 'needsUpdate';

/**
 * Checks hcStatus, then shows Health Connect's permission sheet for steps read. A grant stores
 * `connectedAt` on this device; a new connection reads its first 30 days on the next sync, so
 * `lastSyncAt` starts empty. A refusal stores nothing.
 */
export async function connectSteps(): Promise<ConnectResult> {
  const userId = currentUserId();
  // Only a signed-in account can connect: the connection is stored as that account's
  if (!userId) return 'denied';
  const status = await hcStatus();
  if (status !== 'available') return status;
  if (!(await requestStepsPermission())) return 'denied';
  setHealthState({ connectedAt: nowIso(), lastSyncAt: null, userId });
  return 'granted';
}

/** The stored connection plus Health Connect's live answer, re-read on foreground. */
export function useHealthConnection(opts: { probe?: 'always' | 'whenConnected' } = {}) {
  const probeMode = opts.probe ?? 'always';
  const stored = useHealthState();
  // Another account's connection on this phone is no connection at all
  const state = { ...stored, connectedAt: activeConnectedAt() };
  const [probe, setProbe] = useState<Probe | null>(null);
  const shouldProbe = probeMode === 'always' || state.connectedAt !== null;

  const refresh = useCallback(async () => {
    if (!shouldProbe) return;
    const p = await probeHealthConnect();
    setProbe(p);
  }, [shouldProbe]);

  useEffect(() => {
    if (!shouldProbe) return;
    let live = true;
    const read = () =>
      void probeHealthConnect()
        .then((p) => live && setProbe(p))
        .catch(() => undefined);
    read();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [shouldProbe, state.connectedAt]);

  return { ...state, probe, kind: connectionKind(state.connectedAt, shouldProbe ? probe : null), refresh };
}

/** "2:14 PM" on this phone's clock (narrow spaces become plain ones). */
export function syncTimeLabel(iso: string, tz: string = deviceTimeZone()): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })
    .format(new Date(iso))
    .replace(/\s/g, ' ');
}

/** The connection in one line: Settings' row and the Health Connect card. */
export function connectionLine(kind: ConnectionKind, lastSyncAt: string | null): string {
  if (kind === 'connected' || (kind === 'checking' && lastSyncAt)) {
    return lastSyncAt ? hfmt('health.connected', { time: syncTimeLabel(lastSyncAt) }) : hfmt('health.connected.never');
  }
  if (kind === 'checking') return hfmt('health.connected.never');
  if (kind === 'revoked') return hfmt('health.revoked.short');
  return hfmt('health.notConnected');
}

/** Sync now (Settings, and right after connecting): reads steps from Health Connect, then sends and pulls everything. */
export async function syncNow(db: Db): Promise<void> {
  await readStepsBeforeSync(db);
  try {
    await syncAll(db, apiFetch, { onForbidden: handleForbidden });
  } catch (e) {
    console.warn('health: sync now failed', e);
  }
}

/** Marks the Samsung Health priority ask as shown (it is asked once). */
export function markPriorityHintSeen(): void {
  if (!readHealthState().priorityHintSeen) setHealthState({ priorityHintSeen: true });
}
