/**
 * "My gyms" data API over the local SQLite db (docs/contracts/gym.md, `gyms`). Every
 * write is the local row change plus its outbox op, in one transaction, and the UI
 * never awaits the network.
 *
 * The default gym:
 *  - the server keeps at most one per owner. A write with `isDefault: true` clears the
 *    others there, so locally the others are cleared with no ops of their own;
 *  - after a sync race two local rows can both claim it until the next pull.
 *    effectiveDefault() picks the latest updatedAt, and every screen reads it from there;
 *  - deleting the default promotes the most recently used remaining gym, else the
 *    first by name.
 *
 * Cost and currency: the validator sees one op's payload only, so the rules that need
 * the row live here. A patch with `monthlyCost` always carries `currency` (from the
 * patch, else the row), and clearing `currency` while a cost is set is refused locally.
 * Otherwise two coalesced edits could still reach the server as `currency_required`.
 *
 * Plates (gym.md "Plates", 1.5): written only while the server announces app-config `gymPlates`.
 * An equipment change that drops a plate-loadable family drops its `plates.machines` entry locally
 * too (the server does the same in that write), and clears `plates` to null once nothing is left.
 */
import { and, eq, isNotNull, isNull, max, ne, or, sql } from 'drizzle-orm';
import { MAX_GYMS, PRESETS, type GymInput } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { useLive } from '@/data/live';
import { emitEnqueued, enqueueInTx, type OutboxOp } from '@/data/outbox';
import { outbox } from '@/data/schema';
import { hasPulled } from '@/data/syncMarks';
import { serverHasGymPlates, serverHasSetupNotes } from '@/features/appConfig/appConfig';
import { loadTrip, saveTrip } from '@/features/gym/gymToday';
import { gymPlatesOf } from '@/features/gym/plates';
import { workoutSessions } from '@/features/gym/schema';
import { useGymChoice } from '@/state/gymChoice';
import { platesToSave, samePlates } from './plates';
import { gyms, type EquipmentProfileValue, type GymRow, type PresetId } from './schema';

export { MAX_GYMS };

/** Thrown by createGym past MAX_GYMS live gyms (the server's 400 `too_many_gyms`). */
export class GymLimitError extends Error {
  constructor() {
    super(`At most ${MAX_GYMS} gyms`);
    this.name = 'GymLimitError';
  }
}

export type GymPatch = Partial<Omit<GymInput, 'clientId'>>;

const liveRow = (db: Db, clientId: string) =>
  db
    .select()
    .from(gyms)
    .where(and(eq(gyms.clientId, clientId), isNull(gyms.deletedAt)))
    .get();

function mustLive(db: Db, clientId: string): GymRow {
  const row = liveRow(db, clientId);
  if (!row) throw new ApiError('invalid', { message: `gyms ${clientId} is missing or deleted` });
  return row;
}

function refuse(message: string, path: string): never {
  throw new ApiError('invalid', { message, issues: [{ code: 'custom', path: [path], message }] });
}

/** Validates like enqueue does, then writes every op in one transaction and nudges sync once. */
function write(db: Db, ops: OutboxOp[], before?: (tx: Db) => void): void {
  for (const o of ops) {
    if (o.op === 'delete') continue;
    const payload = o.op === 'create' ? { ...o.payload, clientId: o.clientId } : (o.payload ?? {});
    const issues = validateInput('gyms', payload, o.op);
    if (issues && issues.length > 0) throw new ApiError('invalid', { message: `Invalid gyms ${o.op}`, issues });
  }
  db.transaction((txRaw) => {
    const tx = txRaw as unknown as Db;
    before?.(tx);
    for (const o of ops) enqueueInTx(tx, o);
  });
  emitEnqueued();
}

/**
 * Clears isDefault on every other gym, locally and with no new ops: the server clears
 * them itself when the target's write lands. A queued op of theirs that still says
 * `isDefault: true` is amended in place, so a late retry can't take the default back.
 */
function clearOtherDefaults(tx: Db, clientId: string): void {
  tx.update(gyms)
    .set({ isDefault: false })
    .where(and(ne(gyms.clientId, clientId), eq(gyms.isDefault, true)))
    .run();
  const queued = tx
    .select()
    .from(outbox)
    .where(and(eq(outbox.entity, 'gyms'), ne(outbox.clientId, clientId)))
    .all();
  for (const o of queued) {
    if (o.payload?.isDefault === true) {
      tx.update(outbox)
        .set({ payload: { ...o.payload, isDefault: false } })
        .where(eq(outbox.id, o.id))
        .run();
    }
  }
}

