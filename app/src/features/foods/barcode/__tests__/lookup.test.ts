/** Barcode lookup (#384 P9): GTIN checks and the server's answers, against a mocked API. */
import * as apiClient from '@/api/client';
import { ApiError } from '@/api/client';

import { gtinOf, isValidGtin } from '../gtin';
import { lookupBarcode, scannedFoodOf } from '../lookup';

describe('GTIN', () => {
  it('accepts 8, 12, 13 and 14 digits with the right check digit', () => {
    for (const ok of ['96385074', '036000291452', '4006381333931', '00012345600012']) expect(isValidGtin(ok)).toBe(true);
  });
  it('refuses a wrong check digit, other lengths and non-digits', () => {
    for (const bad of ['4006381333932', '036000291453', '123456789', '40063813339310a', '', 'abcdefgh']) expect(isValidGtin(bad)).toBe(false);
  });
  it('reads a scanned value with spaces or dashes', () => {
    expect(gtinOf(' 4006381 333931 ')).toBe('4006381333931');
    expect(gtinOf('4006-3813-33931')).toBe('4006381333931');
    expect(gtinOf('4006381333932')).toBeNull();
  });
});

const BAR = {
  found: true,
  barcode: '4006381333931',
  name: 'Oat bar',
  brand: 'Brand',
  servingSize: '40g',
  per100g: { kcal: 400, proteinG: 10, nutrients: { fatG: 15, carbsG: 60 } },
  perServing: { kcal: 160, proteinG: 4, nutrients: { fatG: 6, carbsG: 24, sodiumMg: 80 } },
  complete: true,
  source: { name: 'Open Food Facts', licence: 'ODbL', url: 'https://world.openfoodfacts.org/product/4006381333931' },
};

let api: jest.SpyInstance;
beforeEach(() => {
  api = jest.spyOn(apiClient, 'apiFetch');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('lookupBarcode', () => {
  it('never sends an invalid code', async () => {
    expect(await lookupBarcode('4006381333932')).toEqual({ kind: 'invalid' });
    expect(api).not.toHaveBeenCalled();
  });

  it('asks our own server with the digits in a POST body (never the URL), and reads a found food per serving', async () => {
    api.mockResolvedValueOnce(BAR);
    const r = await lookupBarcode('4006381333931');
    expect(api.mock.calls[0][0]).toBe('/api/foods/barcode');
    expect(api.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(api.mock.calls[0][1].body as string)).toEqual({ data: { code: '4006381333931' } });
    expect(r).toEqual({
      kind: 'found',
      food: {
        barcode: '4006381333931',
        name: 'Oat bar',
        brand: 'Brand',
        servingSize: '40g',
        kcalPerServing: 160,
        proteinPerServing: 4,
        nutrients: { fatG: 6, carbsG: 24, sodiumMg: 80 },
        complete: true,
        sourceUrl: 'https://world.openfoodfacts.org/product/4006381333931',
      },
    });
  });

  it('builds the OFF link from the digits, never from the answer (security on #406)', async () => {
    api.mockResolvedValueOnce({ ...BAR, source: { name: 'Open Food Facts', licence: 'ODbL', url: 'intent://evil#Intent;scheme=market;end' } });
    const r = await lookupBarcode('4006381333931');
    expect(r).toMatchObject({ kind: 'found', food: { sourceUrl: 'https://world.openfoodfacts.org/product/4006381333931' } });
  });

  it('names the serving by its grams when OFF prints none, and skips a basis missing a number', () => {
    const f = scannedFoodOf({ ...BAR, servingSize: null, servingQuantityG: 39 } as never, '4006381333931');
    expect(f).toMatchObject({ servingSize: '39 g', kcalPerServing: 160 });
    const g = scannedFoodOf({ ...BAR, perServing: { kcal: null, proteinG: 4 } } as never, '4006381333931');
    expect(g).toMatchObject({ servingSize: '100 g', kcalPerServing: 400 });
  });

  it('uses 100 g when OFF has no serving, and drops bad nutrients', () => {
    const f = scannedFoodOf({ ...BAR, servingSize: null, perServing: null, per100g: { kcal: 400, proteinG: 10.04, nutrients: null } } as never, '4006381333931');
    expect(f).toMatchObject({ servingSize: '100 g', kcalPerServing: 400, proteinPerServing: 10, nutrients: null });
  });

  it('not found, no numbers at all, offline, busy, limited', async () => {
    api.mockResolvedValueOnce({ data: { found: false, barcode: '4006381333931' } });
    expect(await lookupBarcode('4006381333931')).toEqual({ kind: 'not_found' });
    api.mockResolvedValueOnce({ data: { ...BAR, per100g: null, perServing: null } });
    expect(await lookupBarcode('4006381333931')).toEqual({ kind: 'not_found' });
    api.mockRejectedValueOnce(new ApiError('offline'));
    expect(await lookupBarcode('4006381333931')).toEqual({ kind: 'offline' });
    api.mockRejectedValueOnce(new ApiError('server', { status: 503, body: { error: { details: { code: 'lookup_unavailable' } } } }));
    expect(await lookupBarcode('4006381333931')).toEqual({ kind: 'unavailable' });
    api.mockRejectedValueOnce(new ApiError('server', { status: 429, body: { error: { details: { code: 'too_many_lookups' } } } }));
    expect(await lookupBarcode('4006381333931')).toEqual({ kind: 'limited' });
  });

  it('never logs the barcode', async () => {
    const warn = console.warn as jest.Mock;
    api.mockRejectedValueOnce(new Error('boom'));
    await lookupBarcode('4006381333931');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('4006381333931');
  });
});
