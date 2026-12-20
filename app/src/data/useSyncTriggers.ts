/**
 * Runs syncAll (flush, then pull every entity) when:
 *  - the app comes to the foreground (and once on mount if already active);
 *  - connectivity is regained (expo-network; a native module → needs a dev-client rebuild);
 *  - 500 ms after the last enqueue (debounced);
 *  - every 5 min while foregrounded;
 *  - after a pass that couldn't reach the server (offline-kind or 5xx) while foregrounded:
 *    again after 15 s, 30 s, then every 60 s, back to 15 s after a pass that succeeds;
 *  - the session becomes syncable again: `expired` true→false (re-login) or
 *    `role` becomes 'Member' (so the queue flushes right after sign-in/approval).
 * syncAll is single-flight and gated on session.role === 'Member', so extra
 * triggers are cheap. All listeners and timers are removed on unmount.
 *
 * Every sync pass (these triggers, Today's pull-to-refresh, Developer options) sends the pending
 * profile patch before the outbox (follow-up 3): registered here, at start-up.
 *
 * On foreground (and on mount when already active) the day's steps are read from Health Connect
 * first (features/health/readSteps.ts), so the flush carries them; no other trigger reads Health
 * Connect, and nothing reads it in the background in this phase. Not connected: the flush runs at once.
 */
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { addNetworkStateListener, type NetworkState } from 'expo-network';

import { apiFetch } from '../api/client';
import { flushProfileChanges } from '../features/checkin/profileSync';
import { flushFoodProfileIfOn } from '../features/foodProfile/store';
import { flushRung } from '../features/gym/rungSync';
import { flushPrefs } from '../features/preferences/prefs';
import { useSession } from '../state/session';
import { UNREACHABLE_STOPS, useSyncStatus } from '../state/syncStatus';
import type { Db } from './db';
import { onEnqueued } from './outbox';
import { setBeforeFlush, syncAll, type Api, type SyncOptions } from './sync';
import { readStepsBeforeSync } from '../features/health/readSteps';

// The profile first, then the food profile's pending answers (features/foodProfile/store.ts), then a
// waiting push-up rung (profile.md `pushupRung`; does nothing without the app-config flag), then
// waiting preference changes (preferences.md §2; likewise behind its flag)
setBeforeFlush(async (db, api, opts) => {
  await flushProfileChanges(db, api, opts.onForbidden);
  await flushFoodProfileIfOn(api, opts.onForbidden);
  await flushRung(api);
  await flushPrefs(api);
});

export const ENQUEUE_DEBOUNCE_MS = 500;
export const FOREGROUND_INTERVAL_MS = 5 * 60_000;
/** Retry delays after a pass that didn't reach the server: 15 s, doubling, capped at 60 s. */
export const RETRY_FIRST_MS = 15_000;
export const RETRY_MAX_MS = 60_000;

const isOnline = (s: NetworkState) => s.isConnected === true && s.isInternetReachable !== false;

export type StepsReader = (db: Db) => Promise<void> | null;

export function useSyncTriggers(db: Db, opts: SyncOptions & { api?: Api; readSteps?: StepsReader } = {}): void {
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    let disposed = false;
    let retryDelay = RETRY_FIRST_MS;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const clearRetry = () => {
      if (retry) clearTimeout(retry);
      retry = null;
    };
    // Only the newest run acts on its result: concurrent triggers share one syncAll flight,
    // and handling the same result twice would double the backoff (skipping the 15 s step).
    let generation = 0;
    const run = () => {
      if (disposed) return;
      clearRetry();
      const gen = ++generation;
      const { api = apiFetch, readSteps: _reader, ...syncOpts } = optsRef.current;
      syncAll(db, api, syncOpts)
        .then((result) => {
          if (disposed || gen !== generation) return;
          clearRetry();
          if (result?.stoppedBy && UNREACHABLE_STOPS.has(result.stoppedBy)) {
            if (AppState.currentState !== 'active') return;
            const delay = retryDelay;
            retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
            retry = setTimeout(run, delay);
          } else if (!result?.stoppedBy || result.stoppedBy === 'limit') {
            retryDelay = RETRY_FIRST_MS;
          }
        })
        .catch((e: unknown) => console.warn('sync failed', e));
    };

    /** Foreground: read steps from Health Connect, then flush (at once when there's nothing to read). */
    const runForeground = () => {
      if (disposed) return;
      const reader = optsRef.current.readSteps ?? readStepsBeforeSync;
      let pending: Promise<void> | null = null;
      try {
        pending = reader(db);
      } catch (e) {
        console.warn('sync: reading steps failed', e);
      }
      if (!pending) run();
      else void pending.catch(() => undefined).then(run);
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
      runForeground();
    }
    const appSub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        startInterval();
        runForeground();
      } else {
        stopInterval();
        clearRetry();
      }
    });

    let wasOnline: boolean | null = null;
    const netSub = addNetworkStateListener((state) => {
      const online = isOnline(state);
      if (online && wasOnline === false) {
        // Connectivity is back: the server may be too. The next pass says otherwise if not.
        useSyncStatus.setState({ unreachable: false });
        run();
      }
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
      clearRetry();
      if (debounce) clearTimeout(debounce);
    };
  }, [db]);
}
