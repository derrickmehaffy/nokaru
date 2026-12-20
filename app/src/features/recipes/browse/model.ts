/**
 * The Recipes browse model (option B, part A; UX audit R1–R9): search, the filters, the sorts and
 * the empty state's "Remove X". Everything runs on the phone over the library already loaded;
 * nothing here is sent to the server. {@link recipeQueryOf} shows how the fixed public fields would
 * map onto `RecipeQuery` if filtering ever moves to the server (that needs a Security check first,
 * per #603).
 *
 * Within a group the choices match any; across groups they must all match.
 */
import { EQUIPMENT, equipmentFits, freezesWell, keepsAtLeast, type Recipe } from '@nokaru/shared';

import type { RecipeQuery } from '@/api/recipes';

import { LABELS as FOOD_LABELS } from '@/features/foodProfile/copy';
import { suitPoints, type Suit } from '@/features/foodProfile/ranking';

import { fitOf, type Left, type RecipeTag } from '../logic';
import type { Made } from './made';

export type MealTag = Extract<RecipeTag, 'breakfast' | 'lunch' | 'dinner' | 'snack'>;
export type GoodFor = Extract<RecipeTag, 'meal-prep' | 'protein-powder'>;
export type TimeCap = 15 | 30 | 45;
export type KcalBand = 'le300' | '300to500' | '500to700' | '700plus';
export type ProteinMin = 20 | 30 | 40;
export type MineKey = 'favourites' | 'madeBefore' | 'mine';
export type SortKey = 'suits' | 'bestFit' | 'protein' | 'quickest' | 'az' | 'madeMost';
export type Equipment = (typeof EQUIPMENT)[number];
/** "Keeps N+ days" (recipe-equipment.md §1: 7 is "a week or more"). */
export type KeepsMin = 3 | 5 | 7;

export interface BrowseFilters {
  meals: MealTag[];
  /** From prep minutes only, never the `quick` tag. Null: any. */
  time: TimeCap | null;
  kcal: KcalBand[];
  protein: ProteinMin | null;
  highProtein: boolean;
  /** Only shown, and only applied, with targets. */
  fitsToday: boolean;
  /** Words that must each be in some ingredient. */
  includes: string[];
  /** Words none of the ingredients may have. */
  leaveOut: string[];
  goodFor: GoodFor[];
  mine: MineKey[];
  /**
   * "Equipment I have" (recipe-equipment.md §2, `equipmentFits`): only recipes whose needs are all
   * in here. Empty is off. A recipe whose needs aren't known never fits while it's on.
   */
  equipment: Equipment[];
  /** Only recipes known to keep at least this many days (`keepsAtLeast`). Null: any. */
  keeps: KeepsMin | null;
  /** Only recipes known to freeze well (`freezesWell`). */
  freezes: boolean;
}

export const NO_FILTERS: BrowseFilters = {
  meals: [],
  time: null,
  kcal: [],
  protein: null,
  highProtein: false,
  fitsToday: false,
  includes: [],
  leaveOut: [],
  goodFor: [],
  mine: [],
  equipment: [],
  keeps: null,
  freezes: false,
};

/** What matching needs beyond the recipe: today's room, favourites, times made, yours or not. */
export interface BrowseContext {
  left: Left | null;
  favourites: ReadonlySet<string>;
  made: ReadonlyMap<string, Made>;
  isMine: (r: Recipe) => boolean;
  /**
   * The food profile's ranking (food-profile.md §5), only while sorting by "Suits you": recipes it
   * leaves out don't match, and the rest sort by it. Absent otherwise.
   */
  suit?: ((r: Recipe) => Suit) | null;
}

