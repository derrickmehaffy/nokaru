/**
 * The Open Food Facts client and mapping (docs/contracts/foods-barcode.md §1, §3). The fixture is a
 * real v3.4 answer (a public product, read from OFF's staging host on 2026-12-01), trimmed to the
 * fields we ask for. No network.
 */
import fixture from '../fixtures/off/cheerios-v3.4.json';
import { OFF_API, OFF_FIELDS, OFF_ORIGIN, createOffClient, offContact, plainText, toProduct } from '../../src/services/off';
import { OFF_FAKE_CODES, assertOffFakeAllowed, fakeOffClient, offFakeOn } from '../../src/lib/off-fake';
import { BarcodeLookupResult, isValidGtin } from '../../src/shared/schemas';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const withProduct = (over: Record<string, unknown>, nutriments?: Record<string, unknown>) => {
  const raw = clone(fixture) as { product: Record<string, unknown> };
  Object.assign(raw.product, over);
  if (nutriments) raw.product.nutriments = nutriments;
  return raw;
};

describe('toProduct (§1)', () => {
  it('the pinned v3.4 fixture: name, brand, serving, per 100 g and per serving, sodium in mg, complete', () => {
    const product = toProduct(fixture);
    expect(product).toEqual({
      name: 'Cheerios',
      brand: 'Cheerios',
      servingSize: '39g',
      servingQuantityG: 39,
      per100g: { kcal: 359, proteinG: 12.8, nutrients: { fatG: 6.4, carbsG: 74.4, sugarG: 5.1, fibreG: 10.3, sodiumMg: 487 } },
      perServing: { kcal: 140, proteinG: 5, nutrients: { fatG: 2.5, carbsG: 29, sugarG: 2, fibreG: 4, sodiumMg: 190 } },
      complete: true,
    });
    // Answered as the shared schema says
    expect(BarcodeLookupResult.safeParse({ found: true, barcode: '0016000275287', ...(product as object), source: { name: 'Open Food Facts', licence: 'ODbL', url: 'https://world.openfoodfacts.org/product/0016000275287' }, fetchedOn: '2026-12-01' }).success).toBe(true);
  });

  it('kcal from kJ ÷ 4.184 when only kJ is given; salt never becomes sodium', () => {
    const product = toProduct(withProduct({}, { 'energy-kj_100g': 1000, proteins_100g: 5, salt_100g: 1.2 }));
    expect(product).toMatchObject({ per100g: { kcal: 239, proteinG: 5, nutrients: {} }, perServing: null });
  });

  it('a value out of bounds is dropped, never clamped, and the product is incomplete', () => {
    const product = toProduct(withProduct({}, { 'energy-kcal_100g': 950, proteins_100g: 7, fat_100g: -1, sodium_100g: 0.4 }));
    expect(product).toMatchObject({ per100g: { kcal: null, proteinG: 7, nutrients: { sodiumMg: 400 } }, complete: false });
    expect((product as { per100g: { nutrients: object } }).per100g.nutrients).not.toHaveProperty('fatG');
  });

  it('OFF marking the nutrition facts incomplete, or no kcal at all, makes it incomplete', () => {
    expect(toProduct(withProduct({ states_tags: ['en:nutrition-facts-to-be-completed'] }))).toMatchObject({ complete: false });
    expect(toProduct(withProduct({}, { proteins_100g: 5 }))).toMatchObject({ complete: false, per100g: { kcal: null } });
  });

  it('no name is not found; a field of the wrong type is unreadable', () => {
    expect(toProduct(withProduct({ product_name: '  ' }))).toBeNull();
    expect(toProduct(withProduct({ product_name: undefined }))).toBeNull();
    expect(toProduct(withProduct({ product_name: 42 }))).toBe('unreadable');
    expect(toProduct(withProduct({ states_tags: 'en:x' }))).toBe('unreadable');
    expect(toProduct({ status: 'success' })).toBe('unreadable');
    expect(toProduct('<html>')).toBe('unreadable');
  });

  it('text is plain: bidi, zero-width and control characters removed, cut to length; the first brand only', () => {
    const product = toProduct(withProduct({ product_name: 'Ch\u202Eeer\u200Bios\u0007\n  Honey', brands: 'Brand A, Brand B', serving_size: 'x'.repeat(300) }));
    expect(product).toMatchObject({ name: 'Cheerios Honey', brand: 'Brand A' });
    expect((product as { servingSize: string }).servingSize).toHaveLength(100);
    expect(plainText('\u2066\u2067\uFEFF', 10)).toBeNull();
    // Soft hyphen, the Mongolian vowel separator and tag characters (security on #416)
    expect(plainText('Ch\u00ADeer\u180Eios\u{E0041}\u{E007F}', 20)).toBe('Cheerios');
  });
});

