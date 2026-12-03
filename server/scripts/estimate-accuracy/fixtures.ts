import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

/**
 * Research's E4 picks (fixtures/nutrition5k-100.json): 100 Nutrition5k dishes, 20 per calorie band,
 * with their weighed truth. Checked against its sha256 before anything runs, so the run measures
 * exactly the reviewed picks.
 */

export const FIXTURE_FILE = path.join(__dirname, 'fixtures', 'nutrition5k-100.json');
export const FIXTURE_SHA256 = '0b5dc083e49eb023145d6cb30b9b10b911fe02562a58880728a7ed612033a0db';

/** The five calorie bands (by the dish's weighed truth), in order. */
export const BANDS = ['30-150', '150-300', '300-450', '450-650', '650-'] as const;
export type Band = (typeof BANDS)[number];

/** Nutrition5k dish ids: also the only thing that goes into an image URL or a file name. */
const DishId = z.string().regex(/^dish_\d{6,20}$/);

const Dish = z.object({
  id: DishId,
  band: z.enum(BANDS),
  kcal: z.number().positive(),
  massG: z.number().positive(),
  proteinG: z.number().min(0),
  fatG: z.number().min(0),
  carbG: z.number().min(0),
  ingredients: z.array(z.string().min(1)).min(1),
});
export type Dish = z.infer<typeof Dish>;

const Fixture = z.object({
  source: z.string(),
  seed: z.number(),
  imageUrl: z.string().startsWith('https://storage.googleapis.com/nutrition5k_dataset/').includes('{id}'),
  dishes: z.array(Dish).min(1),
});
export type Fixture = z.infer<typeof Fixture>;

/** Reads and checks the fixture: the sha256 must match, and every dish must parse. */
export function loadFixture(file = FIXTURE_FILE, sha256 = FIXTURE_SHA256): Fixture {
  const bytes = fs.readFileSync(file);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256) throw new Error(`${path.basename(file)} does not match its sha256 (got ${actual.slice(0, 12)}…): use the reviewed picks.`);
  return Fixture.parse(JSON.parse(bytes.toString('utf8')));
}

/** The dish's image URL, from the fixture's pattern (the id is checked by DishId). */
export const imageUrlOf = (fixture: Pick<Fixture, 'imageUrl'>, id: string): string => fixture.imageUrl.replace('{id}', DishId.parse(id));

/** The typed meal for a dish: its ingredient names, comma-joined in the listed order, no amounts. */
export const typedDescription = (dish: Pick<Dish, 'ingredients'>): string => dish.ingredients.map((i) => i.trim()).join(', ');

/** The ingredient-count group the typed results are broken down by. */
export const ingredientGroup = (n: number): '1-2' | '3-4' | '5+' => (n <= 2 ? '1-2' : n <= 4 ? '3-4' : '5+');

/**
 * The first `count` dishes with the bands taken in turn (the 1st of each band, then the 2nd...), so
 * a smaller run still covers every band evenly. Deterministic: the fixture's order within a band.
 */
export function pickDishes(dishes: Dish[], count: number): Dish[] {
  const byBand = BANDS.map((b) => dishes.filter((d) => d.band === b));
  const out: Dish[] = [];
  for (let i = 0; out.length < count && byBand.some((l) => i < l.length); i++) {
    for (const list of byBand) if (i < list.length && out.length < count) out.push(list[i]);
  }
  return out;
}
