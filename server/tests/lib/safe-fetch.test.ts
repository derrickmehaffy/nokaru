/**
 * The guards of recipe import from a link (docs/contracts/recipe-import.md §5.2–§5.4, the tests §5.8
 * lists). No network: names resolve through a fake resolver, and hops are fakes.
 */
import type { LookupAddress } from 'node:dns';

import { request } from 'undici';

import { PAGE_LIMITS, recipeFromJsonLd, readPage } from '../../src/lib/recipe-page';
import { toRecipe } from '../../src/services/estimator/recipe-photo';
import { FETCH_LIMITS, ImportFailed, checkUrl, checkedLookup, fetchPage, importDispatcher, isPublicAddress, siteOf, type Hop, type HopFn } from '../../src/lib/safe-fetch';

const OWN = new Set(['nokaru.app', 'api.nokaru.app', 'app.strapiapp.com']);

describe('§5.3: only public unicast addresses', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1',
    '192.168.1.1', '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '100::1', '2001:db8::1',
    // IPv4 carried in IPv6: judged as the IPv4 inside
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a9fe:a9fe', '2002:c0a8:0101::1',
    // Outside global unicast, or special inside it (allowlist): IPv4-compatible, SIIT, site-local,
    // local NAT64, Teredo, benchmarking, the newer documentation range; the 6to4 relay
    '::7f00:1', '::ffff:0:7f00:1', 'fec0::1', '64:ff9b:1::1', '2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:2::1', '3fff::1', '192.88.99.1', '4000::1',
  ])('%s is refused', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808'])('%s is public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('§5.3: the check runs inside the connection’s own lookup', () => {
  const resolver = (table: Record<string, string[]>) => (hostname: string, cb: (e: Error | null, a: LookupAddress[]) => void) =>
    table[hostname] ? cb(null, table[hostname].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))) : cb(new Error('ENOTFOUND'), []);
  const look = (table: Record<string, string[]>, host: string, all = false) =>
    new Promise<{ error: Error | null; result: unknown }>((resolve) =>
      (checkedLookup(resolver(table)) as unknown as (h: string, o: object, cb: (e: Error | null, r?: unknown) => void) => void)(host, { all }, (error, result) => resolve({ error, result })),
    );

  it('a public name answers its address; a private one, a name with one private address among public ones, and an IPv4-mapped one are refused', async () => {
    expect(await look({ 'ok.test': ['93.184.216.34'] }, 'ok.test')).toEqual({ error: null, result: '93.184.216.34' });
    for (const addresses of [['10.0.0.5'], ['93.184.216.34', '127.0.0.1'], ['::ffff:169.254.169.254']]) {
      const { error } = await look({ 'bad.test': addresses }, 'bad.test');
      expect(error).toBeInstanceOf(ImportFailed);
    }
    expect((await look({}, 'nowhere.test')).error).toBeInstanceOf(ImportFailed);
  });

  it('the import’s dispatcher uses it: a name resolving to loopback never gets a connection', async () => {
    const dispatcher = importDispatcher(resolver({ 'evil.test': ['127.0.0.1'] }));
    try {
      const error = await request('https://evil.test/', { dispatcher }).then(
        () => null,
        (e: unknown) => e,
      );
      // The lookup's own refusal, not a refused connection
      expect(error).toBeInstanceOf(ImportFailed);
      expect((error as ImportFailed).why).toBe('blocked address');
    } finally {
      await dispatcher.destroy();
    }
  });
});

describe('§5.2: refused before any lookup', () => {
  it.each([
    ['http', 'http://example.com/r'],
    ['ftp', 'ftp://example.com/r'],
    ['port 8443', 'https://example.com:8443/r'],
    ['a user name', 'https://user@example.com/r'],
    ['a password', 'https://user:pw@example.com/r'],
    ['dotted IPv4', 'https://93.184.216.34/r'],
    ['decimal IPv4', 'https://2130706433/r'],
    ['octal IPv4', 'https://0177.0.0.1/r'],
    ['hex IPv4', 'https://0x7f000001/r'],
    ['mixed hex', 'https://0x7f.1/r'],
    ['IPv6 literal', 'https://[::1]/r'],
    ['single label', 'https://intranet/r'],
    ['localhost', 'https://localhost/r'],
    ['.localhost', 'https://app.localhost/r'],
    ['.local', 'https://printer.local/r'],
    ['.internal', 'https://metadata.google.internal/r'],
    ['.home.arpa', 'https://router.home.arpa/r'],
    ['our own host', 'https://api.nokaru.app/api/health'],
    ['our Cloud host', 'https://app.strapiapp.com/'],
    // Normalised before the string checks (QA on #457): case, trailing dots, an empty label
    ['our own host, trailing dot', 'https://nokaru.app./r'],
    ['our own host, upper case and dots', 'https://API.NOKARU.APP../r'],
    ['localhost, trailing dot', 'https://localhost./r'],
    ['localhost, two trailing dots', 'https://localhost../r'],
    ['.local, trailing dot', 'https://printer.local./r'],
    ['an empty label', 'https://a..example.com/r'],
    ['over 253 characters', `https://${'a'.repeat(250)}.com/`],
    ['not a URL', 'example.com'],
  ])('%s', (_n, url) => {
    expect(() => checkUrl(url, OWN)).toThrow(ImportFailed);
  });

  it('an ordinary https address passes, with or without :443; site is its plain lowercase host', () => {
    expect(checkUrl('https://Example.com/recipes/1?x=1', OWN).hostname).toBe('example.com');
    expect(checkUrl('https://example.com:443/r', OWN).hostname).toBe('example.com');
    expect(siteOf(new URL('https://WWW.Example.com:443/a?b'))).toBe('www.example.com');
    // An internationalised name is checked and shown as punycode; a trailing dot is dropped
    expect(checkUrl('https://bücher.example/r', OWN).hostname).toBe('xn--bcher-kva.example');
    expect(siteOf(new URL('https://Example.com./r'))).toBe('example.com');
    expect(siteOf(new URL(`https://${'a'.repeat(95)}.example.com/`))).toBeNull();
  });
});