export const MEALS: readonly { tag: MealTag; label: string }[] = [
  { tag: 'breakfast', label: 'Breakfast' },
  { tag: 'lunch', label: 'Lunch' },
  { tag: 'dinner', label: 'Dinner' },
  { tag: 'snack', label: 'Snack' },
];
export const TIMES: readonly TimeCap[] = [15, 30, 45];
export const KCAL_BANDS: readonly { band: KcalBand; label: string }[] = [
  { band: 'le300', label: 'Up to 300 kcal' },
  { band: '300to500', label: '300–500 kcal' },
  { band: '500to700', label: '500–700 kcal' },
  { band: '700plus', label: '700+ kcal' },
];
export const PROTEIN_MINS: readonly ProteinMin[] = [20, 30, 40];
export const GOOD_FOR: readonly { tag: GoodFor; label: string }[] = [
  { tag: 'meal-prep', label: 'Meal prep' },
  { tag: 'protein-powder', label: 'Protein powder' },
];
export const MINE: readonly { key: MineKey; label: string }[] = [
  { key: 'favourites', label: 'Favourites' },
  { key: 'madeBefore', label: 'Made before' },
  { key: 'mine', label: 'My recipes' },
];
export const EQUIPMENT_CHOICES: readonly { key: Equipment; label: string }[] = EQUIPMENT.map((key) => ({ key, label: FOOD_LABELS[key] ?? key }));
export const KEEPS_MINS: readonly KeepsMin[] = [3, 5, 7];
export const keepsLabel = (n: KeepsMin) => (n === 7 ? 'Keeps a week or more' : `Keeps ${n}+ days`);
export const FREEZES_LABEL = 'Freezes well';
const equipmentLabel = (e: Equipment) => EQUIPMENT_CHOICES.find((x) => x.key === e)!.label;

export const SORTS: readonly { key: SortKey; label: string }[] = [
  { key: 'suits', label: 'Suits you' },
  { key: 'bestFit', label: 'Best fit for today' },
  { key: 'protein', label: 'Most protein per 100 kcal' },
  { key: 'quickest', label: 'Quickest' },
  { key: 'az', label: 'A–Z' },
  { key: 'madeMost', label: 'Made most' },
];

export const timeLabel = (n: TimeCap) => `${n} min or less`;
export const proteinLabel = (n: ProteinMin) => `${n} g protein or more`;
const mealLabel = (m: MealTag) => MEALS.find((x) => x.tag === m)!.label;
const bandLabel = (b: KcalBand) => KCAL_BANDS.find((x) => x.band === b)!.label;
export const sortLabel = (s: SortKey) => SORTS.find((x) => x.key === s)!.label;

/** "High protein": at least this many grams of protein per 100 kcal (R-Q1). */
export const HIGH_PROTEIN_PER_100 = 8;

/** Lower case, no accents, single spaces: "Crème BRÛLÉE " → "creme brulee". */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
const words = (q: string) => normalize(q).split(' ').filter(Boolean);

/** Grams of protein per 100 kcal. */
export const proteinPer100 = (r: Pick<Recipe, 'caloriesPerServing' | 'proteinPerServing'>) => (r.proteinPerServing * 100) / r.caloriesPerServing;
// Compared without division, so 24 g in 300 kcal is exactly 8 per 100.
const isHighProtein = (r: Recipe) => r.proteinPerServing * 100 >= HIGH_PROTEIN_PER_100 * r.caloriesPerServing;

/**
 * Whether the per-serving numbers are known. A recipe of yours still waiting for its numbers has 0
 * calories (the library's are always positive): number filters leave it out and sorts put it last.
 */
const known = (r: Recipe) => r.caloriesPerServing > 0;

/** Prep minutes, or null when unknown (a recipe of yours saved without minutes has 0). */
const minutesOf = (r: Recipe) => (r.prepMinutes > 0 ? r.prepMinutes : null);

function inBand(kcal: number, b: KcalBand): boolean {
  if (b === 'le300') return kcal <= 300;
  if (b === '300to500') return kcal > 300 && kcal <= 500;
  if (b === '500to700') return kcal > 500 && kcal <= 700;
  return kcal > 700;
}

/** Whether `r` matches the search and every filter group. */
export function matches(r: Recipe, f: BrowseFilters, query: string, c: BrowseContext): boolean {
  if (c.suit?.(r).out) return false;
  const ingredients = r.ingredients.map((i) => normalize(i.name));
  const q = words(query);
  if (q.length > 0) {
    const hay = [normalize(r.title), ...ingredients].join(' \n ');
    if (!q.every((w) => hay.includes(w))) return false;
  }
  if (f.meals.length > 0 && !f.meals.some((m) => r.tags.includes(m))) return false;
  if (f.time !== null) {
    const m = minutesOf(r);
    if (m === null || m > f.time) return false;
  }
  const numberFilter = f.kcal.length > 0 || f.protein !== null || f.highProtein || (f.fitsToday && !!c.left);
  if (numberFilter && !known(r)) return false;
  if (f.kcal.length > 0 && !f.kcal.some((b) => inBand(r.caloriesPerServing, b))) return false;
  if (f.protein !== null && r.proteinPerServing < f.protein) return false;
  if (f.highProtein && !isHighProtein(r)) return false;
  if (f.fitsToday && c.left && !fitOf(r, c.left).fits) return false;
  if (f.includes.some((w) => !ingredients.some((i) => i.includes(normalize(w))))) return false;
  if (f.leaveOut.some((w) => ingredients.some((i) => i.includes(normalize(w))))) return false;
  if (f.goodFor.length > 0 && !f.goodFor.some((g) => r.tags.includes(g))) return false;
  // recipe-equipment.md §2: the shared rules, so the connector's find_recipes answers the same.
  // Null is "not known": it never passes a filter that is on, and it's never read as a "no".
  if (!equipmentFits(r.equipment ?? null, f.equipment)) return false;
  if (f.keeps !== null && !keepsAtLeast(r, f.keeps)) return false;
  if (f.freezes && !freezesWell(r)) return false;
  if (f.mine.length > 0) {
    const ok = f.mine.some((k) => (k === 'favourites' ? c.favourites.has(r.documentId) : k === 'madeBefore' ? (c.made.get(r.documentId)?.count ?? 0) > 0 : c.isMine(r)));
    if (!ok) return false;
  }
  return true;
}

