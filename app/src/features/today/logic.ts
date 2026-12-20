/** Today's pure logic: targets, hero state, meal row status, and the log writes. */
import {
  CALORIE_FLOOR,
  computeTargets,
  emaTrend,
  localDateOf,
  milestones,
  type Profile,
} from '@nokaru/shared';

import { and, eq, isNull } from 'drizzle-orm';

import { now } from '@/data/clock';
import { enqueue } from '@/data/outbox';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import type { MealRow } from '@/data/queries';
import { mealEntries, savedMeals, type MealItem, type MealSource, type Slot } from '@/data/schema';
import { forgetSavedRest, savedRestOf } from '@/features/leftovers/savedFor';

/** Hero numbers scale with the font setting up to 1.6× (constraints: the 200% font check). */
export const HERO_MAX_SCALE = 1.6;

export const SLOTS: readonly Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const SLOT_LABEL: Record<Slot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};
export const nextSlot = (s: Slot): Slot => SLOTS[(SLOTS.indexOf(s) + 1) % SLOTS.length];

/** 1550 → "1,550". */
export const groupThousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** The calendar day before `localDate` (YYYY-MM-DD), by calendar arithmetic (no timezone). */
export function previousDate(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** "Saturday, Nov 28" for `at` in `tz`. */
export function dateLabel(at: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: tz }).format(
    new Date(at),
  );
}

/** "8:40 PM" for an ISO instant in `tz`. */
export function timeLabel(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso));
}

export interface DailyTargets {
  calories: number;
  proteinG: number;
}

/**
 * The day's targets: the profile's overrides when set, else computed from the
 * profile (start weight, as on the setup reveal). The calorie target never goes
 * below the floor for the user's formula basis, whatever the stored value says.
 * Null when the profile has no basis: never guess one.
 */
export function dailyTargets(p: Profile, asOf: string): DailyTargets | null {
  // formulaBasis (the server's name since #35); `sex` is the deprecated mirror, for one release
  const basis = p.formulaBasis ?? p.sex;
  if (!basis) return null;
  const computed = computeTargets(
    {
      formulaBasis: basis,
      birthDate: p.birthDate,
      heightCm: p.heightCm,
      weightKg: p.startWeightKg,
      activityLevel: p.activityLevel,
      goalWeightKg: p.goalWeightKg,
      // Version 1 until the user accepts the update (targets-v2.md §2): never a silent change
      targetsVersion: p.targetsVersion,
      // maintenance.md §2: no deficit in maintain (set only through app-config maintenanceGoal)
      goal: p.goal,
    },
    asOf,
  );
  return {
    calories: Math.max(p.calorieTarget ?? computed.calories, CALORIE_FLOOR[basis]),
    proteinG: p.proteinTargetG ?? computed.proteinG,
  };
}

export type HeroState =
  | { kind: 'left'; n: number }
  | { kind: 'at' }
  | { kind: 'over'; n: number };

/** Within ±50 of the target (once something is logged) reads "Right around your target". */
export const AT_TARGET_KCAL = 50;

export function heroState(eaten: number, target: number): HeroState {
  const diff = target - eaten;
  if (eaten > 0 && Math.abs(diff) <= AT_TARGET_KCAL) return { kind: 'at' };
  if (diff >= 0) return { kind: 'left', n: diff };
  // An estimate: say "~", rounded to 10.
  return { kind: 'over', n: Math.round(-diff / 10) * 10 };
}

export const totals = (meals: readonly Pick<MealRow, 'calories' | 'proteinG'>[]) =>
  meals.reduce<{ calories: number; proteinG: number }>(
    (acc, m) => ({ calories: acc.calories + (m.calories ?? 0), proteinG: acc.proteinG + (m.proteinG ?? 0) }),
    { calories: 0, proteinG: 0 },
  );

export type MealStatus = 'estimating' | 'queued' | 'estimated' | 'low' | 'failed' | 'limit' | 'exact';

/**
 * What a meal row shows. A meal with numbers is never "estimating", even while the
 * server-owned estimateStatus is still the local default 'pending' (a quick-log or
 * hand-entered meal: the server skips the estimate when calories are sent).
 */
export function mealStatus(m: Pick<MealRow, 'calories' | 'estimateStatus' | 'estimateError' | 'source'>, offline: boolean): MealStatus {
  if (m.estimateStatus === 'failed' && m.calories == null) return m.estimateError === 'daily_limit' ? 'limit' : 'failed';
  if (m.calories == null) return offline ? 'queued' : 'estimating';
  // Numbers added by hand after a failed estimate are the user's own.
  if (m.estimateStatus === 'failed') return 'exact';
  if (m.estimateStatus === 'low') return 'low';
  if (m.source === 'ai' || m.source === 'photo') return 'estimated';
  return 'exact';
}

/**
 * The meal row's amount eaten (`servings`, meal-finetune §H): "½ eaten" below the meal, "2×" or
 * "1½×" above it; null at exactly the meal.
 */
export function eatenText(servings: number | null | undefined): string | null {
  if (servings == null) return null;
  const s = Math.round(servings * 100) / 100;
  if (s === 1) return null;
  const named: Record<string, string> = { '0.75': '¾', '0.5': '½', '0.25': '¼', '1.5': '1½' };
  if (s < 1) return `${named[String(s)] ?? `${Math.round(s * 100)}%`} eaten`;
  return `${named[String(s)] ?? String(s)}×`;
}

