import { SLOTS } from '../shared/gym/equipment';
import { isCatalogLift } from '../shared/gym/library';
import { SlotOutcomes } from '../shared/schemas';

/**
 * gym.md "Added lifts in `slots`", Edit sets on a finished session (#1201): the phone never sends
 * `slots`, so a lift added there, or an added lift it renamed, would leave the stored entries
 * stale. From the stored `slots` and the sets the `PUT` will store:
 * - the candidates: each `exerciseId` with no `swapId` on any of its sets and that is no set's
 *   `swapId`, a catalogue lift that isn't a plan slot id, with a done working set and no entry yet;
 * - the vanished: each `added: true`, `done` entry whose id has no set left;
 * - one vanished and one candidate: a rename (the entry keeps its outcome and order);
 * - otherwise each candidate is appended, done, at the next order; vanished entries stay.
 * Plan-slot entries are never touched. Returns the new array, or null to keep the stored one (no
 * change, or a result past the caps or that doesn't parse): the `PUT` is never refused for it.
 * Ids are checked with Map- and array-based lookups only (`isCatalogLift`, `SLOTS`), so a prototype
 * name such as `constructor` is never a candidate (Security on #1202). The caller reads the stored
 * row under the session's lock, after the `ifSetsRev` check.
 */
export function reconcileSlots(stored: unknown, sets: unknown): unknown[] | null {
  if (!Array.isArray(stored) || !Array.isArray(sets)) return null;
  type SetLike = { exerciseId?: unknown; swapId?: unknown; warmup?: unknown; done?: unknown };
  type Entry = { exerciseId?: unknown; added?: unknown; order?: unknown; outcome?: unknown };
  const list = sets.filter((s): s is SetLike => !!s && typeof s === 'object' && typeof (s as SetLike).exerciseId === 'string');
  const entries = stored as Entry[];
  const inSlots = new Set(entries.map((e) => (e && typeof e === 'object' ? e.exerciseId : undefined)));
  const ids = [...new Set(list.map((s) => s.exerciseId as string))];
  const swaps = new Set(list.map((s) => s.swapId).filter((v): v is string => typeof v === 'string'));
  const candidates = ids.filter((id) => {
    const own = list.filter((s) => s.exerciseId === id);
    return (
      !inSlots.has(id) &&
      !swaps.has(id) &&
      isCatalogLift(id) &&
      !(SLOTS as readonly string[]).includes(id) &&
      own.every((s) => s.swapId == null) &&
      own.some((s) => s.done === true && s.warmup !== true)
    );
  });
  if (candidates.length === 0) return null;
  // QA 3 on #1202: a skipped added entry never has sets, so only a done one can vanish
  const vanished = entries.filter((e) => e && typeof e === 'object' && e.added === true && e.outcome === 'done' && !ids.includes(e.exerciseId as string));
  let next: unknown[];
  if (vanished.length === 1 && candidates.length === 1) {
    next = entries.map((e) => (e === vanished[0] ? { ...e, exerciseId: candidates[0] } : e));
  } else {
    let order = Math.max(0, ...entries.map((e) => (e && typeof e === 'object' && typeof e.order === 'number' ? e.order : 0)));
    next = [...entries, ...candidates.map((exerciseId) => ({ exerciseId, added: true, outcome: 'done', order: ++order }))];
  }
  return SlotOutcomes.safeParse(next).success ? next : null;
}
