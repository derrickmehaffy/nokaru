/**
 * A gym session's effort (P13, docs/contracts/session-effort.md): the user's own 0–10 "how hard was
 * it overall?", set or changed from the session review at any time, or cleared (null).
 *
 * The usual offline write: the local row and a `workout_sessions` update in the outbox, in one
 * transaction (outbox.enqueue), carrying `effort` alone, so nothing else on the session (start and
 * end, sets, sequence) is touched. Only while the server announces `sessionEffort`: without it the
 * review never asks, and nothing is written.
 */
import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { serverHasSessionEffort } from '@/features/appConfig/appConfig';

/** Sets (or, with null, clears) a session's rating. A no-op without the server's flag; throws on anything but a whole 0–10. */
export async function setSessionEffort(db: Db, clientId: string, effort: number | null): Promise<void> {
  if (!serverHasSessionEffort()) return;
  if (effort !== null && !(Number.isInteger(effort) && effort >= 0 && effort <= 10)) throw new RangeError(`effort must be a whole 0–10 or null, not ${effort}`);
  await enqueue(db, { entity: 'workout_sessions', clientId, op: 'update', payload: { effort } });
}
