/**
 * Recipes on the web: the pure rules, copied from the app so the two say and do the same thing.
 * - tags, numbers at N servings, fit: app/src/features/recipes/logic.ts
 * - browse (search, filters, sorts, "Remove X"): app/src/features/recipes/browse/model.ts
 * - your recipe as a library row, the form's rules: app/src/features/recipes/mine/data.ts, mine/form.ts
 * - food-profile ranking: app/src/features/foodProfile/ranking.ts (food-profile.md §5)
 * - today's targets: app/src/features/today/logic.ts `dailyTargets`
 */
import { uuid } from '../../data/store';
import {
  CALORIE_FLOOR,
  computeTargets,
  DAIRY_WORDS,
  matchAvoidItem,
  matchLines,
  PROTEIN_WORDS,
  USER_RECIPE_LIMITS as C,
  UserRecipeInput,
  type FoodProfileRead,
  type MatchStrength,
  type Profile,
  type Recipe,
  type UserRecipe,
  type WordRow,
} from '@nokaru/shared';

export type RecipeTag = Recipe['tags'][number];

/** One of yours (user-recipes.md): what only your own recipes have. */
export interface Mine {
  /** Both per-serving numbers are known (§4). */
  numbers: boolean;
  estimate: UserRecipe['estimate'];
  source: string | null;
  byClaude: boolean;
  row: UserRecipe & { documentId: string };
}

/** A recipe as the pages show it: the library's shape, plus `mine` for your own. */
export type R = Recipe & { mine?: Mine };

export const isMine = (r: R): r is R & { mine: Mine } => r.mine !== undefined;

/** Your recipe in the library's shape. Unknown numbers are 0 (the library's are always positive). */
export function toRecipe(row: UserRecipe & { documentId: string; addedBy?: unknown }): R {
  const numbers = row.caloriesPerServing != null && row.proteinPerServing != null;
  return {
    documentId: row.documentId,
    title: row.title,
    summary: row.summary ?? '',
    ingredients: row.ingredients,
    steps: row.steps ?? [],
    prepMinutes: row.prepMinutes,
    servings: row.servings,
    caloriesPerServing: row.caloriesPerServing ?? 0,
    proteinPerServing: row.proteinPerServing ?? 0,
    tags: (row.tags ?? []) as RecipeTag[],
    mine: { numbers, estimate: row.estimate ?? null, source: row.source ?? null, byClaude: row.addedBy === 'mcp', row },
  };
}

/* ---------- tags, numbers, fit ---------- */

export const TAG_CHIPS: readonly { tag: RecipeTag; label: string }[] = [
  { tag: 'breakfast', label: 'Breakfast' },
  { tag: 'lunch', label: 'Lunch' },
  { tag: 'dinner', label: 'Dinner' },
  { tag: 'snack', label: 'Snack' },
  { tag: 'quick', label: 'Quick' },
  { tag: 'meal-prep', label: 'Meal prep' },
  { tag: 'protein-powder', label: 'Protein powder' },
];
/** Quick isn't offered in the form: it comes from the prep minutes when saved. */
export const FORM_TAG_CHIPS = TAG_CHIPS.filter((c) => c.tag !== 'quick');
export const TAG_LABEL = Object.fromEntries(TAG_CHIPS.map((c) => [c.tag, c.label])) as Record<RecipeTag, string>;
export const QUICK_MINUTES = 30;
export function quickFromMinutes(tags: readonly RecipeTag[], prepMinutes: number): RecipeTag[] {
  const rest = tags.filter((t) => t !== 'quick');
  return prepMinutes > 0 && prepMinutes <= QUICK_MINUTES ? [...rest, 'quick'] : rest;
}

/** The servings-eaten stepper: halves, from ½ to 10. */
export const RECIPE_SERVING_STEP = 0.5;
export const MAX_RECIPE_SERVINGS = 10;

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
export const servingsText = (n: number) => String(Math.round(n * 100) / 100);
export const servingsWord = (n: number) => `${servingsText(n)} ${n === 1 ? 'serving' : 'servings'}`;
export const groupThousands = (n: number) => Math.round(n).toLocaleString('en-US');

export function recipeAt(r: Pick<Recipe, 'caloriesPerServing' | 'proteinPerServing'>, servings: number): { calories: number; proteinG: number } {
  return { calories: Math.round(r.caloriesPerServing * servings + Number.EPSILON), proteinG: round1(r.proteinPerServing * servings) };
}

export interface Left {
  calories: number;
  proteinG: number;
}
export type Fit = { fits: true } | { fits: false; overBy: number };

