import { z } from 'zod';

import { UNSAFE_TEXT } from './schemas';

/**
 * The food profile (docs/contracts/food-profile.md): ten skippable questions about the food a user
 * likes, the closed sets the app and the server share (§2), and the ingredient word tables the
 * app's ranking and its tests share (§5). The server only stores the profile; it never ranks.
 */

// ── Closed sets (§2). They can grow: a new value ships with its own app-config flag ──────────────

export const RATINGS = ['love', 'like', 'limited', 'hiddenOnly', 'avoid'] as const;
export const CUISINES = ['american', 'mexican', 'italian', 'chinese', 'japanese', 'korean', 'thai', 'vietnamese', 'indian', 'mediterranean', 'middleEastern', 'bbq'] as const;
export const PROTEINS = ['chicken', 'beef', 'pork', 'turkey', 'fish', 'shellfish', 'eggs', 'tofu', 'beans', 'lentils', 'proteinPowder', 'jerky'] as const;
export const DAIRY = ['milk', 'cheese', 'greekYogurt', 'yogurt', 'cottageCheese', 'butter'] as const;
export const AVOID_SCOPES = ['any', 'visible', 'plain'] as const;
export const TEXTURES = ['mushy', 'slimy', 'chewy', 'crunchy', 'creamy', 'gritty'] as const;
export const EQUIPMENT = ['stovetop', 'oven', 'airFryer', 'microwave', 'slowCooker', 'pressureCooker', 'grill', 'blender', 'riceCooker', 'sheetPan'] as const;
export const SPICE_LEVELS = ['none', 'mild', 'medium', 'hot'] as const;
export const WEEKNIGHT_MINUTES = [15, 30, 45, 60] as const;
export const BATCH_STYLES = ['fresh', 'components', 'mealPrep', 'mix'] as const;
export const LUNCH_REPEATS = ['same', 'some', 'varied'] as const;

export type Rating = (typeof RATINGS)[number];
export type Cuisine = (typeof CUISINES)[number];
export type Protein = (typeof PROTEINS)[number];
export type Dairy = (typeof DAIRY)[number];
export type AvoidScope = (typeof AVOID_SCOPES)[number];

/** The caps of §2. */
export const FOOD_PROFILE_LIMITS = { avoid: 20, avoidItem: 40, notes: 300 } as const;

/** §2: plain text, as `RoutineName`: trimmed, no control characters, bidi overrides or line separators. */
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !UNSAFE_TEXT.test(v), { message: 'No control characters' });

/** §2: how two `avoid` items (and a typed item against the tables) compare: trimmed and lowercased. */
export const foldText = (value: string): string => value.trim().toLocaleLowerCase('und');

const distinct = <T extends z.ZodTypeAny>(item: T, max: number, keyOf: (v: z.infer<T>) => string = (v) => String(v)) =>
  z
    .array(item)
    .max(max)
    .superRefine((list, ctx) => {
      const seen = new Set<string>();
      list.forEach((v, i) => {
        const key = keyOf(v);
        if (seen.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i], message: 'Duplicate' });
        seen.add(key);
      });
    });

const literals = <T extends readonly number[]>(values: T) => z.union(values.map((v) => z.literal(v)) as unknown as [z.ZodLiteral<T[number]>, z.ZodLiteral<T[number]>, ...z.ZodLiteral<T[number]>[]]);

/** The stored fields: each `null` (skipped or never asked) or a value; `[]` is "none of these" (§2). */
export const FOOD_PROFILE_FIELDS = {
  cuisines: distinct(z.enum(CUISINES), CUISINES.length).nullable(),
  proteins: distinct(z.object({ item: z.enum(PROTEINS), rating: z.enum(RATINGS) }).strict(), PROTEINS.length, (v) => v.item).nullable(),
  dairy: distinct(z.object({ item: z.enum(DAIRY), rating: z.enum(RATINGS) }).strict(), DAIRY.length, (v) => v.item).nullable(),
  avoid: distinct(z.object({ item: plainText(FOOD_PROFILE_LIMITS.avoidItem), scope: z.enum(AVOID_SCOPES) }).strict(), FOOD_PROFILE_LIMITS.avoid, (v) => foldText(v.item)).nullable(),
  textures: distinct(z.enum(TEXTURES), TEXTURES.length).nullable(),
  spice: z.enum(SPICE_LEVELS).nullable(),
  weeknightMinutes: literals(WEEKNIGHT_MINUTES).nullable(),
  equipment: distinct(z.enum(EQUIPMENT), EQUIPMENT.length).nullable(),
  batchStyle: z.enum(BATCH_STYLES).nullable(),
  lunchRepeat: z.enum(LUNCH_REPEATS).nullable(),
  notes: plainText(FOOD_PROFILE_LIMITS.notes).nullable(),
};
export type FoodProfileField = keyof typeof FOOD_PROFILE_FIELDS;
export const FOOD_PROFILE_FIELD_NAMES = Object.keys(FOOD_PROFILE_FIELDS) as FoodProfileField[];

