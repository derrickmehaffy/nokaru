/**
 * Looking a barcode up (#384 P9, docs/contracts/foods-barcode.md): only the digits go to Nokaru's
 * own server, in a POST body (`POST /api/foods/barcode`, so no log holds the code beside an IP),
 * which asks Open Food Facts and caches the answer. The phone never calls OFF. Offered only when
 * the server announces `barcodeLookup`.
 */
import { Nutrients } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';

import { isValidGtin } from './gtin';

// Either number may be null (contract §1: a value out of bounds is dropped, never clamped)
const Numbers = z.object({
  kcal: z.number().min(0).max(5_000).nullable().catch(null),
  proteinG: z.number().min(0).max(500).nullable().catch(null),
  // A malformed or out-of-range value is dropped, not a failed lookup
  nutrients: Nutrients.nullable().optional().catch(null),
});

const Found = z.object({
  found: z.literal(true),
  barcode: z.string(),
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(100).nullable().optional().catch(null),
  servingSize: z.string().trim().max(100).nullable().optional().catch(null),
  servingQuantityG: z.number().positive().max(5_000).nullable().optional().catch(null),
  per100g: Numbers.nullable().optional().catch(null),
  perServing: Numbers.nullable().optional().catch(null),
  complete: z.boolean().catch(false),
});
const NotFound = z.object({ found: z.literal(false) });
const Answer = z.object({ data: z.union([Found, NotFound]) }).or(z.union([Found, NotFound]));

/** The food as the result screen shows it: one serving basis, OFF's serving or 100 g. */
export interface ScannedFood {
  barcode: string;
  name: string;
  brand: string | null;
  /** What one "serving" is here: OFF's printed serving ("39g"), or "100 g". */
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  nutrients: Nutrients | null;
  /** OFF marks its nutrition facts incomplete: "Check against the label". */
  complete: boolean;
  /**
   * The product's page at OFF, for the attribution link: built here from the validated digits,
   * never taken from the answer (security on #406: a URL from the wire could be any scheme).
   */
  sourceUrl: string;
}

export type LookupResult =
  | { kind: 'found'; food: ScannedFood }
  | { kind: 'not_found' }
  | { kind: 'invalid' }
  | { kind: 'offline' }
  | { kind: 'unavailable' }
  | { kind: 'limited' };

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

/** OFF's page for a product: a fixed https host and digits only (the code is a validated GTIN). */
export const offProductUrl = (code: string): string => `https://world.openfoodfacts.org/product/${code.replace(/\D/g, '')}`;

type Basis = { size: string; n: { kcal: number; proteinG: number; nutrients?: z.infer<typeof Numbers>['nutrients'] } };
const withNumbers = (size: string | null, n: z.infer<typeof Numbers> | null | undefined): Basis | null =>
  size && n && n.kcal != null && n.proteinG != null ? { size, n: { kcal: n.kcal, proteinG: n.proteinG, nutrients: n.nutrients } } : null;

/** OFF's serving when it has one with both numbers, else 100 g. Null without numbers to log. */
export function scannedFoodOf(p: z.infer<typeof Found>, code: string): ScannedFood | null {
  const servingLabel = p.servingSize?.trim() || (p.servingQuantityG ? `${Math.round(p.servingQuantityG * 10) / 10} g` : null);
  const serving = withNumbers(servingLabel, p.perServing) ?? withNumbers('100 g', p.per100g);
  if (!serving) return null;
  return {
    barcode: code,
    name: p.name,
    brand: p.brand?.trim() || null,
    servingSize: serving.size.slice(0, 100),
    kcalPerServing: Math.round(serving.n.kcal),
    proteinPerServing: round1(serving.n.proteinG),
    nutrients: serving.n.nutrients ?? null,
    complete: p.complete,
    sourceUrl: offProductUrl(code),
  };
}

/** Never throws. An invalid code is refused here and never sent. */
export async function lookupBarcode(code: string, signal?: AbortSignal): Promise<LookupResult> {
  if (!isValidGtin(code)) return { kind: 'invalid' };
  try {
    const raw = await apiFetch('/api/foods/barcode', { method: 'POST', body: JSON.stringify({ data: { code } }), signal, timeoutMs: 10_000 });
    const parsed = Answer.safeParse(raw);
    if (!parsed.success) return { kind: 'unavailable' };
    const ans = 'data' in parsed.data ? parsed.data.data : parsed.data;
    if (!ans.found) return { kind: 'not_found' };
    const food = scannedFoodOf(ans, code);
    // A product with no numbers at all is as good as not found: read the label
    return food ? { kind: 'found', food } : { kind: 'not_found' };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.kind === 'offline') return { kind: 'offline' };
      if (e.code === 'too_many_lookups' || e.status === 429) return { kind: 'limited' };
      if (e.code === 'invalid_barcode') return { kind: 'invalid' };
    }
    // The error only: never the barcode with anything else
    console.warn('barcode: lookup failed', e instanceof Error ? e.message : e);
    return { kind: 'unavailable' };
  }
}
