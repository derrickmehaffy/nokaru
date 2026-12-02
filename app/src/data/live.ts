/**
 * Live local queries for screens (roadmap §3.6: narrow queries, never whole tables).
 *
 * Same idea as drizzle's `useLiveQuery` (drizzle-orm/expo-sqlite): re-run a query when
 * SQLite reports a change to one of its tables. drizzle's hook only runs on the expo
 * driver, so this one takes the change feed from a swappable source: expo-sqlite's
 * `addDatabaseChangeListener` in the app (the DB is opened with enableChangeListener),
 * and a statement hook on the better-sqlite3 test DB in jest (db.memory.ts).
 * Changes are coalesced: a sync that writes 200 rows causes one re-run.
 */
import { useEffect, useMemo, useReducer, type DependencyList } from 'react';

import type { EntityName } from './schema';

/** body_photos: local only, never synced (P10 PR B). */
export type TableName = EntityName | 'outbox' | 'sync_state' | 'body_photos';
export type ChangeSource = (onChange: (table: string) => void) => () => void;

const expoSource: ChangeSource = (onChange) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { addDatabaseChangeListener } = require('expo-sqlite') as typeof import('expo-sqlite');
  const sub = addDatabaseChangeListener((e) => onChange(e.tableName));
  return () => sub.remove();
};

let source: ChangeSource = expoSource;
const listeners = new Set<(table: string) => void>();
let detach: (() => void) | null = null;

const dispatch = (table: string) => {
  for (const l of [...listeners]) l(table);
};

/** Every table change from the current feed (shared by useLive and the check-in week, checkin/model.ts). */
export function subscribeTableChanges(listener: (table: string) => void): () => void {
  listeners.add(listener);
  detach ??= source(dispatch);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detach) {
      detach();
      detach = null;
    }
  };
}

/** Tests: replace the change feed (null restores expo-sqlite's). */
export function setDbChangeSource(next: ChangeSource | null): void {
  if (detach) {
    detach();
    detach = null;
  }
  source = next ?? expoSource;
  if (listeners.size > 0) detach = source(dispatch);
}

/**
 * Runs `run` now and again whenever one of `tables` changes. `run` must be a narrow,
 * synchronous drizzle query (both drivers are synchronous).
 */
export function useLive<T>(run: () => T, deps: DependencyList, tables: readonly TableName[]): T {
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const key = tables.join(',');
  useEffect(() => {
    let disposed = false;
    let scheduled = false;
    const watched = new Set(key.split(','));
    const off = subscribeTableChanges((table) => {
      if (scheduled || !watched.has(table)) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        if (!disposed) bump();
      }, 0);
    });
    return () => {
      disposed = true;
      off();
    };
  }, [key]);
  // The caller's deps plus the change tick, like drizzle's useLiveQuery(query, deps).
  // eslint-disable-next-line react-hooks/use-memo, react-hooks/exhaustive-deps
  return useMemo(run, [...deps, tick]);
}