describe('the client (§3)', () => {
  type Call = { url: string; init: RequestInit };
  const fakeFetch = (respond: () => Response | Promise<Response>) => {
    const calls: Call[] = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return respond();
    }) as unknown as typeof fetch;
    return { calls, impl };
  };
  const client = (impl: typeof fetch) => createOffClient({ contact: 'ops@example.org', version: '1.6.0', fetchImpl: impl });

  it('one GET to the fixed host and pinned version, only the fields needed, the contact in the User-Agent, no redirect, a timeout', async () => {
    const f = fakeFetch(() => new Response(JSON.stringify(fixture), { status: 200 }));
    const out = await client(f.impl).fetch('0016000275287');
    expect(out).toEqual({ kind: 'found', raw: fixture });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(`${OFF_ORIGIN}${OFF_API}0016000275287?fields=${OFF_FIELDS}`);
    expect(f.calls[0].url.startsWith('https://world.openfoodfacts.org/api/v3.4/product/')).toBe(true);
    expect(f.calls[0].init.headers).toMatchObject({ 'User-Agent': 'Nokaru/1.6.0 (ops@example.org)' });
    expect(f.calls[0].init.redirect).toBe('manual');
    expect(f.calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('404 is not found; 429, 503, 500, a redirect and a thrown fetch are unavailable', async () => {
    expect(await client(fakeFetch(() => new Response('{}', { status: 404 })).impl).fetch('0016000275287')).toEqual({ kind: 'not_found' });
    for (const status of [429, 503, 500, 302]) {
      expect(await client(fakeFetch(() => new Response('{}', { status })).impl).fetch('0016000275287')).toEqual({ kind: 'unavailable' });
    }
    const thrown = fakeFetch(() => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    expect(await client(thrown.impl).fetch('0016000275287')).toEqual({ kind: 'unavailable' });
  });

  it('a valid JSON answer streamed past 256 KB is cut off: unavailable, and the rest is never read (QA 3 on #416)', async () => {
    // 8 MB of valid JSON in 64 KB chunks, produced only as they're read
    const chunk = 'x'.repeat(64 * 1024);
    const chunks = 128;
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const enc = new TextEncoder();
        if (pulled === 0) controller.enqueue(enc.encode('{"product":{"product_name":"'));
        if (pulled < chunks) controller.enqueue(enc.encode(chunk));
        else {
          controller.enqueue(enc.encode('"}}'));
          controller.close();
        }
        pulled++;
      },
    });
    const out = await client(fakeFetch(() => new Response(body, { status: 200 })).impl).fetch('0016000275287');
    expect(out).toEqual({ kind: 'unavailable' });
    expect(pulled).toBeLessThan(16);
  });

  it('an answer over 256 KB, or not JSON, is unavailable; a code that is not digits never leaves', async () => {
    expect(await client(fakeFetch(() => new Response('x'.repeat(300 * 1024), { status: 200 })).impl).fetch('0016000275287')).toEqual({ kind: 'unavailable' });
    expect(await client(fakeFetch(() => new Response('<html>', { status: 200 })).impl).fetch('0016000275287')).toEqual({ kind: 'unavailable' });
    const f = fakeFetch(() => new Response('{}', { status: 200 }));
    expect(await client(f.impl).fetch('../admin')).toEqual({ kind: 'unavailable' });
    expect(f.calls).toHaveLength(0);
  });
});

describe('NOKARU_OFF_CONTACT (§5)', () => {
  it('unset or blank: off', () => {
    expect(offContact({})).toBeNull();
    expect(offContact({ NOKARU_OFF_CONTACT: '  ' })).toBeNull();
  });
  it('one email address: on', () => {
    expect(offContact({ NOKARU_OFF_CONTACT: 'ops+off@example.org' })).toBe('ops+off@example.org');
  });
  it.each(['a@b.org, c@d.org', 'Ops <ops@example.org>', 'ops@example.org) (x', 'ops@example.org\r\nX-Evil: 1', 'not an email', 'ops@example'])('%j is refused at boot', (value) => {
    expect(() => offContact({ NOKARU_OFF_CONTACT: value })).toThrow(/single email/);
  });
});

describe('OFF_FAKE (§5)', () => {
  it('refused like AI_FAKE: production, Strapi Cloud, a public https address; allowed locally', () => {
    expect(() => assertOffFakeAllowed({ OFF_FAKE: '1', NODE_ENV: 'production' })).toThrow(/OFF_FAKE/);
    expect(() => assertOffFakeAllowed({ OFF_FAKE: '1', CLOUD_APP_URL: 'https://x.strapiapp.com' })).toThrow(/OFF_FAKE/);
    expect(() => assertOffFakeAllowed({ OFF_FAKE: '1', NODE_ENV: 'development', PUBLIC_URL: 'https://nokaru.example.org' })).toThrow(/OFF_FAKE/);
    expect(() => assertOffFakeAllowed({ OFF_FAKE: '1', NODE_ENV: 'development', PUBLIC_URL: 'http://10.0.2.2:1337' })).not.toThrow();
    expect(offFakeOn({ OFF_FAKE: '1', NODE_ENV: 'development' })).toBe(true);
    expect(offFakeOn({ OFF_FAKE: '1', NODE_ENV: 'production' })).toBe(false);
    expect(offFakeOn({})).toBe(false);
  });

  it('the fixed set, read through the real mapping: full, calories only, not found, unavailable', async () => {
    const fake = fakeOffClient();
    const full = await fake.fetch(OFF_FAKE_CODES.full);
    expect(full.kind).toBe('found');
    expect(toProduct((full as { raw: unknown }).raw)).toMatchObject({ name: 'Test oat bar', perServing: { kcal: 160, proteinG: 4 }, complete: true });
    const lean = await fake.fetch(OFF_FAKE_CODES.caloriesOnly);
    expect(toProduct((lean as { raw: unknown }).raw)).toMatchObject({ per100g: { kcal: 42, proteinG: null }, perServing: null, complete: false });
    expect(await fake.fetch(OFF_FAKE_CODES.notFound)).toEqual({ kind: 'not_found' });
    expect(await fake.fetch('0016000275287')).toEqual({ kind: 'not_found' });
    expect(await fake.fetch(OFF_FAKE_CODES.unavailable)).toEqual({ kind: 'unavailable' });
    for (const code of Object.values(OFF_FAKE_CODES)) expect(isValidGtin(code)).toBe(true);
  });
});