const liveCount = (db: Db) => db.select({ c: gyms.clientId }).from(gyms).where(isNull(gyms.deletedAt)).all().length;

/**
 * A new gym: the row and its create op in one transaction. An explicit `isDefault` (the
 * Add screen's switch) is kept as given. Without one, the first live gym is the default
 * once the device has completed a gyms pull; before that (the server may hold a default
 * this device hasn't seen yet) and for any later gym, it is not. `equipment` is the given profile, else the
 * preset's, else `{}` (never null: the column is NOT NULL). Past MAX_GYMS live gyms it
 * throws GymLimitError and writes nothing.
 */
export function createGym(
  db: Db,
  f: { name: string; preset: PresetId | null; equipment?: EquipmentProfileValue; isDefault?: boolean },
): GymRow {
  const count = liveCount(db);
  if (count >= MAX_GYMS) throw new GymLimitError();
  const clientId = newClientId();
  const isDefault = f.isDefault ?? (count === 0 && hasPulled(db, 'gyms'));
  const profile = f.equipment ?? (f.preset ? PRESETS[f.preset] : undefined) ?? {};
  const equipment = JSON.parse(JSON.stringify(profile)) as EquipmentProfileValue;
  const payload = { name: f.name, preset: f.preset, equipment, isDefault };
  write(db, [{ entity: 'gyms', clientId, op: 'create', payload }], (tx) => {
    if (isDefault) clearOtherDefaults(tx, clientId);
  });
  return liveRow(db, clientId)!;
}

/**
 * Edits a gym. `monthlyCost` always travels with `currency` (the patch's, else the
 * row's); a patch that leaves a cost without a currency is refused before anything is
 * written. `isDefault: true` clears the other gyms like setDefaultGym.
 *
 * `plates` is written only with app-config `gymPlates` (refused otherwise: an older server would
 * strip it, and the row would claim what the server never stored). With the flag, an `equipment`
 * patch without `plates` drops the machines of families it no longer has, as the server does.
 * `setupNotes` likewise only with app-config `setupNotes`.
 */
export function updateGym(db: Db, clientId: string, patch: GymPatch): GymRow {
  const row = mustLive(db, clientId);
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) payload[k] = v;
  delete payload.clientId;

  if ('plates' in payload && !serverHasGymPlates()) refuse('This server does not store plates', 'plates');
  // Setup notes the same way (gym.md "Setup notes"): never a row claiming what the server never stored
  if ('setupNotes' in payload && !serverHasSetupNotes()) refuse('This server does not store setup notes', 'setupNotes');
  if (serverHasGymPlates() && 'equipment' in payload && !('plates' in payload)) {
    const stored = gymPlatesOf(row);
    const next = platesToSave(stored, payload.equipment as EquipmentProfileValue);
    if (stored && !samePlates(next, stored)) payload.plates = next;
  }

  const cost = 'monthlyCost' in payload ? payload.monthlyCost : row.monthlyCost;
  const currency = 'currency' in payload ? payload.currency : row.currency;
  if (cost != null && !currency) refuse('A monthly cost needs a currency', 'currency');
  if ('monthlyCost' in payload) payload.currency = currency ?? null;

  if (Object.keys(payload).length === 0) return row;
  write(db, [{ entity: 'gyms', clientId, op: 'update', payload }], (tx) => {
    if (payload.isDefault === true) clearOtherDefaults(tx, clientId);
  });
  return liveRow(db, clientId)!;
}

/** Makes a gym the default: the others are cleared locally with no ops; one update op on the target. */
export function setDefaultGym(db: Db, clientId: string): void {
  mustLive(db, clientId);
  write(db, [{ entity: 'gyms', clientId, op: 'update', payload: { isDefault: true } }], (tx) =>
    clearOtherDefaults(tx, clientId),
  );
}

