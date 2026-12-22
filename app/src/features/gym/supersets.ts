/**
 * Supersets in a session (supersets.md, #956): lifts done in alternating rounds. The draft keeps each
 * group by its lifts' keys (a plan slot's key, or an added lift's catalogue id), which are the
 * `exerciseId`s its sets save under, so a swap keeps the group. A session from a grouped plan day
 * starts with the day's groups; the user can pair two lifts that sit next to each other for this
 * session only (no plan write), and unpair them. Saved groups are pruned to lifts with a done
 * working set (pruneSupersets), so a group never names a skipped or untouched lift.
 */
import { planGroupOf, type SessionSuperset } from '@nokaru/shared';

import { REST_SECONDS } from './plan';
import { planRestSeconds } from './planDraft';

import { possibleSlots, slotOrder, workingSetLeft, type DraftSet, type GymDraft } from './draft';

export interface DraftGroup {
  /** 2–3 lift keys, in the order the rounds go. */
  lifts: string[];
  /** Between the lifts in a round (0: no timer; the "next" line names the partner). */
  restBetweenSec: number;
  /** After each round. */
  restAfterSec: number;
}

/** Contract bounds (supersets.md §1). */
export const REST_BETWEEN_MAX = 120;
export const REST_AFTER = { min: 15, max: 600 } as const;
export const MAX_GROUP = 3;

/** A lift's working rest: the plan lift's own, else the built-in plan's 90 s. */
export const liftRestSec = (d: GymDraft, key: string): number => planRestSeconds(d, key) ?? REST_SECONDS;

/**
 * The lifts a group can hold, in the order the day shows them: the plan's lifts still done this
 * session (Do later's order). v1 pairs plan lifts only: the day's "what's next" walks plan slots,
 * and added lifts come after them.
 */
export function liftOrder(d: GymDraft): string[] {
  const open = new Set(possibleSlots(d));
  return slotOrder(d).filter((s) => open.has(s));
}

const setsOf = (d: GymDraft, key: string): readonly DraftSet[] | null =>
  (d.exercises as Record<string, { sets: DraftSet[] } | undefined>)[key]?.sets ?? d.added?.find((a) => a.id === key)?.sets ?? null;

/** The group a lift is in, or null. */
export function groupOf(d: Pick<GymDraft, 'groups'>, key: string): DraftGroup | null {
  return d.groups?.find((g) => g.lifts.includes(key)) ?? null;
}

/** A lift with a working set still to do (warm-up-only and finished lifts can't be paired). */
const pairable = (d: GymDraft, key: string): boolean => {
  const sets = setsOf(d, key);
  return !!sets && sets.some((s) => !s.warmup) && workingSetLeft(sets);
};

/** The lift right after `key` it could pair with, or null (supersets.md §3: adjacent, neither paired, both with work left). */
export function pairPartner(d: GymDraft, key: string): string | null {
  const order = liftOrder(d);
  const at = order.indexOf(key);
  const next = at === -1 ? undefined : order[at + 1];
  if (next === undefined || groupOf(d, key) || groupOf(d, next)) return null;
  return pairable(d, key) && pairable(d, next) ? next : null;
}

/**
 * Pairs `key` with the next lift for this session. Rests, as nothing in the plan says (§2): none
 * between, the longer of the two lifts' own rests after a round. `d` itself when it can't pair.
 */
export function pairWithNext(d: GymDraft, key: string, restSecOf: (key: string) => number): GymDraft {
  const next = pairPartner(d, key);
  if (next === null) return d;
  const after = Math.max(REST_AFTER.min, Math.min(REST_AFTER.max, Math.max(restSecOf(key), restSecOf(next))));
  return { ...d, groups: [...(d.groups ?? []), { lifts: [key, next], restBetweenSec: 0, restAfterSec: after }] };
}

/** Unpairs the group `key` is in; the done sets stay as they are. */
export function unpair(d: GymDraft, key: string): GymDraft {
  if (!groupOf(d, key)) return d;
  const groups = (d.groups ?? []).filter((g) => !g.lifts.includes(key));
  const out: GymDraft = { ...d, groups };
  if (!groups.length) delete out.groups;
  return out;
}

/** A plan day's groups as the draft keeps them: plan lift keys to the draft's keys (the lifts' exerciseIds); only groups valid on that day. */
export function groupsFromPlanDay(day: {
  lifts: readonly { key: string; exerciseId: string }[];
  supersets?: readonly { keys: readonly string[]; restBetweenSec?: number; restAfterSec: number }[];
}): DraftGroup[] {
  const valid = planGroupOf(day);
  const idOf = new Map(day.lifts.map((l) => [l.key, l.exerciseId]));
  const out: DraftGroup[] = [];
  for (const g of day.supersets ?? []) {
    if (!g.keys.every((k) => valid.has(k))) continue;
    out.push({ lifts: g.keys.map((k) => idOf.get(k)!), restBetweenSec: g.restBetweenSec ?? 0, restAfterSec: g.restAfterSec });
  }
  return out;
}

/**
 * A session's saved groups for a new draft ("Do this again", §3): only the lifts the new session has,
 * and a group only while 2 or more of them remain. Rests as for a mid-session pairing.
 */
