/**
 * Weight logging and the trend hero (task E1, the phase-1 cut of Progress).
 *
 * Exactness (QA 5.1): a weight typed in lb is stored as the shared `lbToKg` (3 dp), and
 * shown with the shared `formatWeight`, which rounds back to one decimal. Every tenth of
 * a pound survives that round trip exactly (see the property test).
 */
import { dailyWeighIns, emaTrend, kgToLb, lbToKg, localDateOf, type Units } from '@nokaru/shared';

import type { UnitPrefs } from '@/units/display';
import { weightFigure, weightSpoken, weightText } from '@/units/weight';
import Storage from 'expo-sqlite/kv-store';

import { readStoredUserId, START_SEEDED_KEY } from '@/auth/accountGuard';
import type { Db } from '@/data/db';
import { newClientId, stableClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { hasAnyWeighIn } from '@/data/queries';
import { dropImportedTwins } from '@/features/health/readWeights';

/** Below this many weigh-in days, the trend is only a running mean: say so. */
export const TREND_MIN_WEIGH_INS = 3;

/** The shared WeightKg bounds (exclusive). */
const KG_MIN = 20;
const KG_MAX = 400;

/** What the field accepts while typing: up to 3 digits, one decimal point, one decimal. */
export function weightInput(s: string): string {
  const clean = s.replace(',', '.').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = clean.split('.');
  if (rest.length === 0) return whole.slice(0, 3);
  return `${whole.slice(0, 3)}.${rest.join('').slice(0, 1)}`;
}

/** A typed weight in the user's units → kg as stored (3 dp), or null when it isn't one. */
export function parseWeight(text: string, units: Units): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d)?$/.test(s)) return null;
  const n = Number(s);
  const kg = units === 'imperial' ? lbToKg(n) : Math.round(n * 1000) / 1000;
  return kg > KG_MIN && kg < KG_MAX ? kg : null;
}

/** "200.4" (no unit) for display beside a separate unit label. */
export const bareWeight = (kg: number, units: Units) => weightFigure(kg, units);
export const unitWord = (units: Units) => (units === 'imperial' ? 'lb' : 'kg');

/** Logs a weigh-in: a local row plus an outbox op (never awaits the network). */
export async function logWeight(
  db: Db,
  p: { weightKg: number; tz: string; at: number; clientId?: string },
): Promise<string> {
  const clientId = p.clientId ?? newClientId();
  const at = new Date(p.at);
  await enqueue(db, {
    entity: 'weight_entries',
    clientId,
    op: 'create',
    payload: {
      measuredAt: at.toISOString(),
      localDate: localDateOf(at, p.tz),
      weightKg: p.weightKg,
      source: 'manual',
      externalId: null,
    },
  });
  // A scale's weigh-in for the same moment came in from Health Connect: the typed one wins (P3)
  await dropImportedTwins(db, { at: p.at, weightKg: p.weightKg, clientId });
  return clientId;
}

/**
 * What Progress says after a save (#1136): it's saved, and on a day that already had a weigh-in,
 * which one counts. The day's weigh-in is the shared pick (weight-trend.md A2, unchanged): a typed
 * one beats a Health Connect import, then the earliest. `day` is every live weigh-in of the saved
 * one's date, the saved one included; `savedAt` is its measuredAt.
 */
export function savedWeighInLine(
  day: readonly { weightKg: number; measuredAt: string; manual: boolean }[],
  savedAt: string,
  prefs: UnitPrefs,
): { text: string; spoken: string } {
  const saved = day.find((w) => w.measuredAt === savedAt);
  const pick = dailyWeighIns(day.map((w) => ({ ...w, localDate: 'day' })))[0];
  if (!saved || !pick) return { text: 'Saved.', spoken: 'Saved.' };
  const head = { text: `Saved ${weightText(saved.weightKg, prefs)}.`, spoken: `Saved ${weightSpoken(saved.weightKg, prefs)}.` };
  if (day.length < 2) return head;
  if (pick.measuredAt === savedAt) {
    const tail = " It counts as today's weigh-in.";
    return { text: head.text + tail, spoken: head.spoken + tail };
  }
  return {
    text: `${head.text} Today's weigh-in stays ${weightText(pick.weightKg, prefs)}, the first one you logged.`,
    spoken: `${head.spoken} Today's weigh-in stays ${weightSpoken(pick.weightKg, prefs)}, the first one you logged.`,
  };
}

export interface TrendSummary {
  /** The latest trend weight (kg), or null with no weigh-ins. */
  trendKg: number | null;
  /** Weigh-in days counted by the trend. */
  days: number;
  /** "Down 2.2 lb", "Up 0.4 lb" or "No change", against the start weight; null without a trend. */
  change: string | null;
}

/** The hero's numbers from the weigh-ins (any order) and the profile's start weight. */
export function trendSummary(
  weights: readonly { localDate: string; weightKg: number }[],
  startKg: number | null,
  units: Units,
  showBoth = false,
): TrendSummary {
  const trend = emaTrend([...weights]);
  if (trend.length === 0) return { trendKg: null, days: 0, change: null };
  const trendKg = trend[trend.length - 1].trendKg;
  let change: string | null = null;
  if (startKg != null) {
    const diffKg = startKg - trendKg;
    // Compare what is shown (one decimal in the user's units), so "0.0" never reads "Down".
    const shown = units === 'imperial' ? Math.round(kgToLb(Math.abs(diffKg)) * 10) / 10 : Math.round(Math.abs(diffKg) * 10) / 10;
    change = shown === 0 ? 'No change' : `${diffKg > 0 ? 'Down' : 'Up'} ${weightText(Math.abs(diffKg), { units, showBoth })}`;
  }
  return { trendKg, days: trend.length, change };
}

/** "Nov 28" for a YYYY-MM-DD (calendar date, no timezone shift). */
export function shortDate(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

// ---------------------------------------------------------------------------
// The start weight as the first weigh-in (once).

/** kv: the account (auth.userId) whose start weight was already logged on this device. */
export { START_SEEDED_KEY };

/**
 * After setup saves the profile: log the start weight as the first weigh-in, once.
 * Skipped when it was already done for this account on this device, or when any
 * weigh-in exists locally (tombstones too: a re-run of setup, or data already pulled).
 * Its clientId is derived from the account (`stableClientId`), so a reinstall that seeds it
 * again before pulling can't create a second row on the server.
 * Returns whether it logged one.
 */
export async function seedStartWeighIn(
  db: Db,
  p: { startWeightKg: number; timezone: string; at: number },
): Promise<boolean> {
  const stored = readStoredUserId();
  const userId = stored.ok ? stored.value : null;
  const account = userId ?? 'local';
  const mark = () => {
    try {
      Storage.setItemSync(START_SEEDED_KEY, account);
    } catch (e) {
      console.warn('progress: could not record the start weigh-in', e);
    }
  };
  try {
    if (Storage.getItemSync(START_SEEDED_KEY) === account) return false;
  } catch {
    // unreadable: fall back to the table check
  }
  if (hasAnyWeighIn(db)) {
    mark();
    return false;
  }
  // One start weigh-in per account, even across reinstalls: a clientId derived from the
  // account makes a second create a 409 that sync resolves to the existing row.
  const clientId = userId ? await stableClientId(`start-weight:${userId}`) : undefined;
  await logWeight(db, { weightKg: p.startWeightKg, tz: p.timezone, at: p.at, clientId });
  mark();
  return true;
}