const byTitle = (a: Recipe, b: Recipe) => a.title.localeCompare(b.title) || a.documentId.localeCompare(b.documentId);

/** The default sort: best fit with targets, else most protein per 100 kcal. */
export const defaultSort = (hasTargets: boolean): SortKey => (hasTargets ? 'bestFit' : 'protein');

/** A copy of `recipes` in `sort` order. Ties fall back to A–Z, so the order is stable. */
export function sortRecipes(recipes: readonly Recipe[], sort: SortKey, c: BrowseContext): Recipe[] {
  if (sort === 'suits') {
    // Suits you: what the profile puts higher first and lower last; within each, today's order
    const base = sortRecipes(recipes, defaultSort(!!c.left), c);
    const suit = c.suit;
    return suit ? base.sort((a, b) => suitPoints(suit(b)) - suitPoints(suit(a))) : base;
  }
  const out = [...recipes];
  const per100 = (r: Recipe) => (known(r) ? proteinPer100(r) : -1);
  const density = (a: Recipe, b: Recipe) => per100(b) - per100(a) || byTitle(a, b);
  if (sort === 'az') return out.sort(byTitle);
  if (sort === 'protein' || (sort === 'bestFit' && !c.left)) return out.sort(density);
  if (sort === 'quickest') {
    const mins = (r: Recipe) => minutesOf(r) ?? Number.POSITIVE_INFINITY;
    return out.sort((a, b) => mins(a) - mins(b) || b.proteinPerServing - a.proteinPerServing || byTitle(a, b));
  }
  if (sort === 'madeMost') {
    const m = (r: Recipe) => c.made.get(r.documentId);
    return out.sort((a, b) => (m(b)?.count ?? 0) - (m(a)?.count ?? 0) || (m(b)?.last ?? '').localeCompare(m(a)?.last ?? '') || byTitle(a, b));
  }
  // Best fit: what fits first, the most protein first; then what's over, the least over first.
  const left = c.left!;
  const over = (r: Recipe) => {
    if (!known(r)) return Number.POSITIVE_INFINITY;
    const fit = fitOf(r, left);
    return fit.fits ? 0 : fit.overBy;
  };
  return out.sort((a, b) => {
    const oa = over(a);
    const ob = over(b);
    if ((oa === 0) !== (ob === 0)) return oa === 0 ? -1 : 1;
    if (oa === 0) return b.proteinPerServing - a.proteinPerServing || byTitle(a, b);
    return oa - ob || byTitle(a, b);
  });
}

/** The list as shown: matching recipes, sorted. */
export function browse(recipes: readonly Recipe[], f: BrowseFilters, query: string, sort: SortKey, c: BrowseContext): Recipe[] {
  return sortRecipes(
    recipes.filter((r) => matches(r, f, query, c)),
    sort,
    c,
  );
}

/** One thing that narrows the list, with how to take it away. */
export interface ActiveFilter {
  key: string;
  label: string;
  /** Shown by a quick chip already, so not repeated under the status line. */
  quick: boolean;
  /** The search text, not a filter: it isn't counted on the Filters button. */
  search?: true;
  remove: (f: BrowseFilters) => BrowseFilters;
}