export function fitOf(r: Pick<Recipe, 'caloriesPerServing'>, left: Left, servings = 1): Fit {
  const kcal = Math.round(r.caloriesPerServing * servings);
  return kcal <= Math.max(left.calories, 0) ? { fits: true } : { fits: false, overBy: kcal - Math.max(left.calories, 0) };
}
export const fitText = (fit: Fit) => (fit.fits ? 'Fits' : `Over by ${fit.overBy.toLocaleString('en-US')} kcal`);

/** "I made this": the recipe's own numbers at the servings made, as one exact meal row. */
export function recipeMeal(r: Recipe, servings: number) {
  const { calories, proteinG } = recipeAt(r, servings);
  return {
    description: r.title.slice(0, 500),
    items: [{ name: r.title.slice(0, 200), portion: `${servingsText(servings)} × serving`, calories, proteinG }],
    calories,
    proteinG,
    source: 'recipe' as const,
    recipe: r.documentId,
  };
}

/** Today's calorie and protein targets, as the app works them out. Null without a profile. */
export function dailyTargets(p: Profile | null | undefined, asOf: string): Left | null {
  if (!p) return null;
  const basis = p.formulaBasis ?? p.sex;
  if (!basis) return null;
  const computed = computeTargets(
    { formulaBasis: basis, birthDate: p.birthDate, heightCm: p.heightCm, weightKg: p.startWeightKg, activityLevel: p.activityLevel, goalWeightKg: p.goalWeightKg, targetsVersion: p.targetsVersion },
    asOf,
  );
  return { calories: Math.max(p.calorieTarget ?? computed.calories, CALORIE_FLOOR[basis]), proteinG: p.proteinTargetG ?? computed.proteinG };
}

/* ---------- browse ---------- */

export type MealTag = Extract<RecipeTag, 'breakfast' | 'lunch' | 'dinner' | 'snack'>;
export type GoodFor = Extract<RecipeTag, 'meal-prep' | 'protein-powder'>;
export type TimeCap = 15 | 30 | 45;
export type KcalBand = 'le300' | '300to500' | '500to700' | '700plus';
export type ProteinMin = 20 | 30 | 40;
export type MineKey = 'favourites' | 'madeBefore' | 'mine';
export type SortKey = 'suits' | 'bestFit' | 'protein' | 'quickest' | 'az' | 'madeMost';

export interface BrowseFilters {
  meals: MealTag[];
  time: TimeCap | null;
  kcal: KcalBand[];
  protein: ProteinMin | null;
  highProtein: boolean;
  fitsToday: boolean;
  includes: string[];
  leaveOut: string[];
  goodFor: GoodFor[];
  mine: MineKey[];
}

export const NO_FILTERS: BrowseFilters = { meals: [], time: null, kcal: [], protein: null, highProtein: false, fitsToday: false, includes: [], leaveOut: [], goodFor: [], mine: [] };

export interface Made {
  count: number;
  last: string;
}

export interface BrowseContext {
  left: Left | null;
  favourites: ReadonlySet<string>;
  made: ReadonlyMap<string, Made>;
  suit?: ((r: R) => Suit) | null;
}

export const MEALS: readonly { tag: MealTag; label: string }[] = TAG_CHIPS.slice(0, 4) as { tag: MealTag; label: string }[];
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
export const MINE_KEYS: readonly { key: MineKey; label: string }[] = [
  { key: 'favourites', label: 'Favourites' },
  { key: 'madeBefore', label: 'Made before' },
  { key: 'mine', label: 'My recipes' },
];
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
export const sortLabel = (s: SortKey) => SORTS.find((x) => x.key === s)!.label;
const mealLabel = (m: MealTag) => MEALS.find((x) => x.tag === m)!.label;
const bandLabel = (b: KcalBand) => KCAL_BANDS.find((x) => x.band === b)!.label;

export const HIGH_PROTEIN_PER_100 = 8;

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
const words = (q: string) => normalize(q).split(' ').filter(Boolean);

export const proteinPer100 = (r: Pick<Recipe, 'caloriesPerServing' | 'proteinPerServing'>) => (r.proteinPerServing * 100) / r.caloriesPerServing;
const isHighProtein = (r: R) => r.proteinPerServing * 100 >= HIGH_PROTEIN_PER_100 * r.caloriesPerServing;
/** Whether the per-serving numbers are known (a recipe of yours waiting for them has 0). */
export const known = (r: R) => r.caloriesPerServing > 0;
const minutesOf = (r: R) => (r.prepMinutes > 0 ? r.prepMinutes : null);

