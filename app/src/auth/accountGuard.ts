/**
 * Cross-account guard (privacy rule): local rows and outbox ops belong to the
 * account that wrote them. When a different account signs in on this device:
 *  - empty outbox → wipe the local data tables and sync_state silently;
 *  - pending ops → the user chooses: discard them (wipe everything) or sign out.
 * Account A's ops are never sent with account B's token: the gate holds sync
 * (no Member status, no role) until this check passes.
 */
import { count } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '../data/db';
import { dayOffs, mealEntries, outbox, savedMeals, syncState, weightEntries } from '../data/schema';
import { resetSyncRuntime } from '../data/sync';

/** kv key for the documentId of the account whose data is on this device. */
export const USER_ID_KEY = 'auth.userId';

export type AccountCheck = { ok: true } | { ok: false; pending: number };

export interface AccountGuard {
  /** May wipe silently; never wipes pending ops. Records `userId` when it returns ok. */
  check(userId: string): Promise<AccountCheck>;
  /** Wipes local data, outbox and sync_state, then records `userId`. */
  discard(userId: string): Promise<void>;
}

export function storedUserId(): string | null {
  try {
    return Storage.getItemSync(USER_ID_KEY);
  } catch {
    return null;
  }
}

function recordUserId(userId: string): void {
  Storage.setItemSync(USER_ID_KEY, userId);
}

function wipe(db: Db, { includeOutbox }: { includeOutbox: boolean }): void {
  db.transaction((tx) => {
    for (const table of [mealEntries, weightEntries, savedMeals, dayOffs, syncState]) tx.delete(table).run();
    if (includeOutbox) tx.delete(outbox).run();
  });
  resetSyncRuntime();
}

export function createAccountGuard(db: Db): AccountGuard {
  return {
    async check(userId) {
      const previous = storedUserId();
      if (previous === userId) return { ok: true };
      if (previous != null) {
        const pending = db.select({ n: count() }).from(outbox).get()?.n ?? 0;
        if (pending > 0) return { ok: false, pending };
        wipe(db, { includeOutbox: false });
      }
      recordUserId(userId);
      return { ok: true };
    },
    async discard(userId) {
      wipe(db, { includeOutbox: true });
      recordUserId(userId);
    },
  };
}