/** Everything on, in the sheet's order, then the search. */
export function activeFilters(f: BrowseFilters, query: string): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  if (f.fitsToday) out.push({ key: 'fits', label: 'Fits today', quick: true, remove: (x) => ({ ...x, fitsToday: false }) });
  if (f.highProtein) out.push({ key: 'high', label: 'High protein', quick: true, remove: (x) => ({ ...x, highProtein: false }) });
  for (const m of f.meals) out.push({ key: `meal:${m}`, label: mealLabel(m), quick: true, remove: (x) => ({ ...x, meals: x.meals.filter((y) => y !== m) }) });
  if (f.time !== null) out.push({ key: 'time', label: timeLabel(f.time), quick: f.time === 30, remove: (x) => ({ ...x, time: null }) });
  for (const b of f.kcal) out.push({ key: `kcal:${b}`, label: bandLabel(b), quick: false, remove: (x) => ({ ...x, kcal: x.kcal.filter((y) => y !== b) }) });
  if (f.protein !== null) out.push({ key: 'protein', label: proteinLabel(f.protein), quick: false, remove: (x) => ({ ...x, protein: null }) });
  for (const w of f.includes) out.push({ key: `inc:${w}`, label: `Includes: ${w}`, quick: false, remove: (x) => ({ ...x, includes: x.includes.filter((y) => y !== w) }) });
  for (const w of f.leaveOut) out.push({ key: `out:${w}`, label: `Leave out: ${w}`, quick: false, remove: (x) => ({ ...x, leaveOut: x.leaveOut.filter((y) => y !== w) }) });
  for (const g of GOOD_FOR.filter((x) => f.goodFor.includes(x.tag)))
    out.push({ key: `good:${g.tag}`, label: g.label, quick: g.tag === 'meal-prep', remove: (x) => ({ ...x, goodFor: x.goodFor.filter((y) => y !== g.tag) }) });
  for (const e of EQUIPMENT_CHOICES.filter((x) => f.equipment.includes(x.key)))
    out.push({ key: `equip:${e.key}`, label: `Have: ${equipmentLabel(e.key)}`, quick: false, remove: (x) => ({ ...x, equipment: x.equipment.filter((y) => y !== e.key) }) });
  if (f.keeps !== null) out.push({ key: 'keeps', label: keepsLabel(f.keeps), quick: false, remove: (x) => ({ ...x, keeps: null }) });
  if (f.freezes) out.push({ key: 'freezes', label: FREEZES_LABEL, quick: false, remove: (x) => ({ ...x, freezes: false }) });
  for (const m of MINE.filter((x) => f.mine.includes(x.key)))
    out.push({ key: `mine:${m.key}`, label: m.label, quick: m.key !== 'mine', remove: (x) => ({ ...x, mine: x.mine.filter((y) => y !== m.key) }) });
  const q = query.trim();
  if (q) out.push({ key: 'search', label: `“${q}”`, quick: false, search: true, remove: (x) => x });
  return out;
}

/** The number on the Filters button: every filter the sheet holds that is on (not Fits today, not the search). */
export const sheetCount = (f: BrowseFilters) => activeFilters(f, '').filter((x) => x.key !== 'fits').length;

/**
 * The filter (or the search) whose removal brings back the most recipes, for the empty state's
 * "Remove X". Null when nothing is on or removing any one thing still shows nothing.
 */
export function freesMost(recipes: readonly Recipe[], f: BrowseFilters, query: string, c: BrowseContext): ActiveFilter | null {
  let best: ActiveFilter | null = null;
  let most = 0;
  for (const a of activeFilters(f, query)) {
    const n = recipes.filter((r) => matches(r, a.remove(f), a.search ? '' : query, c)).length;
    if (n > most) {
      most = n;
      best = a;
    }
  }
  return best;
}

/** The fixed public fields as a `RecipeQuery`. Not sent today: filtering stays on the phone. */
export function recipeQueryOf(f: BrowseFilters, sort: SortKey): Required<RecipeQuery> {
  const filters: Record<string, unknown> = {};
  if (f.time !== null) filters.prepMinutes = { $gt: 0, $lte: f.time };
  if (f.protein !== null) filters.proteinPerServing = { $gte: f.protein };
  if (f.kcal.length > 0)
    filters.$or = f.kcal.map((b) =>
      b === 'le300'
        ? { caloriesPerServing: { $lte: 300 } }
        : b === '700plus'
          ? { caloriesPerServing: { $gt: 700 } }
          : { caloriesPerServing: b === '300to500' ? { $gt: 300, $lte: 500 } : { $gt: 500, $lte: 700 } },
    );
  const head = sort === 'quickest' ? ['prepMinutes:asc'] : sort === 'protein' || sort === 'bestFit' ? ['proteinPerServing:desc'] : [];
  return { filters, sort: [...head, 'title:asc'] };
}
