/**
 * Ranking recipes by the food profile (docs/contracts/food-profile.md §5). Everything runs on the
 * phone; nothing about the answers goes anywhere. Matching is the shared module's (`matchLines`,
 * `matchAvoidItem` in `@nokaru/shared`), word-based, never a pattern built from the user's text.
 *
 * - **Left out:** a full match for a protein or dairy item rated `avoid`, or for an avoided item
 *   with scope `any`.
 * - **Lower:** a minor match for those; any match for scope `visible` or `plain`; any match for an
 *   item rated `hiddenOnly`.
 * - **Higher:** a full match for a protein rated `love` or `like`; prep minutes within
 *   `weeknightMinutes`.
 * - Values this app doesn't know (a newer rating, scope or item) are ignored (§2).
 * - `cuisines`, `equipment`, `spice` and `textures` aren't used yet (recipes have no such tags).
 */
import { DAIRY_WORDS, matchAvoidItem, matchLines, PROTEIN_WORDS, type MatchStrength, type Recipe, type WordRow } from '@nokaru/shared';

import type { FoodProfile, Rated } from './schema';

export interface Suit {
  /** Left out of "Suits you". */
  out: boolean;
  /** Sorted after the rest. */
  lower: boolean;
  /** A protein rated love or like, fully matched: "Matches what you like". */
  liked: boolean;
  /** Prep minutes within the weeknight answer. */
  quick: boolean;
}

const NEUTRAL: Suit = { out: false, lower: false, liked: false, quick: false };

type Rule = { kind: 'avoid' | 'lower' | 'liked'; match: (lines: readonly string[]) => MatchStrength | null };

function ratedRules(list: readonly Rated[] | null, table: Readonly<Record<string, WordRow>>, likes: boolean): Rule[] {
  const out: Rule[] = [];
  for (const { item, rating } of list ?? []) {
    const words = Object.prototype.hasOwnProperty.call(table, item) ? table[item] : undefined;
    if (!words) continue;
    const match = (lines: readonly string[]) => matchLines(lines, words);
    if (rating === 'avoid') out.push({ kind: 'avoid', match });
    else if (rating === 'hiddenOnly') out.push({ kind: 'lower', match });
    else if (likes && (rating === 'love' || rating === 'like')) out.push({ kind: 'liked', match });
  }
  return out;
}

function strongest(lines: readonly string[], item: string): MatchStrength | null {
  let best: MatchStrength | null = null;
  for (const line of lines) {
    const m = matchAvoidItem(line, item);
    if (m === 'full') return 'full';
    if (m) best = m;
  }
  return best;
}

/** The profile's rules, built once per profile; null when nothing in it ranks. */
export function rankerOf(p: FoodProfile | null): ((r: Recipe) => Suit) | null {
  if (!p) return null;
  const rules: Rule[] = [...ratedRules(p.proteins, PROTEIN_WORDS, true), ...ratedRules(p.dairy, DAIRY_WORDS, false)];
  for (const { item, scope } of p.avoid ?? []) {
    const match = (lines: readonly string[]) => strongest(lines, item);
    if (scope === 'any') rules.push({ kind: 'avoid', match });
    else if (scope === 'visible' || scope === 'plain') rules.push({ kind: 'lower', match });
  }
  const minutes = p.weeknightMinutes;
  if (rules.length === 0 && minutes === null) return null;

  // Per recipe object: an edited recipe of yours is a new object, so it's matched again
  const cache = new WeakMap<Recipe, Suit>();
  return (r: Recipe) => {
    const hit = cache.get(r);
    if (hit) return hit;
    const lines = r.ingredients.map((i) => i.name);
    const s: Suit = { ...NEUTRAL, quick: minutes !== null && r.prepMinutes > 0 && r.prepMinutes <= minutes };
    for (const rule of rules) {
      const m = rule.match(lines);
      if (!m) continue;
      if (rule.kind === 'avoid') {
        if (m === 'full') s.out = true;
        else s.lower = true;
      } else if (rule.kind === 'lower') s.lower = true;
      else if (m === 'full') s.liked = true;
    }
    cache.set(r, s);
    return s;
  };
}

/** Higher first: the points a recipe that isn't lower gets (a liked protein, a weeknight time). */
export const suitPoints = (s: Suit): number => (s.lower ? -1 : (s.liked ? 2 : 0) + (s.quick ? 1 : 0));