describe('§5.4: the fetch', () => {
  const body = async function* (text: string) {
    yield Buffer.from(text);
  };
  const hopOf = (answers: Array<Partial<Hop>>) => {
    const urls: string[] = [];
    const hop: HopFn = async (url) => {
      urls.push(url.href);
      const a = answers[Math.min(urls.length - 1, answers.length - 1)];
      return { status: 200, contentType: 'text/html; charset=utf-8', body: body('<p>ok</p>'), close: async () => undefined, ...a };
    };
    return { urls, hop };
  };
  const run = (start: string, hop: HopFn) => fetchPage(new URL(start), hop, AbortSignal.timeout(5_000), OWN);

  it('a page: its text', async () => {
    expect(await run('https://example.com/r', hopOf([{}]).hop)).toBe('<p>ok</p>');
  });

  it('up to 3 redirects are followed, each checked again; a fourth is refused', async () => {
    const three = hopOf([{ status: 301, location: '/a' }, { status: 302, location: 'https://cdn.example.com/b' }, { status: 307, location: '/c' }, {}]);
    expect(await run('https://example.com/r', three.hop)).toBe('<p>ok</p>');
    expect(three.urls).toEqual(['https://example.com/r', 'https://example.com/a', 'https://cdn.example.com/b', 'https://cdn.example.com/c']);
    const four = hopOf([{ status: 302, location: '/1' }, { status: 302, location: '/2' }, { status: 302, location: '/3' }, { status: 302, location: '/4' }]);
    await expect(run('https://example.com/r', four.hop)).rejects.toThrow(ImportFailed);
    expect(four.urls).toHaveLength(FETCH_LIMITS.maxRedirects + 1);
  });

  it.each([
    ['https to http', 'http://example.com/r'],
    ['a private address', 'https://10.0.0.1/r'],
    ['loopback by name', 'https://localhost/r'],
    ['our own host', 'https://api.nokaru.app/'],
    ['port 8443', 'https://example.com:8443/r'],
  ])('a redirect to %s is refused, and never requested', async (_n, location) => {
    const h = hopOf([{ status: 302, location }, {}]);
    await expect(run('https://example.com/r', h.hop)).rejects.toThrow(ImportFailed);
    expect(h.urls).toEqual(['https://example.com/r']);
  });

  it.each([
    ['not html', { contentType: 'application/json' }],
    ['no type', { contentType: undefined }],
    ['an error status', { status: 500 }],
    ['a 404', { status: 404 }],
  ])('%s is refused', async (_n, answer) => {
    await expect(run('https://example.com/r', hopOf([answer]).hop)).rejects.toThrow(ImportFailed);
  });

  it('a body over 2 MB decoded is refused, and reading stops there', async () => {
    let chunks = 0;
    const big = async function* () {
      for (let i = 0; i < 100; i++) {
        chunks++;
        yield Buffer.alloc(64 * 1024, 0x61);
      }
    };
    await expect(run('https://example.com/r', hopOf([{ body: big() }]).hop)).rejects.toThrow(ImportFailed);
    expect(chunks).toBeLessThan(40);
  });

  it('a failing hop (DNS, TLS, timeout) is the same ImportFailed', async () => {
    const hop: HopFn = async () => {
      throw new Error('ECONNRESET');
    };
    await expect(run('https://example.com/r', hop)).rejects.toThrow(ImportFailed);
  });
});