/** The answers as stored: every field present. */
export const FoodProfileAnswers = z.object(FOOD_PROFILE_FIELDS).strict();
export type FoodProfileAnswers = z.infer<typeof FoodProfileAnswers>;

/** What `GET` and `PATCH` answer (§4), inside `{ data }`. */
export type FoodProfile = FoodProfileAnswers & { answeredAt: string | null; updatedAt: string };

/**
 * `PATCH /api/me/food-profile` (§4): only the fields to change. Unknown keys are refused, and so are
 * `answeredAt` and `updatedAt`. `finished` only as the literal `true`: it sets `answeredAt`.
 */
export const FoodProfilePatch = z
  .object({
    ...Object.fromEntries(FOOD_PROFILE_FIELD_NAMES.map((name) => [name, FOOD_PROFILE_FIELDS[name].optional()])),
    finished: z.literal(true).optional(),
  } as { [K in FoodProfileField]: z.ZodOptional<(typeof FOOD_PROFILE_FIELDS)[K]> } & { finished: z.ZodOptional<z.ZodLiteral<true>> })
  .strict();
export type FoodProfilePatch = z.infer<typeof FoodProfilePatch>;

/**
 * The app's read of `GET` and `PATCH` (§2, "Adding a value is backward compatible"): the same shape,
 * but a closed-set value is any string, so an answer from a newer app or server is kept, never a
 * parse error. The app ignores the values it doesn't know when it shows or ranks, and sends them back
 * as they were when it changes the field. Unknown top-level keys are dropped. The server's own input
 * (`FoodProfilePatch`) stays strict.
 */
