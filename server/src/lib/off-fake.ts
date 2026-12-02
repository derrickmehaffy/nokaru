import { fakeRefusal } from './ai-fake';
import type { OffClient, OffFetch } from '../services/off';

type Env = Record<string, string | undefined>;

/**
 * OFF_FAKE (foods-barcode.md §5): a fixed set of products in place of Open Food Facts, for local runs
 * and device tests, with no outside call. Refused like AI_FAKE: under NODE_ENV=production, on Strapi
 * Cloud, or behind a public https address. The codes start with 20 (GS1's in-store range), so none is a
 * real product.
 */
export const OFF_FAKE_CODES = {
  /** Found, with full nutrition per 100 g and per serving. */
  full: '2000000000015',
  /** Found, calories only (no serving, no protein): `complete: false`. */
  caloriesOnly: '2000000000022',
  /** Not found. */
  notFound: '2000000000039',
  /** OFF unavailable: 503 `lookup_unavailable`. */
  unavailable: '2000000000091',
} as const;

export const offFakeRequested = (env: Env = process.env): boolean => /^(1|true|yes)$/i.test((env.OFF_FAKE ?? '').trim());

/** Refuses to start with OFF_FAKE set where it isn't allowed: a startup error naming the variable. */
export function assertOffFakeAllowed(env: Env = process.env): void {
  if (!offFakeRequested(env)) return;
  const why = fakeRefusal(env);
  if (why) throw new Error(`OFF_FAKE is set: the fake Open Food Facts is refused here (${why}). Unset OFF_FAKE.`);
}

/** Whether the fake is on in this process (requested, and allowed). */
export const offFakeOn = (env: Env = process.env): boolean => offFakeRequested(env) && fakeRefusal(env) === null;

const raw = (product: Record<string, unknown>) => ({ status: 'success', product });

/** The fixed products, as OFF's v3.4 records (read through the same strict mapping as real ones). */
export function fakeOffClient(): OffClient {
  return {
    async fetch(code): Promise<OffFetch> {
      const gtin = code.padStart(14, '0');
      if (gtin === OFF_FAKE_CODES.full.padStart(14, '0')) {
        return {
          kind: 'found',
          raw: raw({
            product_name: 'Test oat bar',
            brands: 'Nokaru test kitchen',
            serving_size: '40 g',
            serving_quantity: 40,
            states_tags: ['en:nutrition-facts-completed'],
            nutriments: {
              'energy-kcal_100g': 400, proteins_100g: 10, fat_100g: 15, carbohydrates_100g: 55, sugars_100g: 20, fiber_100g: 6, sodium_100g: 0.2,
              'energy-kcal_serving': 160, proteins_serving: 4, fat_serving: 6, carbohydrates_serving: 22, sugars_serving: 8, fiber_serving: 2.4, sodium_serving: 0.08,
            },
          }),
        };
      }
      if (gtin === OFF_FAKE_CODES.caloriesOnly.padStart(14, '0')) {
        return { kind: 'found', raw: raw({ product_name: 'Test sparkling drink', states_tags: ['en:nutrition-facts-to-be-completed'], nutriments: { 'energy-kcal_100g': 42 } }) };
      }
      if (gtin === OFF_FAKE_CODES.unavailable.padStart(14, '0')) return { kind: 'unavailable' };
      return { kind: 'not_found' };
    },
  };
}
