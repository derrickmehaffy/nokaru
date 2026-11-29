/**
 * Sync marks: what the device knows about how complete its copy of an entity is.
 * `sync_state.pulledAt` is written by pull when it reaches the short last page (an
 * empty page too), so until then a row missing locally may simply not be here yet.
 * A wipe (server switch, account switch) empties sync_state, so it resets too.
 */
import { eq } from 'drizzle-orm';

import type { Db } from './db';
import { syncState, type EntityName } from './schema';

/** True once a pull of `entity` has completed at least once on this device (for this account). */
export function hasPulled(db: Db, entity: EntityName): boolean {
  const row = db.select({ pulledAt: syncState.pulledAt }).from(syncState).where(eq(syncState.entity, entity)).get();
  return row?.pulledAt != null;
}
