/**
 * The food profile as the app reads it (docs/contracts/food-profile.md §2). LENIENT on purpose:
 * a closed-set value is read as any string, so a value a newer server knows survives here, isn't
 * shown, and goes back unchanged when the app edits that field (§2 "Adding a value is backward
 * compatible"; Server's build note on #669: not a strict enum on read). The server's PATCH stays
 * strict. A malformed entry inside a list is dropped; a malformed field reads as skipped (null).
 *
 * The closed sets the app OFFERS are below; they mirror §2 and grow with the shared ones.
 */
import { z } from 'zod';

export const RATINGS = ['love', 'like', 'limited', 'hiddenOnly', 'avoid'] as const;
export const CUISINES = ['american', 'mexican', 'italian', 'chinese', 'japanese', 'korean', 'thai', 'vietnamese', 'indian', 'mediterranean', 'middleEastern', 'bbq'] as const;
export const PROTEINS = ['chicken', 'beef', 'pork', 'turkey', 'fish', 'shellfish', 'eggs', 'tofu', 'beans', 'lentils', 'proteinPowder', 'jerky'] as const;
export const DAIRY = ['milk', 'cheese', 'greekYogurt', 'yogurt', 'cottageCheese', 'butter'] as const;
export const AVOID_SCOPES = ['any', 'visible', 'plain'] as const;
export const TEXTURES = ['mushy', 'slimy', 'chewy', 'crunchy', 'creamy', 'gritty'] as const;
export const SPICES = ['none', 'mild', 'medium', 'hot'] as const;
export const WEEKNIGHT_MINUTES = [15, 30, 45, 60] as const;
export const EQUIPMENT = ['stovetop', 'oven', 'airFryer', 'microwave', 'slowCooker', 'pressureCooker', 'grill', 'blender', 'riceCooker', 'sheetPan'] as const;
export const BATCH_STYLES = ['fresh', 'components', 'mealPrep', 'mix'] as const;
export const LUNCH_REPEATS = ['same', 'some', 'varied'] as const;

/** §2 caps (the server enforces them; the app keeps to them so a save isn't refused). */
export const AVOID_MAX = 20;
export const AVOID_ITEM_MAX = 40;
export const NOTES_MAX = 300;

export interface Rated {
  item: string;
  rating: string;
}
export interface Avoided {
  item: string;
  scope: string;
}

export interface FoodProfile {
  cuisines: string[] | null;
  proteins: Rated[] | null;
  dairy: Rated[] | null;
  avoid: Avoided[] | null;
  textures: string[] | null;
  spice: string | null;
  weeknightMinutes: number | null;
  equipment: string[] | null;
  batchStyle: string | null;
  lunchRepeat: string | null;
  notes: string | null;
  answeredAt: string | null;
  updatedAt: string | null;
}

/** The writable fields (§4): everything but the two server-set dates. */
export type FoodProfilePatch = Partial<Omit<FoodProfile, 'answeredAt' | 'updatedAt'>>;
export type FoodProfileField = keyof FoodProfilePatch;

const str = z.string();
const strList = z.array(z.unknown()).transform((xs) => xs.filter((x): x is string => typeof x === 'string'));
const pairList = <K extends string>(key: K) =>
  z.array(z.unknown()).transform((xs) =>
    xs.filter(
      (x): x is { item: string } & Record<K, string> =>
        !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).item === 'string' && typeof (x as Record<string, unknown>)[key] === 'string',
    ).map((x) => ({ item: x.item, [key]: x[key] }) as { item: string } & Record<K, string>),
  );

/** Each field's reader: a field that's missing or doesn't parse reads as skipped (null), never an error. */
const FIELDS: { [K in keyof FoodProfile]: z.ZodType<NonNullable<FoodProfile[K]>> } = {
  cuisines: strList,
  proteins: pairList('rating') as z.ZodType<Rated[]>,
  dairy: pairList('rating') as z.ZodType<Rated[]>,
  avoid: pairList('scope') as z.ZodType<Avoided[]>,
  textures: strList,
  spice: str,
  weeknightMinutes: z.number(),
  equipment: strList,
  batchStyle: str,
  lunchRepeat: str,
  notes: str,
  answeredAt: str,
  updatedAt: str,
};

/** Reads a `GET`/`PATCH` answer's profile: `{ data }` or bare, null for none or not an object. */
export function readFoodProfile(raw: unknown): FoodProfile | null {
  const inner = raw && typeof raw === 'object' && 'data' in (raw as object) ? (raw as { data: unknown }).data : raw;
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return null;
  const src = inner as Record<string, unknown>;
  const out = { ...EMPTY_PROFILE } as Record<string, unknown>;
  for (const [k, schema] of Object.entries(FIELDS)) {
    const r = (schema as z.ZodType<unknown>).safeParse(src[k]);
    out[k] = r.success ? r.data : null;
  }
  return out as unknown as FoodProfile;
}

export const EMPTY_PROFILE: FoodProfile = {
  cuisines: null,
  proteins: null,
  dairy: null,
  avoid: null,
  textures: null,
  spice: null,
  weeknightMinutes: null,
  equipment: null,
  batchStyle: null,
  lunchRepeat: null,
  notes: null,
  answeredAt: null,
  updatedAt: null,
};

/**
 * A new list for a multi-pick field: the values the app offers come from `picked`, and any value
 * it doesn't know is kept from `stored` as it was (§2: an older app never drops a newer app's
 * answer). `known` is the set the app offers.
 */
export function withPicked(stored: readonly string[] | null, known: readonly string[], picked: readonly string[]): string[] {
  const unknown = (stored ?? []).filter((v) => !known.includes(v));
  return [...known.filter((k) => picked.includes(k)), ...unknown];
}

/** The same for a rated list (proteins, dairy): unknown items keep their entries. */
export function withRated(stored: readonly Rated[] | null, known: readonly string[], ratings: Readonly<Record<string, string | undefined>>): Rated[] {
  const unknown = (stored ?? []).filter((r) => !known.includes(r.item) || !(RATINGS as readonly string[]).includes(r.rating));
  const kept = unknown.filter((r) => !(known.includes(r.item) && ratings[r.item] !== undefined));
  return [...known.flatMap((k) => (ratings[k] ? [{ item: k, rating: ratings[k] as string }] : [])), ...kept];
}

/**
 * Plain text as the app sends it (§2): control characters, bidi overrides and line separators
 * removed (the server refuses them; the app strips them so the user never meets that 400),
 * runs of spaces collapsed, trimmed.
 */
export function plainText(s: string): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200E\u200F\u202A-\u202E\u2066-\u2069\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** §2 duplicate rule: equal after trimming and Unicode lowercasing. */
export const avoidKey = (item: string): string => plainText(item).toLocaleLowerCase('und');