/**
 * After the first complete gyms pull (PM ruling): when live gyms exist and none is the
 * default, locally or from the pull, the earliest-created one becomes the default, once.
 * Runs inside the pull's transaction (the page that sets `pulledAt`; registered through
 * sync's onFirstPull by ./syncHooks), as a normal local update plus one outbox op, like
 * setDefaultGym. Returns the promoted gym's clientId.
 *
 * Candidates skip a gym whose latest outbox op has failed: an update would re-arm that
 * failed op as pending (outbox coalescing) and silently clear the failed banner.
 *
 * "Earliest-created", approximately: gyms the server knows (with a documentId) first,
 * then SQLite's rowid, the order rows were inserted on this device. The rows carry no
 * creation time (no `createdAt` column, so none in the pull's `fields[]`); the server's
 * createdAt would take a migration and a contract change (the PM's call). For pulled gyms
 * the rowid is their updatedAt order, not their creation order.
 * That only matters on a fresh install that pulls several gyms with none default; the PM
 * accepted arrival order there (2026-11-29), so no createdAt migration.
 * Never overrides a default: any live default, local or pulled, means no change.
 */
export function promoteDefaultAfterFirstPull(tx: Db): string | null {
  const live = tx
    .select({ clientId: gyms.clientId, isDefault: gyms.isDefault })
    .from(gyms)
    .where(isNull(gyms.deletedAt))
    .orderBy(sql`${gyms.documentId} IS NULL`, sql`rowid`)
    .all();
  if (live.length === 0 || live.some((g) => g.isDefault)) return null;
  const lastStatus = new Map<string, string>();
  for (const o of tx
    .select({ clientId: outbox.clientId, status: outbox.status })
    .from(outbox)
    .where(eq(outbox.entity, 'gyms'))
    .orderBy(outbox.id)
    .all()) {
    lastStatus.set(o.clientId, o.status);
  }
  const pick = live.find((g) => lastStatus.get(g.clientId) !== 'failed');
  if (!pick) return null;
  const payload = { isDefault: true };
  const issues = validateInput('gyms', payload, 'update');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid gyms update', issues });
  enqueueInTx(tx, { entity: 'gyms', clientId: pick.clientId, op: 'update', payload });
  return pick.clientId;
}

/**
 * Tombstones a gym and enqueues its delete (a never-synced gym's create and delete
 * cancel out, so nothing is sent). A tombstone is never the default. If it was the
 * default, the most recently used remaining gym is promoted, else the first by name,
 * in the same transaction. A trip to it (device-only) ends, and a "This session" pick of
 * it is dropped.
 */
export function deleteGym(db: Db, clientId: string): { promoted: GymRow | null } {
  const row = mustLive(db, clientId);
  const all = listGyms(db);
  const rest = all.filter((g) => g.clientId !== clientId);
  const wasDefault = row.isDefault || effectiveDefault(all)?.clientId === clientId;
  const promote = wasDefault ? pickPromotion(rest, lastUsedAt(db)) : null;

  const ops: OutboxOp[] = [{ entity: 'gyms', clientId, op: 'delete' }];
  if (promote) ops.push({ entity: 'gyms', clientId: promote.clientId, op: 'update', payload: { isDefault: true } });
  write(db, ops, (tx) => {
    tx.update(gyms).set({ isDefault: false }).where(eq(gyms.clientId, clientId)).run();
    if (promote) clearOtherDefaults(tx, promote.clientId);
  });
  if (loadTrip()?.gymClientId === clientId) saveTrip(null);
  if (useGymChoice.getState().gymClientId === clientId) useGymChoice.getState().clear();
  return { promoted: promote ? liveRow(db, promote.clientId)! : null };
}

const byName = (a: GymRow, b: GymRow) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.clientId.localeCompare(b.clientId);

function pickPromotion(rest: GymRow[], used: Record<string, string>): GymRow | null {
  if (rest.length === 0) return null;
  const usedOnes = rest.filter((g) => used[g.clientId]);
  if (usedOnes.length > 0) {
    return usedOnes.reduce((a, b) => (used[b.clientId] > used[a.clientId] ? b : a));
  }
  return [...rest].sort(byName)[0];
}

/** The default among `rows`: the latest updatedAt among live isDefault rows (a sync race can leave two). */
export function effectiveDefault(rows: GymRow[]): GymRow | null {
  let best: GymRow | null = null;
  for (const r of rows) {
    if (!r.isDefault || r.deletedAt) continue;
    if (!best || r.updatedAt > best.updatedAt) best = r;
  }
  return best;
}

