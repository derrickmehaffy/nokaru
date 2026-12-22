import { sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';

import { createDb } from '../db';
import { mealsForDay } from '../queries';
import { dayOffs, mealEntries, outbox, savedMeals, syncState, weightEntries } from '../schema';
import { workoutSessions } from '@/features/gym/schema';
import { gyms } from '@/features/gyms/schema';
import { inclineFeedback } from '@/features/gym/inclineSchema';
import { checkIns } from '@/features/checkin/schema';
import { dailySteps } from '@/features/health/schema';

const NOW = '2026-11-28T12:00:00.000Z';

function meal(clientId: string, localDate: string, eatenAt: string, deletedAt: string | null = null) {
  return {
    clientId,
    localDate,
    eatenAt,
    slot: 'lunch' as const,
    description: 'Pasta with tomato sauce and peas',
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
      [
        'activity_sessions',
        'body_measurements',
        'body_photos',
        'check_ins',
        'daily_steps',
        'day_offs',
        'day_tags',
        'gyms',
        'incline_feedback',
        'kept_lifts',
        'meal_entries',
        'my_foods',
        'outbox',
        'pauses',
        'rekey_map',
        'saved_meals',
        'sleep_nights',
        'sync_state',
        'training_plans',
        'user_recipes',
        'warmup_templates',
        'water_entries',
        'weight_entries',
        'workout_sessions',
      ].sort(),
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

  it('tombstoned and live day-offs can share a localDate', () => {
    const db = createDb('memory');
    const row = (clientId: string, deletedAt: string | null) => ({
      clientId,
      localDate: '2026-11-28',
      updatedAt: NOW,
      deletedAt,
    });
    db.insert(dayOffs).values(row('b0000000-0000-4000-8000-000000000001', NOW)).run();
    expect(() =>
      db.insert(dayOffs).values(row('b0000000-0000-4000-8000-000000000002', null)).run(),
    ).not.toThrow();
  });

  it('two live day-offs on the same localDate are rejected', () => {
    const db = createDb('memory');
    const row = (clientId: string) => ({ clientId, localDate: '2026-11-28', updatedAt: NOW });
    db.insert(dayOffs).values(row('b0000000-0000-4000-8000-000000000001')).run();
    expect(() => db.insert(dayOffs).values(row('b0000000-0000-4000-8000-000000000002')).run()).toThrow();
  });

  it('two live check-ins for the same weekOf are rejected; a tombstone may share it', () => {
    const db = createDb('memory');
    const row = (clientId: string, deletedAt: string | null = null) => ({ clientId, weekOf: '2027-01-04', weekNo: 4, updatedAt: NOW, deletedAt });
    db.insert(checkIns).values(row('c1000000-0000-4000-8000-000000000001', NOW)).run();
    db.insert(checkIns).values(row('c1000000-0000-4000-8000-000000000002')).run();
    expect(() => db.insert(checkIns).values(row('c1000000-0000-4000-8000-000000000003')).run()).toThrow();
  });

  it('two live rows on the same localDate are rejected locally (partial unique index); a tombstone may share it', () => {
    const db = createDb('memory');
    const row = (clientId: string, deletedAt: string | null = null) => ({
      clientId,
      localDate: '2026-11-28',
      steps: 4200,
      source: 'health_connect' as const,
      updatedAt: NOW,
      deletedAt,
    });
    db.insert(dailySteps).values(row('d1000000-0000-4000-8000-000000000001', NOW)).run();
    db.insert(dailySteps).values(row('d1000000-0000-4000-8000-000000000002')).run();
    expect(() => db.insert(dailySteps).values(row('d1000000-0000-4000-8000-000000000003')).run()).toThrow();
  });

  it('migrated tables match schema.ts (drift guard)', () => {
    const db = createDb('memory');
    for (const table of [mealEntries, weightEntries, savedMeals, dayOffs, outbox, syncState, workoutSessions, gyms, inclineFeedback, checkIns, dailySteps]) {
      const cfg = getTableConfig(table);
      const actual = db
        .all<{ name: string }>(sql.raw(`pragma table_info('${cfg.name}')`))
        .map((c) => c.name)
        .sort();
      expect(actual).toEqual(cfg.columns.map((c) => c.name).sort());
      const idx = db
        .all<{ name: string }>(sql.raw(`pragma index_list('${cfg.name}')`))
        .map((i) => i.name)
        .filter((n) => !n.startsWith('sqlite_autoindex'))
        .sort();
      const expected = [
        ...cfg.indexes.map((i) => i.config.name),
        ...cfg.columns.filter((c) => c.isUnique).map((c) => c.uniqueName ?? ''),
      ].sort();
      expect(idx).toEqual(expected);
    }
  });
});
