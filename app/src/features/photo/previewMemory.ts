/**
 * Food memory on a photo preview (docs/contracts/food-memory.md §4, §5): the server's preview may say
 * a row's numbers came from the user's own earlier ones, with the model's numbers for "Use estimate"
 * and a `proof` (a server signature over the user, the row's food and numbers, and the note). The
 * shared `MealItem` schema parses it strictly (the preview's own parse). The review shows the note,
 * and the save echoes the row's note as received, proof included: the server keeps a note on a
 * create only with a valid proof for those exact numbers, then stores it without.
 *
 * The app never makes or changes a note: a row the user changes (its numbers, name or amount) is sent
 * without one, and "Use estimate" sends the model's numbers with no note.
 *
 * A note this build can't read (a newer server's shape, or a malformed one) is dropped from its row
 * before the preview is parsed, so the estimate still shows: a photo never fails because of its note
 * (PM, 2026-12-18; food-memory.md freezes the note's keys too).
 */
import { MealItem } from '@nokaru/shared';

/** A preview's note: the stored shape, plus the signature a create is checked with. */
export type PreviewMemory = NonNullable<MealItem['memory']>;

/** A reviewed row's note as the save sends it: the preview's own, unchanged; nothing otherwise. */
export const echoMemory = (m: PreviewMemory | undefined | null): { memory?: PreviewMemory } => (m ? { memory: m } : {});

/** A row as the shared schema checks it, with only its note under test. */
const PROBE = { name: 'x', portion: 'x', calories: 0, proteinG: 0 };
const readable = (memory: unknown) => MealItem.safeParse({ ...PROBE, memory }).success;

/**
 * A preview answer (`{ data: { items: [...] } }`) with each row's unreadable note removed; every other
 * field as received. Anything not shaped like that comes back unchanged, for the parse to judge.
 */
export function withoutUnreadableNotes(raw: unknown): unknown {
  const data = raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
  const items = data && typeof data === 'object' ? (data as { items?: unknown }).items : undefined;
  if (!Array.isArray(items)) return raw;
  let changed = false;
  const next = items.map((it) => {
    if (!it || typeof it !== 'object' || !('memory' in it)) return it;
    const memory = (it as { memory?: unknown }).memory;
    if (memory == null || readable(memory)) return it;
    changed = true;
    const { memory: _m, ...rest } = it as Record<string, unknown>;
    return rest;
  });
  return changed ? { ...(raw as object), data: { ...(data as object), items: next } } : raw;
}