/**
 * When each gym was last trained at: gym clientId → the latest startedAt of a live
 * session at it. A session names its gym by clientId (before the gym syncs) or by
 * documentId, or (gymId null, backfill pending) by its local gymClientId; all count.
 * One grouped query, not the whole table.
 */
export function lastUsedAt(db: Db): Record<string, string> {
  // A session synced with gymId null while its gym's create had failed still names the
  // gym by gymClientId until the backfill lands (refs.ts): count it there meanwhile.
  const ref = sql<string | null>`coalesce(${workoutSessions.gymId}, ${workoutSessions.gymClientId})`;
  const used = db
    .select({ gymId: ref, at: max(workoutSessions.startedAt) })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), or(isNotNull(workoutSessions.gymId), isNotNull(workoutSessions.gymClientId))))
    .groupBy(ref)
    .all();
  if (used.length === 0) return {};
  const ids = db.select({ clientId: gyms.clientId, documentId: gyms.documentId }).from(gyms).all();
  const byDoc = new Map(ids.filter((g) => g.documentId).map((g) => [g.documentId!, g.clientId]));
  const known = new Set(ids.map((g) => g.clientId));
  const out: Record<string, string> = {};
  for (const { gymId, at } of used) {
    if (!gymId || !at) continue;
    const key = known.has(gymId) ? gymId : byDoc.get(gymId);
    if (key && (!out[key] || at > out[key])) out[key] = at;
  }
  return out;
}

/** Live gyms: the default first, then the most recently used, then by name. */
export function listGyms(db: Db): GymRow[] {
  const rows = db.select().from(gyms).where(isNull(gyms.deletedAt)).all();
  const def = effectiveDefault(rows);
  const used = lastUsedAt(db);
  return rows.sort((a, b) => {
    if (a === def) return -1;
    if (b === def) return 1;
    const ua = used[a.clientId] ?? '';
    const ub = used[b.clientId] ?? '';
    if (ua !== ub) return ua > ub ? -1 : 1;
    return byName(a, b);
  });
}

/** A live gym by its clientId or its documentId; null for null or no match. */
export function findGym(db: Db, ref: string | null): GymRow | null {
  if (!ref) return null;
  return (
    liveRow(db, ref) ??
    db
      .select()
      .from(gyms)
      .where(and(eq(gyms.documentId, ref), isNull(gyms.deletedAt)))
      .get() ??
    null
  );
}

export type GymRefLabel = { kind: 'none' } | { kind: 'live'; name: string } | { kind: 'removed' };

/**
 * What to show for a session's gymId. A ref with no local gym is "none" until the
 * first complete gyms pull (it may just not be here yet), and "removed" after it.
 *
 * `gymClientId` is the session's local-only fallback: with gymId null while the
 * backfill is pending (the gym's create failed, then succeeds later), a live local gym
 * it names is shown, so the session never reads "No gym set" for a gym that exists; a
 * local tombstone it names reads "removed" (gyms.deleted.label).
 */
export function gymRefLabel(db: Db, ref: string | null, gymClientId?: string | null): GymRefLabel {
  if (!ref) {
    if (!gymClientId) return { kind: 'none' };
    const pending = db.select({ name: gyms.name, deletedAt: gyms.deletedAt }).from(gyms).where(eq(gyms.clientId, gymClientId)).get();
    if (!pending) return { kind: 'none' };
    return pending.deletedAt ? { kind: 'removed' } : { kind: 'live', name: pending.name };
  }
  const live = findGym(db, ref);
  if (live) return { kind: 'live', name: live.name };
  const tomb = db
    .select({ c: gyms.clientId })
    .from(gyms)
    .where(and(isNotNull(gyms.deletedAt), eq(gyms.clientId, ref)))
    .get() ??
    db
      .select({ c: gyms.clientId })
      .from(gyms)
      .where(and(isNotNull(gyms.deletedAt), eq(gyms.documentId, ref)))
      .get();
  if (tomb) return { kind: 'removed' };
  return hasPulled(db, 'gyms') ? { kind: 'removed' } : { kind: 'none' };
}

/** listGyms, re-read whenever gyms or sessions change. */
export function useGyms(db: Db): GymRow[] {
  return useLive(() => listGyms(db), [db], ['gyms', 'workout_sessions']);
}
