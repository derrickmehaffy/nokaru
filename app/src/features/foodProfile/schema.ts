/**
 * The food profile as the app reads it (docs/contracts/food-profile.md §2), on the shared module
 * (`server/src/shared/food-profile.ts`, #673). LENIENT on purpose: each field is read with the shared
 * `FoodProfileRead`'s own schema, one field at a time, so a closed-set value a newer server knows
 * survives here, isn't shown, and goes back unchanged when the app edits that field (§2 "Adding a
 * value is backward compatible"). A field that's missing or doesn't parse reads as skipped (null),
 * never an error. The server's PATCH (`FoodProfilePatch`) stays strict.
 */
import {
  AVOID_SCOPES,
  BATCH_STYLES,
  CUISINES,
  DAIRY,
  EQUIPMENT,
  FOOD_PROFILE_LIMITS,
  FoodProfileRead,
  foldText,
  LUNCH_REPEATS,
  PROTEINS,
  RATINGS,
  SPICE_LEVELS,
  TEXTURES,
  UNSAFE_TEXT,
  WEEKNIGHT_MINUTES,
} from '@nokaru/shared';
import { z } from 'zod';

/** The closed sets the app OFFERS: the shared ones (§2). */
export { AVOID_SCOPES, BATCH_STYLES, CUISINES, DAIRY, EQUIPMENT, LUNCH_REPEATS, PROTEINS, RATINGS, TEXTURES, WEEKNIGHT_MINUTES };
export const SPICES = SPICE_LEVELS;

/** §2 caps (the server enforces them; the app keeps to them so a save isn't refused). */
export const AVOID_MAX = FOOD_PROFILE_LIMITS.avoid;
export const AVOID_ITEM_MAX = FOOD_PROFILE_LIMITS.avoidItem;
export const NOTES_MAX = FOOD_PROFILE_LIMITS.notes;

/** The shared read type, with `updatedAt` null before the first save. */
export type FoodProfile = Omit<FoodProfileRead, 'updatedAt'> & { updatedAt: string | null };
export type Rated = NonNullable<FoodProfile['proteins']>[number];
export type Avoided = NonNullable<FoodProfile['avoid']>[number];

/** The writable fields (§4): everything but the two server-set dates. */
export type FoodProfilePatch = Partial<Omit<FoodProfile, 'answeredAt' | 'updatedAt'>>;
export type FoodProfileField = keyof FoodProfilePatch;

/** Each field's reader: the shared lenient read schema's own, plus `updatedAt` as optional here. */
const FIELDS = { ...FoodProfileRead.shape, updatedAt: FoodProfileRead.shape.updatedAt.nullable() };

/**
 * One field: a list keeps the entries that parse with the shared entry schema and drops the rest
 * (one bad entry doesn't lose the others); any other field parses whole. Not parsing = skipped.
 */
function readField(schema: z.ZodType, value: unknown): unknown {
  // Shape checks, not instanceof: the shared module's zod is the app's own, but this doesn't depend on it.
  const inner = 'unwrap' in schema ? (schema as z.ZodNullable<z.ZodType>).unwrap() : schema;
  const element = 'element' in inner ? (inner as z.ZodArray<z.ZodType>).element : null;
  if (element) {
    if (!Array.isArray(value)) return null;
    return value.flatMap((entry) => {
      const r = element.safeParse(entry);
      return r.success ? [r.data] : [];
    });
  }
  const r = schema.safeParse(value);
  return r.success ? r.data : null;
}

/** Reads a `GET`/`PATCH` answer's profile: `{ data }` or bare, null for none or not an object. */
export function readFoodProfile(raw: unknown): FoodProfile | null {
  const inner = raw && typeof raw === 'object' && 'data' in (raw as object) ? (raw as { data: unknown }).data : raw;
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return null;
  const src = inner as Record<string, unknown>;
  const out = { ...EMPTY_PROFILE } as Record<string, unknown>;
  for (const [k, schema] of Object.entries(FIELDS)) {
    out[k] = readField(schema, src[k]);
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
 * Plain text as the app sends it (§2): the shared `UNSAFE_TEXT` characters (control, bidi,
 * zero-width, line separators) removed (the server refuses them; the app strips them so the user
 * never meets that 400), runs of spaces collapsed, trimmed.
 */
const UNSAFE_ALL = new RegExp(UNSAFE_TEXT.source, 'g');
export function plainText(s: string): string {
  return s.replace(UNSAFE_ALL, ' ').replace(/\s+/g, ' ').trim();
}

/** §2 duplicate rule: equal after trimming and Unicode lowercasing. */
export const avoidKey = (item: string): string => foldText(plainText(item));