const Value = z.string().max(100);
const Rated = z.object({ item: Value, rating: Value });
export const FoodProfileRead = z.object({
  cuisines: z.array(Value).nullable(),
  proteins: z.array(Rated).nullable(),
  dairy: z.array(Rated).nullable(),
  avoid: z.array(z.object({ item: z.string(), scope: Value })).nullable(),
  textures: z.array(Value).nullable(),
  spice: Value.nullable(),
  weeknightMinutes: z.number().nullable(),
  equipment: z.array(Value).nullable(),
  batchStyle: Value.nullable(),
  lunchRepeat: Value.nullable(),
  notes: z.string().nullable(),
  answeredAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type FoodProfileRead = z.infer<typeof FoodProfileRead>;

// ── Ingredient word tables (§5) ──────────────────────────────────────────────────────────────────

/**
 * One item's phrases. Matching a line runs in this order (QA 3 on #669): remove the `exclude`
 * phrases, then match and remove the `minor` phrases, then match `include` on what is left. So
 * "egg noodles" is only a minor `eggs` match although "egg" is an include word.
 */
export type WordRow = { include: readonly string[]; exclude: readonly string[]; minor: readonly string[] };

const row = (include: string[], exclude: string[] = [], minor: string[] = []): WordRow => ({ include, exclude, minor });

export const PROTEIN_WORDS: Record<Protein, WordRow> = {
  chicken: row(['chicken'], [], ['chicken broth', 'chicken stock']),
  beef: row(['beef', 'steak', 'sirloin', 'ribeye', 'filet mignon', 'brisket', 'chuck roast'], ['salmon steak', 'tuna steak', 'cauliflower steak'], ['beef broth', 'beef stock']),
  pork: row(['pork', 'ham', 'bacon', 'prosciutto', 'chorizo'], ['turkey bacon', 'turkey ham']),
  turkey: row(['turkey']),
  fish: row(['fish', 'tuna', 'salmon', 'cod', 'tilapia', 'halibut', 'trout', 'sardine', 'anchovy', 'anchovies'], ['shellfish'], ['fish sauce']),
  shellfish: row(['shellfish', 'shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'mussel', 'clam', 'oyster'], [], ['oyster sauce']),
  eggs: row(['egg', 'egg white', 'egg yolk'], [], ['egg noodles', 'mayo', 'mayonnaise']),
  tofu: row(['tofu']),
  beans: row(
    ['bean', 'black beans', 'kidney beans', 'pinto beans', 'white beans', 'cannellini', 'chickpea', 'garbanzo', 'edamame'],
    ['green beans', 'vanilla bean', 'coffee beans', 'jelly beans'],
  ),
  lentils: row(['lentil']),
  proteinPowder: row(['protein powder', 'whey protein', 'casein protein', 'plant protein']),
  jerky: row(['jerky']),
};

export const DAIRY_WORDS: Record<Dairy, WordRow> = {
  milk: row(['milk', 'buttermilk'], ['almond milk', 'oat milk', 'soy milk', 'coconut milk', 'rice milk']),
  cheese: row(['cheese', 'cheddar', 'mozzarella', 'parmesan', 'feta', 'ricotta', 'pepper jack'], ['cottage cheese', 'cream cheese']),
  greekYogurt: row(['greek yogurt', 'skyr']),
  yogurt: row(['yogurt'], ['greek yogurt']),
  cottageCheese: row(['cottage cheese']),
  butter: row(['butter', 'ghee'], ['peanut butter', 'almond butter', 'nut butter', 'apple butter', 'cocoa butter', 'sunflower seed butter']),
};

/**
 * A text as words (§5): lowercased (`toLocaleLowerCase('und')`), then runs of letters and digits.
 * Matching works on these words, never on a pattern: no RegExp is built from any phrase, the user's
 * own `avoid` items included (§8a), and it runs the same on the app's engine and on Node.
 */
const wordsOf = (text: string): string[] => text.toLocaleLowerCase('und').match(/[a-z0-9\u00c0-\u024f]+/g) ?? [];

/**
 * Two words are the same ignoring a plural `s`/`es` on either side (§5), so a typed "Tomatoes" catches
 * "1 tomato" as "tomato" catches "2 tomatoes".
 */
const sameWord = (lineWord: string | null, word: string) =>
  lineWord !== null &&
  (lineWord === word || lineWord === `${word}s` || lineWord === `${word}es` || word === `${lineWord}s` || word === `${lineWord}es`);

/** Where `phrase` starts in `line` (whole words in a row), from `from`; -1 when it doesn't. */
const indexOf = (line: ReadonlyArray<string | null>, phrase: readonly string[], from = 0): number => {
  if (phrase.length === 0) return -1;
  for (let i = from; i + phrase.length <= line.length; i += 1) {
    if (phrase.every((w, j) => sameWord(line[i + j], w))) return i;
  }
  return -1;
};

const PHRASES = new Map<string, string[]>();
const phraseWords = (phrase: string): string[] => {
  let w = PHRASES.get(phrase);
  if (!w) PHRASES.set(phrase, (w = wordsOf(phrase)));
  return w;
};

/** Blanks every match of `phrases` in `line` (in place), so it can't match again; whether any did. */
const strip = (line: Array<string | null>, phrases: readonly string[]): boolean => {
  let hit = false;
  for (const phrase of phrases) {
    const words = phraseWords(phrase);
    for (let i = indexOf(line, words); i >= 0; i = indexOf(line, words, i + words.length)) {
      hit = true;
      for (let j = 0; j < words.length; j += 1) line[i + j] = null;
    }
  }
  return hit;
};

export type MatchStrength = 'full' | 'minor';

/**
 * How an ingredient line matches a table row (§5): `full`, `minor` (the item is only a small part,
 * which sorts lower and never leaves a recipe out), or null. Exclude, then minor, then include.
 */
export function matchLine(line: string, words: WordRow): MatchStrength | null {
  const tokens: Array<string | null> = wordsOf(line);
  strip(tokens, words.exclude);
  const minor = strip(tokens, words.minor);
  if (words.include.some((phrase) => indexOf(tokens, phraseWords(phrase)) >= 0)) return 'full';
  return minor ? 'minor' : null;
}

/** The strongest match over a recipe's ingredient lines. */
export function matchLines(lines: readonly string[], words: WordRow): MatchStrength | null {
  let best: MatchStrength | null = null;
  for (const line of lines) {
    const m = matchLine(line, words);
    if (m === 'full') return 'full';
    if (m) best = m;
  }
  return best;
}

const ROWS_OF = new Map<string, WordRow | null>();

/** The table row a typed `avoid` item names: a row's own name or one of its include phrases (§5). */
export function tableRowOf(item: string): WordRow | null {
  const folded = wordsOf(item).join(' ');
  if (!folded) return null;
  const cached = ROWS_OF.get(folded);
  if (cached !== undefined) return cached;
  let found: WordRow | null = null;
  for (const table of [PROTEIN_WORDS, DAIRY_WORDS] as Array<Record<string, WordRow>>) {
    for (const [name, words] of Object.entries(table)) {
      if (!found && (name.toLocaleLowerCase('und') === folded.replace(/ /g, '') || words.include.some((p) => phraseWords(p).join(' ') === folded))) found = words;
    }
  }
  if (ROWS_OF.size < 500) ROWS_OF.set(folded, found);
  return found;
}

/**
 * A free-text `avoid` item against an ingredient line (§5, §8a): the table row when the item names
 * one; otherwise plain token matching (the item's words in a row, whole words, ignoring case and a
 * plural `s`/`es`), with no pattern built from the user's text.
 */
export function matchAvoidItem(line: string, item: string): MatchStrength | null {
  const words = tableRowOf(item);
  if (words) return matchLine(line, words);
  return indexOf(wordsOf(line), wordsOf(item)) >= 0 ? 'full' : null;
}