/** The row's status line (copy deck: meal.status.*). */
export function statusLine(
  status: MealStatus,
  m: Pick<MealRow, 'calories' | 'proteinG'>,
  opts: { kcal?: boolean } = {},
): string {
  const kcal = groupThousands(m.calories ?? 0);
  const p = Math.round(m.proteinG ?? 0);
  // Without the kcal (Today's meal row shows it on the right already: UX deep dive #6)
  if (opts.kcal === false) {
    if (status === 'low') return 'Check items';
    if (status === 'estimated' || status === 'exact') return `${p} g protein`;
  }
  switch (status) {
    case 'estimating':
      return 'Estimating…';
    case 'queued':
      return 'Saved · will estimate when online';
    case 'failed':
      return "Couldn't estimate · add numbers";
    case 'limit':
      return 'Daily estimates used up · add numbers';
    case 'low':
      return `~${kcal} kcal · check items`;
    case 'estimated':
      return `~${kcal} kcal · ${p} g protein`;
    case 'exact':
      return `${kcal} kcal · ${p} g protein`;
  }
}

// ---------------------------------------------------------------------------
// Writes: a local row plus an outbox op (never awaits the network).

/** Logs a typed meal with no numbers: the server estimates it inside the create. */
export async function logTextMeal(
  db: Db,
  p: { text: string; slot: Slot; tz: string; at: number },
): Promise<string> {
  const clientId = newClientId();
  const at = new Date(p.at);
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: at.toISOString(),
      localDate: localDateOf(at, p.tz),
      slot: p.slot,
      description: p.text.trim(),
      calories: null,
      proteinG: null,
      source: 'ai',
    },
  });
  return clientId;
}

export interface ExactMeal {
  description: string;
  items?: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  source: MealSource;
  savedMeal?: string | null;
  recipe?: string | null;
}

/** Logs a quick-log (saved meal, or a copy of an earlier meal) with its numbers. */
export async function logExactMeal(db: Db, meal: ExactMeal, p: { slot: Slot; tz: string; at: number }): Promise<string> {
  const clientId = newClientId();
  const at = new Date(p.at);
  const payload: Record<string, unknown> = {
    eatenAt: at.toISOString(),
    localDate: localDateOf(at, p.tz),
    slot: p.slot,
    description: meal.description,
    calories: meal.calories,
    proteinG: meal.proteinG,
    source: meal.source,
  };
  if (meal.items && meal.items.length > 0) payload.items = meal.items;
  if (meal.savedMeal) payload.savedMeal = meal.savedMeal;
  if (meal.recipe) payload.recipe = meal.recipe;
  await enqueue(db, { entity: 'meal_entries', clientId, op: 'create', payload });
  return clientId;
}

/**
 * Deletes (tombstones) a meal; an unsent create is cancelled outright (outbox coalescing).
 * A meal logged from a leftover gives it back (meal-finetune §G): the server restores the
 * leftover, so a rest saved from this meal goes, as the leftover covers the whole rest again.
 */
export async function deleteMeal(db: Db, clientId: string): Promise<void> {
  const meal = db.select({ source: mealEntries.source, savedMeal: mealEntries.savedMeal }).from(mealEntries).where(eq(mealEntries.clientId, clientId)).get();
  await enqueue(db, { entity: 'meal_entries', clientId, op: 'delete' });
  if (meal?.source !== 'saved' || !meal.savedMeal) return;
  const fromLeftover = db
    .select({ id: savedMeals.clientId, expiresAt: savedMeals.expiresAt })
    .from(savedMeals)
    .where(and(eq(savedMeals.documentId, meal.savedMeal), eq(savedMeals.kind, 'leftover')))
    .get();
  if (!fromLeftover) return;
  // Shown again at once, offline too (the hide was local only), unless it has expired
  if (fromLeftover.expiresAt && Date.parse(fromLeftover.expiresAt) > now()) {
    db.update(savedMeals).set({ deletedAt: null }).where(eq(savedMeals.clientId, fromLeftover.id)).run();
  }
  const rest = savedRestOf(clientId);
  if (!rest) return;
  const live = db.select({ id: savedMeals.clientId }).from(savedMeals).where(and(eq(savedMeals.clientId, rest), isNull(savedMeals.deletedAt))).get();
  if (live) await enqueue(db, { entity: 'saved_meals', clientId: rest, op: 'delete' });
  forgetSavedRest(clientId);
}

/** A copy of an earlier meal as a quick-log: its numbers when it has them, else it is estimated again. */
export function copyOf(m: {
  description: string;
  items: MealItem[] | null;
  calories: number | null;
  proteinG: number | null;
  savedMeal: string | null;
  recipe: string | null;
}): ExactMeal {
  const source: MealSource = m.calories == null ? 'ai' : m.savedMeal ? 'saved' : m.recipe ? 'recipe' : 'manual';
  return {
    description: m.description,
    items: m.calories == null ? null : m.items,
    calories: m.calories,
    proteinG: m.calories == null ? null : m.proteinG,
    source,
    savedMeal: m.savedMeal,
    recipe: m.recipe,
  };
}

// ---------------------------------------------------------------------------
// Stat chips

/** The latest trend weight (kg), or null without weigh-ins. */
export function latestTrendKg(weights: readonly { localDate: string; weightKg: number }[]): number | null {
  const trend = emaTrend([...weights]);
  return trend.length ? trend[trend.length - 1].trendKg : null;
}

/** The next milestone toward the goal from `currentKg` (kg), or null when the goal is reached. */
export function nextMilestone(startKg: number, goalKg: number, currentKg: number): number | null {
  const down = goalKg < startKg;
  const eps = 0.005;
  for (const m of milestones(startKg, goalKg)) {
    if (down ? m < currentKg - eps : m > currentKg + eps) return m;
  }
  return null;
}
