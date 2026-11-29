/**
 * Runs syncAll (flush, then pull every entity) when:
 *  - the app comes to the foreground (and once on mount if already active);
 *  - connectivity is regained (expo-network; a native module → needs a dev-client rebuild);
 *  - 500 ms after the last enqueue (debounced);
 *  - every 5 min while foregrounded;
 *  - the session becomes syncable again: `expired` true→false (re-login) or
 *    `role` becomes 'Member' (so the queue flushes right after sign-in/approval).
 * syncAll is single-flight and gated on session.role === 'Member', so extra
 * triggers are cheap. All listeners and timers are removed on unmount.
 */
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { addNetworkStateListener, type NetworkState } from 'expo-network';

import { apiFetch } from '../api/client';
import { useSession } from '../state/session';
import type { Db } from './db';
import { onEnqueued } from './outbox';
import { syncAll, type Api, type SyncOptions } from './sync';

export const ENQUEUE_DEBOUNCE_MS = 500;
export const FOREGROUND_INTERVAL_MS = 5 * 60_000;

const isOnline = (s: NetworkState) => s.isConnected === true && s.isInternetReachable !== false;

export function useSyncTriggers(db: Db, opts: SyncOptions & { api?: Api } = {}): void {
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    let disposed = false;
    const run = () => {
      if (disposed) return;
      const { api = apiFetch, ...syncOpts } = optsRef.current;
      syncAll(db, api, syncOpts).catch((e: unknown) => console.warn('sync failed', e));
    };

    let interval: ReturnType<typeof setInterval> | null = null;
    const startInterval = () => {
      interval ??= setInterval(run, FOREGROUND_INTERVAL_MS);
    };
    const stopInterval = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };

    if (AppState.currentState === 'active') {
      startInterval();
      run();
    }
    const appSub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        startInterval();
        run();
      } else {
        stopInterval();
      }
    });

    let wasOnline: boolean | null = null;
    const netSub = addNetworkStateListener((state) => {
      const online = isOnline(state);
      if (online && wasOnline === false) run();
      wasOnline = online;
    });

    let debounce: ReturnType<typeof setTimeout> | null = null;
    const offEnqueued = onEnqueued(() => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        run();
      }, ENQUEUE_DEBOUNCE_MS);
    });

    const offSession = useSession.subscribe((state, prev) => {
      const relogged = prev.expired && !state.expired;
      const becameMember = state.role === 'Member' && prev.role !== 'Member';
      if (relogged || becameMember) run();
    });

    return () => {
      disposed = true;
      offSession();
      appSub.remove();
      netSub.remove();
      offEnqueued();
      stopInterval();
      if (debounce) clearTimeout(debounce);
    };
  }, [db]);
}
