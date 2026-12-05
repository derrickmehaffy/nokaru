import type { Core } from '@strapi/strapi';

import { budgetUsd, monthSpentUsd } from '../../../../services/ledger';
import { errorCounts } from '../lib/error-counter';

/** The weekly window the page can ask for. Anything else is refused (an enum, never SQL). */
export const RANGES = { '4w': 4, '12w': 12, '26w': 26 } as const;
export type Range = keyof typeof RANGES;
export const DAYS = 30;
export const CACHE_MS = 5 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

type Knex = Core.Strapi['db']['connection'];
type Query = ReturnType<Knex>;
type Row = Record<string, unknown>;
type Day = { date: string; count: number };

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Monday (UTC) of the week of `d`. */
const mondayOf = (d: Date) => {
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
  return m;
};
/** The last `n` days, oldest first, as YYYY-MM-DD (UTC). */
const lastDays = (now: Date, n: number) => Array.from({ length: n }, (_, i) => iso(new Date(now.getTime() - (n - 1 - i) * DAY_MS)));

/** Fills a fixed list of keys from GROUP BY rows: every key present, 0 where nothing was counted. */
const fill = (keys: string[], rows: Row[], key: string, value = 'n') => {
  const by = new Map(rows.map((r) => [String(r[key]), Number(r[value] ?? 0)]));
  return keys.map((k) => ({ date: k, count: by.get(k) ?? 0 }));
};

/**
 * Anonymous, bounded aggregates for the Stats page (plan N3). Every query:
 * - is one GROUP BY (or COUNT) over a **fixed window**, with the window bound as a parameter;
 * - returns **no per-user rows** (no ids, emails or names; counts and sums only);
 * - runs under a statement timeout on Postgres.
 * The answer is cached for 5 minutes per range.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const cache = new Map<Range, { at: number; value: unknown }>();
  const knex = (): Knex => strapi.db.connection;
  const client = () => String(strapi.db.dialect.client);
  const table = (uid: string) => strapi.db.metadata.get(uid).tableName;
  /** A timestamp bound as the column stores it: SQLite keeps milliseconds, Postgres a timestamp. */
  const at = (d: Date) => (client() === 'sqlite' ? d.getTime() : d);
  /**
   * The UTC day of a timestamp column, as YYYY-MM-DD. SQLite keeps milliseconds; Postgres a
   * `timestamp(6)` without time zone holding UTC (Strapi's `datetime`), so it's read as is: an
   * `AT TIME ZONE` would shift it by the session's zone. `column` is a fixed name, never input.
   */
  const dayOf = (column: string) => (client() === 'sqlite' ? `date(${column} / 1000, 'unixepoch')` : `to_char(${column}, 'YYYY-MM-DD')`);

  const run = async <T>(work: (k: Knex) => Promise<T>): Promise<T> => {
    if (client() !== 'postgres') return work(knex());
    return knex().transaction(async (trx: Knex) => {
      await trx.raw("SET LOCAL statement_timeout = '5s'");
      return work(trx);
    }) as Promise<T>;
  };

  const compute = (range: Range, now: Date) =>
    run(async (k) => {
      const weeks = RANGES[range];
      const firstMonday = mondayOf(new Date(now.getTime() - (weeks - 1) * 7 * DAY_MS));
      const weekKeys = Array.from({ length: weeks }, (_, i) => iso(new Date(firstMonday.getTime() + i * 7 * DAY_MS)));
      const days = lastDays(now, DAYS);
      const fromDay = days[0];

      // Users by role (a COUNT per role name through the ORM: no rows)
      const roles = (await strapi.db.query('plugin::end-users.role').findMany({ select: ['name'] })) as Array<{ name: string }>;
      const byRole: Record<string, number> = {};
      for (const { name } of roles) byRole[name] = (await strapi.db.query('plugin::end-users.user').count({ where: { roles: { name } } })) as number;
      const totalUsers = (await strapi.db.query('plugin::end-users.user').count()) as number;

      // Sign-ups per day over the weeks, bucketed into ISO weeks here
      const users = table('plugin::end-users.user');
      const signupDays = (await k(users)
        .select(k.raw(`${dayOf('created_at')} as d`))
        .count({ n: '*' })
        .where('created_at', '>=', at(firstMonday))
        .groupByRaw(dayOf('created_at'))) as Row[];
      const perWeek = new Map(weekKeys.map((w) => [w, 0]));
      for (const r of signupDays) {
        const w = iso(mondayOf(new Date(`${String(r.d)}T00:00:00Z`)));
        if (perWeek.has(w)) perWeek.set(w, (perWeek.get(w) ?? 0) + Number(r.n));
      }

      // Weekly active users: distinct users with a session used in the last 7 days
      const sessions = table('plugin::end-users.session');
      const [{ n: wau }] = (await k(sessions)
        .countDistinct({ n: 'user_id' })
        .where('updated_at', '>=', at(new Date(now.getTime() - 7 * DAY_MS)))) as Row[];

      // Meals, weigh-ins and failed estimates per day, by the user's own local date (live rows only)
      const perDay = async (uid: string, extra?: (q: Query) => Query) => {
        let q: Query = k(table(uid)).select('local_date').count({ n: '*' }).where('local_date', '>=', fromDay).whereNull('deleted_at');
        if (extra) q = extra(q);
        return fill(days, (await q.groupBy('local_date')) as Row[], 'local_date');
      };
      const meals = await perDay('api::meal-entry.meal-entry');
      const weighIns = await perDay('api::weight-entry.weight-entry');
      const failed = await perDay('api::meal-entry.meal-entry', (q) => q.where('estimate_status', 'failed'));

      // Estimator calls and cost per day, from the usage ledger
      const usage = (await k(table('api::ai-usage.ai-usage'))
        .select('local_date')
        .count({ n: '*' })
        .sum({ cost: 'cost_usd' })
        .where('local_date', '>=', fromDay)
        .groupBy('local_date')) as Row[];
      const usageBy = new Map(usage.map((r) => [String(r.local_date), r]));
      const estimator = days.map((date) => ({
        date,
        calls: Number(usageBy.get(date)?.n ?? 0),
        costUsd: Math.round(Number(usageBy.get(date)?.cost ?? 0) * 10_000) / 10_000,
      }));

      return {
        generatedAt: now.toISOString(),
        range,
        users: { total: totalUsers, byRole },
        signupsPerWeek: weekKeys.map((week) => ({ week, count: perWeek.get(week) ?? 0 })),
        weeklyActiveUsers: Number(wau ?? 0),
        mealsPerDay: meals as Day[],
        weighInsPerDay: weighIns as Day[],
        failedEstimatesPerDay: failed as Day[],
        estimatorPerDay: estimator,
        estimatorMonth: { spentUsd: Math.round((await monthSpentUsd(strapi)) * 100) / 100, budgetUsd: budgetUsd() },
      };
    });

  return {
    /** The aggregates for `range`, from the 5-minute cache when fresh. The 5xx counts are live. */
    async get(range: Range, now = new Date()) {
      const hit = cache.get(range);
      let value = hit && now.getTime() - hit.at < CACHE_MS ? hit.value : undefined;
      if (!value) {
        value = await compute(range, now);
        cache.set(range, { at: now.getTime(), value });
      }
      return { ...(value as object), errors5xx: errorCounts() };
    },
    clearCache() {
      cache.clear();
    },
  };
};