export function groupsForRepeat(saved: readonly SessionSuperset[] | null | undefined, d: GymDraft, restSecOf: (key: string) => number): DraftGroup[] {
  const have = new Set(liftOrder(d));
  const used = new Set<string>();
  const out: DraftGroup[] = [];
  for (const g of saved ?? []) {
    const lifts = g.exerciseIds.filter((id) => have.has(id) && !used.has(id));
    if (lifts.length < 2) continue;
    lifts.forEach((id) => used.add(id));
    const after = Math.max(REST_AFTER.min, Math.min(REST_AFTER.max, Math.max(...lifts.map(restSecOf))));
    out.push({ lifts: lifts.slice(0, MAX_GROUP), restBetweenSec: 0, restAfterSec: after });
  }
  return out;
}

/** A stored draft's groups, checked against its lifts: unknown keys, overlaps and short groups dropped. */
export function storedGroups(raw: unknown, keys: ReadonlySet<string>): DraftGroup[] {
  if (!Array.isArray(raw)) return [];
  const used = new Set<string>();
  const out: DraftGroup[] = [];
  for (const g of raw) {
    if (typeof g !== 'object' || g === null) continue;
    const { lifts, restBetweenSec, restAfterSec } = g as Record<string, unknown>;
    if (!Array.isArray(lifts) || typeof restBetweenSec !== 'number' || typeof restAfterSec !== 'number') continue;
    const ids = lifts.filter((k): k is string => typeof k === 'string' && keys.has(k) && !used.has(k));
    if (ids.length < 2 || ids.length > MAX_GROUP || new Set(ids).size !== ids.length) continue;
    ids.forEach((k) => used.add(k));
    out.push({
      lifts: ids,
      restBetweenSec: Math.max(0, Math.min(REST_BETWEEN_MAX, Math.round(restBetweenSec))),
      restAfterSec: Math.max(REST_AFTER.min, Math.min(REST_AFTER.max, Math.round(restAfterSec))),
    });
  }
  return out;
}

// --- Rounds (supersets.md §2) ------------------------------------------------------------------

const doneWorking = (sets: readonly DraftSet[]) => sets.filter((x) => x.done && !x.warmup).length;
const undoneWarmup = (sets: readonly DraftSet[]) => sets.some((x) => x.warmup && !x.done);

/** Where the day goes after a set of a grouped lift, and which rest runs before it. */
export interface GroupStep {
  /** The lift next (null: the group is done; the day's order takes over). */
  next: string | null;
  /** 'between': the partner, same round; 'after': a new round, or the group done; 'own': a lift left alone runs at its own rest. */
  rest: 'between' | 'after' | 'own';
}

/**
 * The group's next step after a set of `key` (supersets.md §2), or null when `key` isn't grouped.
 * Warm-ups first, lift by lift in group order, never alternated. Then rounds: after a working set
 * of X in round r, the next lift in group order (wrapping) with work left that hasn't done round r;
 * none, the round ended: the lift with work left and the fewest done sets (the first in group order).
 * Order follows the ticks: B2 before A2 just makes A2 next. A lift that is the only one with work
 * left runs alone at its own rest (uneven sets; in a tri-set the other two keep alternating).
 */
export function groupStep(d: GymDraft, key: string): GroupStep | null {
  const g = groupOf(d, key);
  if (!g) return null;
  const lifts = g.lifts.filter((k) => setsOf(d, k) !== null);
  const sets = (k: string) => setsOf(d, k)!;
  const left = lifts.filter((k) => workingSetLeft(sets(k)));
  if (left.length === 0) return { next: null, rest: 'after' };
  // Before round 1: warm-ups, lift by lift, from the one just ticked
  if (lifts.every((k) => doneWorking(sets(k)) === 0)) {
    const at = Math.max(0, lifts.indexOf(key));
    const warm = [...lifts.slice(at), ...lifts.slice(0, at)].find((k) => left.includes(k) && undoneWarmup(sets(k)));
    if (warm) return { next: warm, rest: 'own' };
    return { next: left[0]!, rest: 'own' };
  }
  if (left.length === 1) {
    // One lift left: finishing this round (between), the round just ended (after), or past the others' sets (alone, own rest)
    const lone = left[0]!;
    const n = doneWorking(sets(lone));
    const others = Math.max(...lifts.filter((k) => k !== lone).map((k) => doneWorking(sets(k))));
    return { next: lone, rest: n < doneWorking(sets(key)) ? 'between' : n === others ? 'after' : 'own' };
  }
  const r = doneWorking(sets(key));
  const at = lifts.indexOf(key);
  const after = [...lifts.slice(at + 1), ...lifts.slice(0, at + 1)];
  const same = after.find((k) => left.includes(k) && doneWorking(sets(k)) < r);
  if (same) return { next: same, rest: 'between' };
  const fewest = Math.min(...left.map((k) => doneWorking(sets(k))));
  return { next: left.find((k) => doneWorking(sets(k)) === fewest)!, rest: 'after' };
}

/** A grouped lift's rest after one of its sets: the group's between or after, or the lift's own. */
export function groupRestSec(d: GymDraft, key: string): number | undefined {
  const g = groupOf(d, key);
  const step = groupStep(d, key);
  if (!g || !step) return undefined;
  if (step.rest === 'between') return g.restBetweenSec;
  if (step.rest === 'after') return g.restAfterSec;
  return liftRestSec(d, step.next ?? key);
}

/** The group lift that was ticked last (by doneAt), or null when none has a done set. */
export function lastTickedInGroup(d: GymDraft, g: DraftGroup): string | null {
  let best: { k: string; at: number } | null = null;
  for (const k of g.lifts) for (const x of setsOf(d, k) ?? []) if (x.done && typeof x.doneAt === 'number' && (!best || x.doneAt > best.at)) best = { k, at: x.doneAt };
  return best?.k ?? null;
}
