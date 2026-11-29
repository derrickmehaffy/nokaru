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
import { resetSyncRuntime, withSyncStopped } from '../data/sync';

/** kv key for the documentId of the account whose data is on this device. */
export const USER_ID_KEY = 'auth.userId';

export type AccountCheck =
  | { ok: true }
  /** Data on the device belongs to another (or an unknown) account; `pending` = unsynced ops. */
  | { ok: false; reason: 'otherAccount'; pending: number }
  /** Local state couldn't be read or written: fail closed. */
  | { ok: false; reason: 'error' };

export interface AccountGuard {
  /**
   * May wipe silently (another known account, nothing pending); never wipes
   * pending ops or data of an unknown owner. Records `userId` only when it
   * returns ok, and before it returns, so sync never runs without an owner.
   */
  check(userId: string): Promise<AccountCheck>;
  /** Wipes local data, outbox and sync_state, then records `userId`. */
  discard(userId: string): Promise<void>;
}

type StoredUserId = { ok: true; value: string | null } | { ok: false };

/** Distinguishes "no key" (value null) from a failed read. */
export function readStoredUserId(): StoredUserId {
  try {
    return { ok: true, value: Storage.getItemSync(USER_ID_KEY) };
  } catch (e) {
    console.warn('accountGuard: could not read the stored account', e);
    return { ok: false };
  }
}

/** Every synced data table plus sync_state (the outbox is separate). */
export const DATA_TABLES = [mealEntries, weightEntries, savedMeals, dayOffs, syncState] as const;

/**
 * Cancels and awaits any in-flight sync first (and holds new passes off), so a
 * response from the previous account can never be written after the wipe.
 */
async function wipe(db: Db, { includeOutbox }: { includeOutbox: boolean }): Promise<void> {
  await withSyncStopped(() => {
    db.transaction((tx) => {
      for (const table of DATA_TABLES) tx.delete(table).run();
      if (includeOutbox) tx.delete(outbox).run();
    });
    resetSyncRuntime();
  });
}

function countRows(db: Db, table: (typeof DATA_TABLES)[number] | typeof outbox): number {
  return db.select({ n: count() }).from(table).get()?.n ?? 0;
}

export function createAccountGuard(db: Db): AccountGuard {
  return {
    async check(userId) {
      try {
        const stored = readStoredUserId();
        if (!stored.ok) return { ok: false, reason: 'error' };
        const previous = stored.value;
        if (previous === userId) return { ok: true };
        const pending = countRows(db, outbox);
        if (previous == null) {
          // No recorded owner: any local data belongs to an unknown account.
          const hasData = pending > 0 || DATA_TABLES.some((t) => countRows(db, t) > 0);
          if (hasData) return { ok: false, reason: 'otherAccount', pending };
        } else {
          if (pending > 0) return { ok: false, reason: 'otherAccount', pending };
          await wipe(db, { includeOutbox: false });
        }
        Storage.setItemSync(USER_ID_KEY, userId);
        return { ok: true };
      } catch (e) {
        console.warn('accountGuard: check failed', e);
        return { ok: false, reason: 'error' };
      }
    },
    async discard(userId) {
      await wipe(db, { includeOutbox: true });
      Storage.setItemSync(USER_ID_KEY, userId);
    },
  };
}
