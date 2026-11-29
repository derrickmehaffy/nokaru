import { sql } from 'drizzle-orm';

import { createDb } from '../db';
import { mealsForDay } from '../queries';
import { mealEntries } from '../schema';

const NOW = '2026-11-28T12:00:00.000Z';

function meal(clientId: string, localDate: string, eatenAt: string, deletedAt: string | null = null) {
  return {
    clientId,
    localDate,
    eatenAt,
    slot: 'lunch' as const,
    description: 'Greek yogurt with berries',
    source: 'manual' as const,
    updatedAt: NOW,
    deletedAt,
  };
}

describe('local database', () => {
  it('migrations create all tables', () => {
    const db = createDb('memory');
    const rows = db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name != '__drizzle_migrations'`,
    );
    const names = rows.map((r) => r.name).sort();
    expect(names).toEqual(
      ['day_offs', 'meal_entries', 'outbox', 'recipes', 'saved_meals', 'sync_state', 'weight_entries'].sort(),
    );
  });

  it('meal_entries query by localDate excludes tombstoned rows', () => {
    const db = createDb('memory');
    db.insert(mealEntries)
      .values([
        meal('a0000000-0000-4000-8000-000000000001', '2026-11-28', '2026-11-28T18:00:00.000Z'),
        meal('a0000000-0000-4000-8000-000000000002', '2026-11-28', '2026-11-28T13:00:00.000Z'),
        meal('a0000000-0000-4000-8000-000000000003', '2026-11-28', '2026-11-28T15:00:00.000Z', NOW),
        meal('a0000000-0000-4000-8000-000000000004', '2026-11-27', '2026-11-27T13:00:00.000Z'),
      ])
      .run();

    const rows = mealsForDay(db, '2026-11-28');
    expect(rows.map((r) => r.clientId)).toEqual([
      'a0000000-0000-4000-8000-000000000002',
      'a0000000-0000-4000-8000-000000000001',
    ]);
  });
});