function inBand(kcal: number, b: KcalBand): boolean {
  if (b === 'le300') return kcal <= 300;
  if (b === '300to500') return kcal > 300 && kcal <= 500;
  if (b === '500to700') return kcal > 500 && kcal <= 700;
  return kcal > 700;
}

export function matches(r: R, f: BrowseFilters, query: string, c: BrowseContext): boolean {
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
  if (f.mine.length > 0) {
    const ok = f.mine.some((k) => (k === 'favourites' ? c.favourites.has(r.documentId) : k === 'madeBefore' ? (c.made.get(r.documentId)?.count ?? 0) > 0 : isMine(r)));
    if (!ok) return false;
  }
  return true;
}

const byTitle = (a: R, b: R) => a.title.localeCompare(b.title) || a.documentId.localeCompare(b.documentId);
export const defaultSort = (hasTargets: boolean): SortKey => (hasTargets ? 'bestFit' : 'protein');

export function sortRecipes(recipes: readonly R[], sort: SortKey, c: BrowseContext): R[] {
  if (sort === 'suits') {
    const base = sortRecipes(recipes, defaultSort(!!c.left), c);
    const suit = c.suit;
    return suit ? base.sort((a, b) => suitPoints(suit(b)) - suitPoints(suit(a))) : base;
  }
  const out = [...recipes];
  const per100 = (r: R) => (known(r) ? proteinPer100(r) : -1);
  const density = (a: R, b: R) => per100(b) - per100(a) || byTitle(a, b);
  if (sort === 'az') return out.sort(byTitle);
  if (sort === 'protein' || (sort === 'bestFit' && !c.left)) return out.sort(density);
  if (sort === 'quickest') {
    const mins = (r: R) => minutesOf(r) ?? Number.POSITIVE_INFINITY;
    return out.sort((a, b) => mins(a) - mins(b) || b.proteinPerServing - a.proteinPerServing || byTitle(a, b));
  }
  if (sort === 'madeMost') {
    const m = (r: R) => c.made.get(r.documentId);
    return out.sort((a, b) => (m(b)?.count ?? 0) - (m(a)?.count ?? 0) || (m(b)?.last ?? '').localeCompare(m(a)?.last ?? '') || byTitle(a, b));
  }
  const left = c.left!;
  const over = (r: R) => {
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

export function browse(recipes: readonly R[], f: BrowseFilters, query: string, sort: SortKey, c: BrowseContext): R[] {
  return sortRecipes(
    recipes.filter((r) => matches(r, f, query, c)),
    sort,
    c,
  );
}

export interface ActiveFilter {
  key: string;
  label: string;
  search?: true;
  remove: (f: BrowseFilters) => BrowseFilters;
}

export function activeFilters(f: BrowseFilters, query: string): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  if (f.fitsToday) out.push({ key: 'fits', label: 'Fits today', remove: (x) => ({ ...x, fitsToday: false }) });
  if (f.highProtein) out.push({ key: 'high', label: 'High protein', remove: (x) => ({ ...x, highProtein: false }) });
  for (const m of f.meals) out.push({ key: `meal:${m}`, label: mealLabel(m), remove: (x) => ({ ...x, meals: x.meals.filter((y) => y !== m) }) });
  if (f.time !== null) out.push({ key: 'time', label: timeLabel(f.time), remove: (x) => ({ ...x, time: null }) });
  for (const b of f.kcal) out.push({ key: `kcal:${b}`, label: bandLabel(b), remove: (x) => ({ ...x, kcal: x.kcal.filter((y) => y !== b) }) });
  if (f.protein !== null) out.push({ key: 'protein', label: proteinLabel(f.protein), remove: (x) => ({ ...x, protein: null }) });
  for (const w of f.includes) out.push({ key: `inc:${w}`, label: `Includes: ${w}`, remove: (x) => ({ ...x, includes: x.includes.filter((y) => y !== w) }) });
  for (const w of f.leaveOut) out.push({ key: `out:${w}`, label: `Leave out: ${w}`, remove: (x) => ({ ...x, leaveOut: x.leaveOut.filter((y) => y !== w) }) });
  for (const g of GOOD_FOR.filter((x) => f.goodFor.includes(x.tag))) out.push({ key: `good:${g.tag}`, label: g.label, remove: (x) => ({ ...x, goodFor: x.goodFor.filter((y) => y !== g.tag) }) });
  for (const m of MINE_KEYS.filter((x) => f.mine.includes(x.key))) out.push({ key: `mine:${m.key}`, label: m.label, remove: (x) => ({ ...x, mine: x.mine.filter((y) => y !== m.key) }) });
  const q = query.trim();
  if (q) out.push({ key: 'search', label: `“${q}”`, search: true, remove: (x) => x });
  return out;
}

/** The one filter (or the search) whose removal brings back the most recipes. */
export function freesMost(recipes: readonly R[], f: BrowseFilters, query: string, c: BrowseContext): ActiveFilter | null {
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

/* ---------- food profile ranking (food-profile.md §5) ---------- */

export interface Suit {
  out: boolean;
  lower: boolean;
  liked: boolean;
  quick: boolean;
}
type Rule = { kind: 'avoid' | 'lower' | 'liked'; match: (lines: readonly string[]) => MatchStrength | null };

function ratedRules(list: readonly { item: string; rating: string }[] | null, table: Readonly<Record<string, WordRow>>, likes: boolean): Rule[] {
  const out: Rule[] = [];
  for (const { item, rating } of list ?? []) {
    const w = Object.prototype.hasOwnProperty.call(table, item) ? table[item] : undefined;
    if (!w) continue;
    const match = (lines: readonly string[]) => matchLines(lines, w);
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

/** The profile's rules; null when nothing in it ranks. */
export function rankerOf(p: FoodProfileRead | null): ((r: R) => Suit) | null {
  if (!p) return null;
  const rules: Rule[] = [...ratedRules(p.proteins, PROTEIN_WORDS, true), ...ratedRules(p.dairy, DAIRY_WORDS, false)];
  for (const { item, scope } of p.avoid ?? []) {
    const match = (lines: readonly string[]) => strongest(lines, item);
    if (scope === 'any') rules.push({ kind: 'avoid', match });
    else if (scope === 'visible' || scope === 'plain') rules.push({ kind: 'lower', match });
  }
  const minutes = p.weeknightMinutes;
  if (rules.length === 0 && minutes === null) return null;
  const cache = new WeakMap<R, Suit>();
  return (r: R) => {
    const hit = cache.get(r);
    if (hit) return hit;
    const lines = r.ingredients.map((i) => i.name);
    const s: Suit = { out: false, lower: false, liked: false, quick: minutes !== null && r.prepMinutes > 0 && r.prepMinutes <= minutes };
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

export const suitPoints = (s: Suit): number => (s.lower ? -1 : (s.liked ? 2 : 0) + (s.quick ? 1 : 0));

/* ---------- the recipe form (user-recipes.md §2) ---------- */

export interface IngredientField {
  id: string;
  qty: string;
  name: string;
}
export interface StepField {
  id: string;
  text: string;
}
export interface RecipeFields {
  title: string;
  summary: string;
  servings: string;
  prepMinutes: string;
  tags: RecipeTag[];
  ingredients: IngredientField[];
  steps: StepField[];
  calories: string;
  protein: string;
  source: string;
}
export type FieldKey = 'title' | 'servings' | 'prepMinutes' | 'ingredients' | 'steps' | 'calories' | 'protein';
export type Draft = Omit<UserRecipeInput, 'clientId'>;

const rowId = () => uuid();
export const newIngredient = (qty = '', name = ''): IngredientField => ({ id: rowId(), qty, name });
export const newStep = (text = ''): StepField => ({ id: rowId(), text });

export const emptyFields = (): RecipeFields => ({
  title: '',
  summary: '',
  servings: '1',
  prepMinutes: '',
  tags: [],
  ingredients: [newIngredient()],
  steps: [newStep()],
  calories: '',
  protein: '',
  source: '',
});

export function fieldsOf(row: UserRecipe): RecipeFields {
  return {
    title: row.title,
    summary: row.summary ?? '',
    servings: String(row.servings),
    prepMinutes: String(row.prepMinutes),
    tags: (row.tags ?? []).filter((t) => t !== 'quick') as RecipeTag[],
    ingredients: row.ingredients.length ? row.ingredients.map((i) => newIngredient(i.qty, i.name)) : [newIngredient()],
    steps: row.steps?.length ? row.steps.map((s) => newStep(s)) : [newStep()],
    calories: row.caloriesPerServing != null ? String(row.caloriesPerServing) : '',
    protein: row.proteinPerServing != null ? String(row.proteinPerServing) : '',
    source: row.source ?? '',
  };
}

export const FORM_COPY = {
  title: 'Give it a name.',
  servings: `Servings: more than 0, up to ${C.servings}.`,
  prepMinutes: 'Prep time in whole minutes, up to 24 hours.',
  ingredients: `Add at least one ingredient (up to ${C.ingredients}).`,
  steps: `Up to ${C.steps} steps.`,
  calories: `Calories a serving: a whole number from 1 to ${C.caloriesPerServing.toLocaleString('en-US')}, or leave it blank to estimate.`,
  protein: `Protein a serving: 0 to ${C.proteinPerServing} g, or leave it blank to estimate.`,
  both: 'Fill in both calories and protein, or leave both blank to estimate them.',
  invalid: "Something in this recipe can't be saved. Check each field.",
} as const;

const num = (s: string) => (s.trim() === '' ? null : Number(s.trim().replace(',', '.')));

/** The recipe these fields make, or what's wrong with them (app mine/form.ts `recipeDraft`). */
export function recipeDraft(f: RecipeFields): { draft: Draft } | { errors: Partial<Record<FieldKey, string>> } {
  const errors: Partial<Record<FieldKey, string>> = {};
  const title = f.title.trim();
  if (!title || title.length > C.title) errors.title = FORM_COPY.title;
  const servingsRaw = num(f.servings);
  const servings = servingsRaw == null || !Number.isFinite(servingsRaw) ? null : Math.round(servingsRaw * 100) / 100;
  if (servings == null || servings <= 0 || servings > C.servings) errors.servings = FORM_COPY.servings;
  const prep = num(f.prepMinutes) ?? 0;
  if (!Number.isInteger(prep) || prep < 0 || prep > C.prepMinutes) errors.prepMinutes = FORM_COPY.prepMinutes;
  const ingredients = f.ingredients.map((i) => ({ qty: i.qty.trim(), name: i.name.trim() })).filter((i) => i.name !== '');
  if (ingredients.length === 0 || ingredients.length > C.ingredients) errors.ingredients = FORM_COPY.ingredients;
  const steps = f.steps.map((s) => s.text.trim()).filter((s) => s !== '');
  if (steps.length > C.steps) errors.steps = FORM_COPY.steps;
  const kcal = num(f.calories);
  const protein = num(f.protein);
  if (kcal != null && (!Number.isInteger(kcal) || kcal < 1 || kcal > C.caloriesPerServing)) errors.calories = FORM_COPY.calories;
  if (protein != null && (!Number.isFinite(protein) || protein < 0 || protein > C.proteinPerServing)) errors.protein = FORM_COPY.protein;
  if ((kcal == null) !== (protein == null) && !errors.calories && !errors.protein) {
    if (kcal == null) errors.calories = FORM_COPY.both;
    else errors.protein = FORM_COPY.both;
  }
  if (Object.keys(errors).length) return { errors };
  const both = kcal != null && protein != null;
  const draft: Draft = {
    title,
    summary: f.summary.trim() || null,
    ingredients: ingredients.map((i) => ({ qty: i.qty.slice(0, C.ingredientQty), name: i.name.slice(0, C.ingredientName) })),
    steps: steps.map((s) => s.slice(0, C.step)),
    servings: servings!,
    prepMinutes: prep,
    tags: quickFromMinutes([...new Set(f.tags)], prep).slice(0, C.tags),
    caloriesPerServing: both ? kcal : null,
    proteinPerServing: both ? Math.round(protein! * 10) / 10 : null,
    source: f.source.trim().slice(0, C.source) || null,
  };
  const ok = UserRecipeInput.omit({ clientId: true }).safeParse(draft);
  if (!ok.success) {
    const field = ok.error.issues[0]?.path[0];
    const key: FieldKey =
      field === 'servings' ? 'servings' : field === 'prepMinutes' ? 'prepMinutes' : field === 'ingredients' ? 'ingredients' : field === 'steps' ? 'steps' : field === 'caloriesPerServing' ? 'calories' : field === 'proteinPerServing' ? 'protein' : 'title';
    return { errors: { [key]: key === 'title' && field !== 'title' ? FORM_COPY.invalid : FORM_COPY[key] } };
  }
  return { draft };
}

/** An edit sends calories and protein only when the user changed them (re-sending would mark estimates as typed). */
export function editPatch(draft: Draft, row: Pick<UserRecipe, 'caloriesPerServing' | 'proteinPerServing' | 'source'>): Partial<Draft> {
  const { caloriesPerServing, proteinPerServing, source, ...rest } = draft;
  const changed = caloriesPerServing !== row.caloriesPerServing || proteinPerServing !== row.proteinPerServing;
  const withSource = (source ?? null) !== (row.source ?? null) ? { source } : {};
  return changed ? { ...rest, caloriesPerServing, proteinPerServing, ...withSource } : { ...rest, ...withSource };
}
