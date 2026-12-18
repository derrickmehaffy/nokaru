/**
 * The Recipes list's search and filters live in the address (`/#/recipes?q=…&meal=lunch,dinner`), so
 * opening a recipe and coming back, a reload, or a shared link keeps them. Lists are comma strings.
 */
import { GOOD_FOR, KCAL_BANDS, MEALS, MINE_KEYS, NO_FILTERS, PROTEIN_MINS, SORTS, TIMES, type BrowseFilters, type SortKey } from './logic';

export interface BrowseSearch {
  q?: string;
  sort?: SortKey;
  meal?: string;
  time?: number;
  kcal?: string;
  protein?: number;
  hp?: 1;
  fits?: 1;
  inc?: string;
  out?: string;
  good?: string;
  mine?: string;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.slice(0, 400) : undefined);
const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export function validateBrowseSearch(s: Record<string, unknown>): BrowseSearch {
  const out: BrowseSearch = {};
  const q = str(s.q);
  if (q) out.q = q.slice(0, 80);
  if (SORTS.some((x) => x.key === s.sort)) out.sort = s.sort as SortKey;
  for (const k of ['meal', 'kcal', 'inc', 'out', 'good', 'mine'] as const) {
    const v = str(s[k]);
    if (v) out[k] = v;
  }
  const time = int(s.time);
  if (time !== undefined && (TIMES as readonly number[]).includes(time)) out.time = time;
  const protein = int(s.protein);
  if (protein !== undefined && (PROTEIN_MINS as readonly number[]).includes(protein)) out.protein = protein;
  if (s.hp === 1 || s.hp === '1') out.hp = 1;
  if (s.fits === 1 || s.fits === '1') out.fits = 1;
  return out;
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
const pick = <T extends string>(v: string | undefined, allowed: readonly T[]): T[] => [...new Set(list(v).filter((x): x is T => (allowed as readonly string[]).includes(x)))];

export function filtersOf(s: BrowseSearch): BrowseFilters {
  return {
    meals: pick(s.meal, MEALS.map((m) => m.tag)),
    time: (s.time as BrowseFilters['time']) ?? null,
    kcal: pick(s.kcal, KCAL_BANDS.map((b) => b.band)),
    protein: (s.protein as BrowseFilters['protein']) ?? null,
    highProtein: s.hp === 1,
    fitsToday: s.fits === 1,
    includes: list(s.inc).slice(0, 5),
    leaveOut: list(s.out).slice(0, 5),
    goodFor: pick(s.good, GOOD_FOR.map((g) => g.tag)),
    mine: pick(s.mine, MINE_KEYS.map((m) => m.key)),
  };
}

const join = (xs: readonly string[]) => (xs.length ? xs.join(',') : undefined);

export function searchOf(f: BrowseFilters, q: string, sort: SortKey | undefined): BrowseSearch {
  const s: BrowseSearch = {
    q: q || undefined,
    sort,
    meal: join(f.meals),
    time: f.time ?? undefined,
    kcal: join(f.kcal),
    protein: f.protein ?? undefined,
    hp: f.highProtein ? 1 : undefined,
    fits: f.fitsToday ? 1 : undefined,
    inc: join(f.includes),
    out: join(f.leaveOut),
    good: join(f.goodFor),
    mine: join(f.mine),
  };
  for (const k of Object.keys(s) as (keyof BrowseSearch)[]) if (s[k] === undefined) delete s[k];
  return s;
}

export const NO_SEARCH = searchOf(NO_FILTERS, '', undefined);