describe('§5.6: reading the page', () => {
  const ld = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
  const recipe = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: 'Chili',
    recipeIngredient: ['500 g beef', '1 can beans', 'salt to taste'],
    recipeInstructions: [{ '@type': 'HowToStep', text: 'Brown the beef.' }, 'Simmer.'],
    recipeYield: '4 servings',
    totalTime: 'PT1H10M',
    nutrition: { calories: '520 kcal', proteinContent: '38 g' },
  };

  it('JSON-LD Recipe, also inside @graph: fields read through a strict schema; @context is never fetched', () => {
    const spy = jest.spyOn(globalThis, 'fetch');
    const page = readPage(`<html><head>${ld({ '@graph': [{ '@type': 'WebPage' }, recipe] })}</head><body><p>Hello</p></body></html>`);
    const out = recipeFromJsonLd(page.jsonLd);
    expect(out).toMatchObject({
      title: 'Chili',
      servings: 4,
      prepMinutes: 70,
      ingredients: [{ qty: '500 g', name: 'beef' }, { qty: '1 can', name: 'beans' }, { qty: '', name: 'salt to taste' }],
      steps: ['Brown the beef.', 'Simmer.'],
      perServing: { kcal: 520, proteinG: 38 },
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('ingredient and step lines are cut to 500 characters, and to 200 lines, before any pattern reads them (security on #464)', () => {
    const long = `500 g ${'x'.repeat(300_000)}`;
    const many = Array.from({ length: 2_000 }, (_, i) => `${i} g flour`);
    const steps = Array.from({ length: 2_000 }, (_, i) => `Stir ${i}.`);
    const block = JSON.stringify({ ...recipe, recipeIngredient: [long, ...many], recipeInstructions: ['y'.repeat(50_000), ...steps] });
    expect(block.length).toBeLessThan(PAGE_LIMITS.blockBytes);
    const out = recipeFromJsonLd([block])!;
    expect(out.ingredients).toHaveLength(PAGE_LIMITS.lines);
    expect(out.ingredients[0].qty).toBe('500 g');
    expect(`${out.ingredients[0].qty} ${out.ingredients[0].name}`).toHaveLength(PAGE_LIMITS.lineChars);
    expect(out.steps[0]).toHaveLength(PAGE_LIMITS.lineChars);
    expect(out.steps).toHaveLength(PAGE_LIMITS.lines);
  });

  it('visible text only: scripts, styles and hidden tags left out; nothing is followed', () => {
    const page = readPage('<html><head><title>T</title><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="canonical" href="https://evil.example"></head><body><script>steal()</script><style>p{}</style><h1>Soup</h1><p>Boil water.</p><iframe src="https://evil.example"></iframe></body></html>');
    expect(page.text).toBe('Soup\nBoil water.');
    expect(page.jsonLd).toEqual([]);
  });

  it('at most 20 JSON-LD blocks are read; a block too large or too deep is skipped', () => {
    const many = Array.from({ length: 25 }, () => ld({ '@type': 'WebPage' })).join('') + ld(recipe);
    expect(readPage(many).jsonLd).toHaveLength(20);
    expect(recipeFromJsonLd(readPage(many).jsonLd)).toBeNull();
    let deep: unknown = recipe;
    for (let i = 0; i < 25; i++) deep = { a: deep };
    expect(recipeFromJsonLd([JSON.stringify({ ...recipe, extra: deep })])).toBeNull();
    expect(recipeFromJsonLd(['{ not json'])).toBeNull();
  });

  it.each([
    ['1,200 calories', '45 g', { kcal: 1200, proteinG: 45 }],
    ['1200 kcal', '12,5 g', { kcal: 1200, proteinG: 12.5 }],
    ['450', '38', { kcal: 450, proteinG: 38 }],
    ['1 200 kcal', '45.5 g', { kcal: 1200, proteinG: 45.5 }],
    ['1.200,5 kcal', '30 g.', { kcal: 1200.5, proteinG: 30 }],
  ])('a thousands separator or decimal comma is read as printed: %s and %s (QA 2)', (calories, proteinContent, perServing) => {
    expect(recipeFromJsonLd([JSON.stringify({ ...recipe, nutrition: { calories, proteinContent } })])).toMatchObject({ perServing });
  });

  it('an ambiguous number is not printed, so the estimator fills it in', () => {
    for (const calories of ['1.200 kcal', '1,2,3 kcal']) {
      expect(recipeFromJsonLd([JSON.stringify({ ...recipe, nutrition: { calories, proteinContent: '45 g' } })])).toMatchObject({ perServing: null });
    }
  });

  it('a huge run of digits or separators in a number is read in bounded time (security review)', () => {
    const started = Date.now();
    for (const calories of [`1${','.repeat(100_000)}1`, `1${'.,'.repeat(50_000)}5 kcal`, `1${' 000'.repeat(60_000)}.`, '9'.repeat(300_000)]) {
      recipeFromJsonLd([JSON.stringify({ ...recipe, nutrition: { calories, proteinContent: '45 g' } })]);
    }
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('a printed number out of range drops only perServing; the rest of the recipe is still read (QA 2 nit, #464)', () => {
    for (const calories of ['5,001 kcal', '1.200,5 kcal', '123,456 kcal', '0']) {
      const ld = recipeFromJsonLd([JSON.stringify({ ...recipe, nutrition: { calories, proteinContent: '45 g' } })]);
      expect(ld && toRecipe(ld)).toMatchObject({ kind: 'recipe', title: 'Chili', servings: 4, perServing: null });
    }
  });

  it('per serving only when the page states both', () => {
    expect(recipeFromJsonLd([JSON.stringify({ ...recipe, nutrition: { calories: '520 kcal' } })])).toMatchObject({ perServing: null });
  });
});
