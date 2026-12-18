/**
 * Food memory on a photo preview (docs/contracts/food-memory.md §4, §5): the server's preview may say
 * a row's numbers came from the user's own earlier ones, with the model's numbers for "Use estimate"
 * and a `proof` (a server signature over the user, the row's food and numbers, and the note). The
 * review shows the note, and the save echoes the row's note as received, proof included: the server
 * keeps a note on a create only with a valid proof for those exact numbers, then stores it without.
 *
 * - Read on the preview's raw rows, by index, with the contract's strict shape. A malformed note is
 *   dropped (the row stays, with no note); it never fails the read.
 * - The app never makes or changes a note: a row the user changes (its numbers, name or amount) is
 *   sent without one, and "Use estimate" sends the model's numbers with no note.
 */
import { z } from 'zod';

import type { ItemMemory } from '@/data/schema';

/** A preview's note: the stored shape, plus the signature a create is checked with. */
export interface PreviewMemory extends ItemMemory {
  proof?: string;
}

const isRealDate = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

const Memory = z.strictObject({
  from: z.enum(['food', 'edit', 'label', 'usual', 'fix']),
  date: z.string().refine(isRealDate),
  estimate: z.strictObject({ calories: z.int().min(0).max(100_000), proteinG: z.number().min(0).max(10_000) }),
  // 43 characters: an unpadded base64url SHA-256 (§4)
  proof: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
});

/** Each raw preview row's note, by index (null where a row has none, or a malformed one). */
export function previewMemories(rawItems: unknown): (PreviewMemory | null)[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((it) => {
    const m = it && typeof it === 'object' ? (it as { memory?: unknown }).memory : undefined;
    if (m == null) return null;
    const parsed = Memory.safeParse(m);
    return parsed.success ? (parsed.data as PreviewMemory) : null;
  });
}

/** The parsed preview rows with each one's note (from the raw answer's rows, by index). */
export function withPreviewMemory<T extends object>(items: T[], rawItems: unknown): (T & { memory?: PreviewMemory })[] {
  const notes = previewMemories(rawItems);
  return items.map((it, i) => (notes[i] ? { ...it, memory: notes[i] } : it));
}

/** A reviewed row's note as the save sends it: the preview's own, unchanged; nothing otherwise. */
export const echoMemory = (m: PreviewMemory | undefined | null): { memory?: PreviewMemory } => (m ? { memory: m } : {});
