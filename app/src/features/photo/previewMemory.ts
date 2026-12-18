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
 */
import type { MealItem } from '@nokaru/shared';

/** A preview's note: the stored shape, plus the signature a create is checked with. */
export type PreviewMemory = NonNullable<MealItem['memory']>;

/** A reviewed row's note as the save sends it: the preview's own, unchanged; nothing otherwise. */
export const echoMemory = (m: PreviewMemory | undefined | null): { memory?: PreviewMemory } => (m ? { memory: m } : {});
