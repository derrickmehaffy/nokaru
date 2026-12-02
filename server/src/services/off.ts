import { z } from 'zod';

import { NUTRIENT_MAX, type Nutrients } from '../shared/schemas';

/**
 * Open Food Facts (docs/contracts/foods-barcode.md §1, §3): the client that reads one product by
 * barcode, and the mapping from OFF's record to the lookup's product fields.
 */

/** The only host the server ever calls, and the pinned API minor (v3.5 changed `nutriments`). */
export const OFF_ORIGIN = 'https://world.openfoodfacts.org';
export const OFF_API = '/api/v3.4/product/';
/** Only what §1 needs. */
export const OFF_FIELDS = 'code,product_name,brands,serving_size,serving_quantity,nutriments,states_tags';
export const OFF_TIMEOUT_MS = 4_000;
export const OFF_MAX_BYTES = 256 * 1024;

/** A product page on OFF, built from the validated digits, never from OFF's answer. */
export const offProductUrl = (code: string) => `${OFF_ORIGIN}/product/${code}`;

/**
 * NOKARU_OFF_CONTACT: one email address, nothing else, so it can't break out of the User-Agent
 * (security on #404). Null when unset or blank: the feature is off.
 */
export function offContact(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.NOKARU_OFF_CONTACT;
  if (value === undefined || value.trim() === '') return null;
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value) || value.length > 254) {
    throw new Error('NOKARU_OFF_CONTACT must be a single email address (foods-barcode.md §5). Fix or unset it.');
  }
  return value;
}

export type OffFetch = { kind: 'found'; raw: unknown } | { kind: 'not_found' } | { kind: 'unavailable' };
export interface OffClient {
  fetch(code: string): Promise<OffFetch>;
}

/** The body, or null past `max` bytes. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The real client: `GET {OFF_ORIGIN}{OFF_API}{code}?fields=…` with the contact in the User-Agent, no
 * redirect followed, a 4 s timeout and a 256 KB cap. 200 is a record, 404 is not found, and
 * anything else (429, 503, 5xx, a redirect, a timeout, too big, not JSON) is unavailable.
 */
export function createOffClient({ contact, version, fetchImpl = fetch }: { contact: string; version: string; fetchImpl?: typeof fetch }): OffClient {
  const userAgent = `Nokaru/${version} (${contact})`;
  return {
    async fetch(code) {
      if (!/^\d{8,14}$/.test(code)) return { kind: 'unavailable' };
      try {
        const res = await fetchImpl(`${OFF_ORIGIN}${OFF_API}${code}?fields=${OFF_FIELDS}`, {
          headers: { 'User-Agent': userAgent, Accept: 'application/json' },
          redirect: 'manual',
          signal: AbortSignal.timeout(OFF_TIMEOUT_MS),
        });
        if (res.status === 404) {
          await res.body?.cancel();
          return { kind: 'not_found' };
        }
        if (res.status !== 200) {
          await res.body?.cancel();
          return { kind: 'unavailable' };
        }
        const text = await readCapped(res, OFF_MAX_BYTES);
        if (text === null) return { kind: 'unavailable' };
        return { kind: 'found', raw: JSON.parse(text) as unknown };
      } catch {
        return { kind: 'unavailable' };
      }
    },
  };
}

/** The lookup's product fields, as cached (foods-barcode.md §1–§2). */
export interface OffProduct {
  name: string;
  brand: string | null;
  servingSize: string | null;
  servingQuantityG: number | null;
  per100g: Per;
  perServing: Per | null;
  complete: boolean;
}
type Per = { kcal: number | null; proteinG: number | null; nutrients: Nutrients };

const Num = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]);
/** OFF's record, read strictly: a field of the wrong type makes the whole answer unreadable. */
const OffRecord = z.object({
  product: z.object({
    product_name: z.string().optional(),
    brands: z.string().optional(),
    serving_size: z.string().optional(),
    serving_quantity: Num.optional(),
    nutriments: z.record(z.string(), z.unknown()).optional(),
    states_tags: z.array(z.string()).optional(),
  }),
});

// Control, bidirectional-override, zero-width, soft-hyphen and tag characters (security on #404, #416)
const HIDDEN = /[\p{Cc}\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;
/** Plain text: hidden characters removed, spaces collapsed, trimmed, cut to `max`; null if empty. */
export const plainText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replace(HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return text === '' ? null : text;
};

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const NUTRIENT_FROM_OFF: Array<[keyof typeof NUTRIENT_MAX, string, number, number]> = [
  // [our key, OFF's key, factor to our unit, decimals]
  ['fatG', 'fat', 1, 1],
  ['carbsG', 'carbohydrates', 1, 1],
  ['sugarG', 'sugars', 1, 1],
  ['fibreG', 'fiber', 1, 1],
  ['sodiumMg', 'sodium', 1000, 0],
];

/**
 * OFF's record as the lookup's product, or null when it isn't one (no name: not found). Numbers in
 * their bounds are kept, rounded; one outside is dropped and the product marked incomplete. kcal from
 * kJ ÷ 4.184 when only kJ is given; sodium from OFF's grams; salt never becomes sodium.
 */
export function toProduct(raw: unknown): OffProduct | null | 'unreadable' {
  const parsed = OffRecord.safeParse(raw);
  if (!parsed.success) return 'unreadable';
  const p = parsed.data.product;
  const name = plainText(p.product_name, 200);
  if (!name) return null;
  const n = p.nutriments ?? {};
  let complete = !(p.states_tags ?? []).includes('en:nutrition-facts-to-be-completed');
  const num = (key: string): number | undefined => {
    const v = Num.safeParse(n[key]);
    return v.success && Number.isFinite(v.data) ? v.data : undefined;
  };
  const bounded = (value: number | undefined, max: number, places: number): number | null => {
    if (value === undefined) return null;
    if (value < 0 || value > max) {
      complete = false;
      return null;
    }
    return round(value, places);
  };
  const per = (suffix: string, kcalMax: number, proteinMax: number, nutrientFactor: number): Per => {
    const kj = num(`energy-kj${suffix}`);
    const kcal = num(`energy-kcal${suffix}`) ?? (kj === undefined ? undefined : kj / 4.184);
    const nutrients: Record<string, number> = {};
    for (const [ours, theirs, factor, places] of NUTRIENT_FROM_OFF) {
      const offValue = num(`${theirs}${suffix}`);
      const value = bounded(offValue === undefined ? undefined : offValue * factor, NUTRIENT_MAX[ours] * nutrientFactor, places);
      if (value !== null) nutrients[ours] = value;
    }
    return { kcal: bounded(kcal, kcalMax, 0), proteinG: bounded(num(`proteins${suffix}`), proteinMax, 1), nutrients: nutrients as Nutrients };
  };
  const per100g = per('_100g', 900, 100, 1);
  const hasServing = ['energy-kcal_serving', 'energy-kj_serving', 'proteins_serving'].some((key) => num(key) !== undefined);
  const perServing = hasServing ? per('_serving', 5_000, 500, 1) : null;
  if (per100g.kcal === null && (perServing === null || perServing.kcal === null)) complete = false;
  const quantity = p.serving_quantity === undefined ? null : p.serving_quantity;
  const servingQuantityG = quantity === null || !Number.isFinite(quantity) ? null : bounded(quantity, 5_000, 1) || null;
  return {
    name,
    brand: plainText((p.brands ?? '').split(',')[0], 100),
    servingSize: plainText(p.serving_size, 100),
    servingQuantityG,
    per100g,
    perServing,
    complete,
  };
}
