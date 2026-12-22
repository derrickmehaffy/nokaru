/**
 * gyms ("My gyms"; contract: docs/contracts/gym.md, `gyms`). Same common sync columns
 * as every other per-user table (src/data/schema.ts). Column names equal the server
 * attributes: ENTITY_FIELDS derives `fields[]` from them.
 *
 * Type-only imports from @nokaru/shared, so drizzle-kit can still read this file.
 */
import type { CheckInMethod, EquipmentProfileValue, GymPlates, PresetId, SetupNotes, WeeklyHours } from '@nokaru/shared';
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';

export type CheckInMethodValue = z.infer<typeof CheckInMethod>;
export type { EquipmentProfileValue, PresetId, WeeklyHours };

export const gyms = sqliteTable('gyms', {
  clientId: text('clientId').primaryKey(),
  documentId: text('documentId').unique(),
  updatedAt: text('updatedAt').notNull(),
  deletedAt: text('deletedAt'),
  name: text('name').notNull(),
  location: text('location'),
  hours: text('hours', { mode: 'json' }).$type<WeeklyHours | null>(),
  holidayNotes: text('holidayNotes'),
  planName: text('planName'),
  monthlyCost: real('monthlyCost'),
  currency: text('currency'),
  renewalDate: text('renewalDate'),
  checkIn: text('checkIn').$type<CheckInMethodValue | null>(),
  /** As stored by the server, including families a newer server knows and this app doesn't. */
  equipment: text('equipment', { mode: 'json' }).$type<EquipmentProfileValue>().notNull(),
  /** Display only: what the profile started from. */
  preset: text('preset').$type<PresetId | null>(),
  isDefault: integer('isDefault', { mode: 'boolean' }).notNull().default(false),
  notes: text('notes'),
  /**
   * Plates and plate-loaded machines (gym.md "Plates", v1.5; migration 0018). Pulled and pushed only
   * while the server announces app-config `gymPlates` (data/sync.ts); a pull without it keeps this.
   */
  plates: text('plates', { mode: 'json' }).$type<GymPlates | null>(),
  /**
   * A lift's setup at this gym, "Seat 4 · pin 7" (gym.md "Setup notes"; migration 0032). Pulled and
   * pushed only while the server announces app-config `setupNotes` (data/sync.ts).
   */
  setupNotes: text('setupNotes', { mode: 'json' }).$type<SetupNotes | null>(),
});

export type GymRow = typeof gyms.$inferSelect;
