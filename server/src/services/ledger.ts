import type { Core } from '@strapi/strapi';

import { MAX_TOKENS } from './estimator';
import { hasFallbacks } from './estimator/anthropic';
import { callCostUsd, costUsd, dearestCostUsd } from './estimator/prices';

/**
 * The AI usage ledger, shared by every model call (typed meals, meal photos, labels, scale reads):
 * one row per attempt. It backs both limits:
 * - 60 estimates per owner per UTC day (rows with today's `localDate`);
 * - the month's total cost over all users, under AI_MONTHLY_BUDGET_USD (a SUM on `month`).
 * Every attempt first reserves a row at a conservative cost under a per-owner lock, so neither
 * limit can be raced past; the row is then corrected to the real usage.
 */

const MEAL = 'api::meal-entry.meal-entry';
const USAGE = 'api::ai-usage.ai-usage';
export const DAILY_LIMIT = 60;

/** How long a reservation for a clientId counts as an estimate still in progress. */
const IN_FLIGHT_MS = 2 * 60_000;

/** What a reservation is charged until the real usage is known: a long prompt (or a photo) and a full answer. */
const RESERVED_INPUT_TOKENS = 4_000;

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const utcMonth = (d = new Date()) => d.toISOString().slice(0, 7);
export const budgetUsd = () => {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD ?? 20);
  return Number.isFinite(n) && n >= 0 ? n : 20;
};

/**
 * This calendar month's (UTC) spend over all users: one SUM on the indexed `month` column. A row
 * without `month` (none are written, but a hand-made one could exist) counts too: the budget
 * fails closed.
 */
export const monthSpentUsd = async (strapi: Core.Strapi): Promise<number> => {
  const { tableName } = strapi.db.metadata.get(USAGE);
  const row = (await strapi.db
    .connection(tableName)
    .where((q) => q.where('month', utcMonth()).orWhereNull('month'))
    .sum({ total: 'cost_usd' })
    .first()) as { total: number | string | null } | undefined;
  return Number(row?.total ?? 0);
};

/** One estimate at a time per owner on this instance, so the limit checks and the reservation can't interleave. */
const locks = new Map<number, Promise<unknown>>();
const exclusive = async <T>(key: number, run: () => Promise<T>): Promise<T> => {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.catch(() => undefined);
  locks.set(key, settled);
  try {
    return await next;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
};

/**
 * The Claude connector's own limits on `log_meal` (M7b, mcp-write.md req. 16), on top of the
 * app's: estimates a day per user across all their grants, and MCP's share of the month's budget.
 */
export interface McpLimits {
  perDay: number;
  budgetShare: number;
}

/** This month's (UTC) spend by the Claude connector, over all users. */
export const mcpMonthSpentUsd = async (strapi: Core.Strapi): Promise<number> => {
  const { tableName } = strapi.db.metadata.get(USAGE);
  const row = (await strapi.db.connection(tableName).where('month', utcMonth()).where('channel', 'mcp').sum({ total: 'cost_usd' }).first()) as { total: number | string | null } | undefined;
  return Number(row?.total ?? 0);
};

export type Reservation = { id: number };
export type Refusal = 'saved' | 'in_flight' | 'daily_limit' | 'budget';

/**
 * Reserves one attempt for `ownerId`, under the owner's lock:
 * - with a `clientId`: `saved` when a meal with it exists (the create answers 409, unbilled), and
 *   `in_flight` when this owner's estimate for it is still running;
 * - `daily_limit` at 60 attempts today (UTC), `budget` when the month's spend is at the cap;
 * - with `mcp` (a `log_meal` from the Claude connector): `daily_limit` at `mcp.perDay` of its own
 *   estimates today, and `budget` when its spend this month reaches `mcp.budgetShare` of the budget.
 *   Its row is marked `channel: 'mcp'`. The app's limits above apply too, and always win;
 * - otherwise a ledger row at the worst-case cost of `model`.
 */
export async function reserve(
  strapi: Core.Strapi,
  { ownerId, clientId, model, mcp }: { ownerId: number; clientId: string | null; model: string; mcp?: McpLimits },
): Promise<Reservation | Refusal> {
  const usage = strapi.db.query(USAGE);
  return exclusive(ownerId, async () => {
    if (clientId) {
      const saved = await strapi.db.query(MEAL).findOne({ where: { clientId }, select: ['id'] });
      if (saved) return 'saved' as const;
      const running = await usage.findOne({
        where: { clientId, owner: { id: ownerId }, createdAt: { $gte: new Date(Date.now() - IN_FLIGHT_MS).toISOString() } },
        select: ['id'],
      });
      if (running) return 'in_flight' as const;
    }

    const today = await usage.count({ where: { owner: { id: ownerId }, localDate: utcDay() } });
    if (today >= DAILY_LIMIT) return 'daily_limit' as const;

    if ((await monthSpentUsd(strapi)) >= budgetUsd()) return 'budget' as const;

    if (mcp) {
      const ofMcp = await usage.count({ where: { owner: { id: ownerId }, localDate: utcDay(), channel: 'mcp' } });
      if (ofMcp >= mcp.perDay) return 'daily_limit' as const;
      if ((await mcpMonthSpentUsd(strapi)) >= budgetUsd() * mcp.budgetShare) return 'budget' as const;
    }

    return (await usage.create({
      data: {
        owner: ownerId,
        clientId,
        month: utcMonth(),
        localDate: utcDay(),
        inputTokens: 0,
        outputTokens: 0,
        // Worst case: a full answer, plus, where a fallback can run, a full rescue at the dearest price
        costUsd:
          costUsd(model, RESERVED_INPUT_TOKENS, MAX_TOKENS) + (hasFallbacks(model) ? dearestCostUsd(RESERVED_INPUT_TOKENS, MAX_TOKENS) : 0),
        model,
        channel: mcp ? 'mcp' : null,
      },
    })) as Reservation;
  });
}

type Usage = {
  inputTokens: number;
  outputTokens: number;
  attempts?: Array<{ model: string | null; inputTokens: number; outputTokens: number }>;
  servedBy?: string;
  fallback?: boolean;
};

/**
 * Corrects a reservation to the call's real usage. With no usage the call threw and may have been
 * billed: the reserved cost stays. A refusal before the model ran (400, 401, 403, 404) reports zero
 * usage, which releases the reservation.
 */
export async function settle(strapi: Core.Strapi, reservation: Reservation, model: string, usage: Usage | undefined): Promise<void> {
  if (!usage) return;
  await strapi.db.query(USAGE).update({
    where: { id: reservation.id },
    data: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: callCostUsd(model, usage),
      model: usage.fallback && usage.servedBy ? usage.servedBy : model,
    },
  });
}
