/**
 * Re-key follow-up (hygiene item 1). When a foreign 409 re-keys a row to a fresh clientId
 * (sync.ts `rekey`), device-only state outside SQLite that names the old clientId (the gym
 * day draft and the trip in kv-store, the "This session" pick in memory) must follow it.
 * Features register a hook per entity (onRekey); core imports no feature code.
 *
 * The re-key transaction records {from → to} in rekey_map (recordRekey, same transaction),
 * so the follow-up is durable: if the process dies after that commit and before the hooks
 * finish, the entry is still there. applyPendingRekeys runs the hooks for every entry and
 * clears the ones whose hooks all succeeded. It runs right after the re-key, at startup,
 * and before the gym day reads the draft, trip or pick. Hooks are idempotent: they only
 * touch state that still names `from`.
 */
import { eq } from 'drizzle-orm';

import { nowIso } from './clock';
import type { Db } from './db';
import { rekeyMap, type EntityName } from './schema';

export type RekeyHook = (from: string, to: string) => void;
const rekeyHooks = new Map<EntityName, Set<RekeyHook>>();

/** Registers a re-key step for `entity` (once per function). Returns unregister. */
export function onRekey(entity: EntityName, hook: RekeyHook): () => void {
  let set = rekeyHooks.get(entity);
  if (!set) rekeyHooks.set(entity, (set = new Set()));
  set.add(hook);
  return () => {
    set.delete(hook);
  };
}

const hooksFor = (entity: EntityName) => [...(rekeyHooks.get(entity) ?? [])];

/**
 * Inside the re-key's transaction: notes {from → to} when some feature follows this entity
 * (no hook: nothing outside SQLite names it, so nothing to catch up). An entry that pointed
 * at `from` now points at `to`, so a chain resolves in one step.
 */
export function recordRekey(tx: Db, entity: EntityName, from: string, to: string): void {
  if (hooksFor(entity).length === 0) return;
  tx.update(rekeyMap).set({ toClientId: to }).where(eq(rekeyMap.toClientId, from)).run();
  tx.insert(rekeyMap)
    .values({ fromClientId: from, entity, toClientId: to, createdAt: nowIso() })
    .onConflictDoUpdate({ target: rekeyMap.fromClientId, set: { entity, toClientId: to } })
    .run();
}

export interface PendingRekey {
  entity: EntityName;
  fromClientId: string;
  toClientId: string;
}

/** Re-keys whose follow-up hasn't completed yet (oldest first). */
export function pendingRekeys(db: Db): PendingRekey[] {
  return db
    .select({ entity: rekeyMap.entity, fromClientId: rekeyMap.fromClientId, toClientId: rekeyMap.toClientId })
    .from(rekeyMap)
    .orderBy(rekeyMap.createdAt, rekeyMap.fromClientId)
    .all();
}

/**
 * Runs the registered hooks for each pending re-key (of `entity`, or all), then clears every
 * entry whose hooks all ran without throwing. An entry with no hook registered yet (a feature
 * not loaded) or a failing hook stays for the next pass. Never throws.
 */
export function applyPendingRekeys(db: Db, entity?: EntityName): void {
  let pending: PendingRekey[];
  try {
    pending = pendingRekeys(db);
  } catch {
    return; // before migrations, or a closed database: nothing to catch up yet
  }
  for (const p of pending) {
    if (entity && p.entity !== entity) continue;
    const hooks = hooksFor(p.entity);
    if (hooks.length === 0) continue;
    let ok = true;
    for (const hook of hooks) {
      try {
        hook(p.fromClientId, p.toClientId);
      } catch {
        ok = false; // a faulty hook must not fail the caller; the entry stays
      }
    }
    if (ok) {
      try {
        db.delete(rekeyMap).where(eq(rekeyMap.fromClientId, p.fromClientId)).run();
      } catch {
        // kept: the next pass re-runs the (idempotent) hooks
      }
    }
  }
}
