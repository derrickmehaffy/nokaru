/**
 * Day off writes, through the outbox. A day is "off" while it has one live `day_offs` row (the
 * live-unique `localDate` index allows no more). Everything here works by date, never by a
 * remembered clientId: a sync clash can swap the local row for the server's (sync.ts NATURAL_KEY),
 * so the row behind a date may change under the screen.
 */
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { dayOffOn } from '@/data/queries';

/**
 * Marks `localDate` as a day off: one `create` (`note: null`). Already a day off: nothing is
 * written. Re-marking after an unmark makes a new row (the old one stays a tombstone).
 * Returns the live row's clientId.
 */
export async function markDayOff(db: Db, localDate: string): Promise<string> {
  const live = dayOffOn(db, localDate);
  if (live) return live.clientId;
  const clientId = newClientId();
  await enqueue(db, { entity: 'day_offs', clientId, op: 'create', payload: { localDate, note: null } });
  return clientId;
}

/**
 * Unmarks `localDate`: tombstones its live row through a `delete` op (a create that was never
 * sent is cancelled locally by the outbox). Not a day off: nothing is written.
 * Returns whether a row was unmarked.
 */
export async function unmarkDayOff(db: Db, localDate: string): Promise<boolean> {
  const live = dayOffOn(db, localDate);
  if (!live) return false;
  await enqueue(db, { entity: 'day_offs', clientId: live.clientId, op: 'delete' });
  return true;
}
