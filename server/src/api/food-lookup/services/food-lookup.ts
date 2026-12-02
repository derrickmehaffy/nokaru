import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

import { fakeOffClient, offFakeOn } from '../../../lib/off-fake';
import { consumeRate } from '../../../lib/shared-attempts';
import { createOffClient, offContact, offProductUrl, toProduct, type OffClient, type OffProduct } from '../../../services/off';
import { toGtin14, type BarcodeLookupResult } from '../../../shared/schemas';

const CACHE = 'api::food-product-cache.food-product-cache';
/** A hit younger than this answers without calling OFF (foods-barcode.md §2). */
export const FRESH_MS = 30 * 86_400_000;
/** A miss is remembered this long. */
export const NOT_FOUND_MS = 86_400_000;
/** The server-wide budget toward OFF, shared by every instance (§3): 12 a minute, OFF allows 15. */
export const OFF_BUDGET = { max: 12, windowMs: 60_000 };

export type Lookup = { kind: 'answer'; body: BarcodeLookupResult } | { kind: 'unavailable'; retryAfter: number };
type Row = { id: number; payload: OffProduct | null; fetchedAt: string | Date; notFoundUntil: string | Date | null };

const time = (v: string | Date | null) => (v === null ? NaN : new Date(v).getTime());
const day = (v: string | Date) => new Date(v).toISOString().slice(0, 10);

/**
 * `strapi.service('api::food-lookup.food-lookup')` (foods-barcode.md §1–§3): the cache in front of
 * Open Food Facts. The real client is built from NOKARU_OFF_CONTACT; tests swap in a fake with
 * `use()`. Nothing here knows who asked: the per-user limits are the controller's.
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  let injected: OffClient | null = null;
  let real: { contact: string; client: OffClient } | null = null;
  /** One OFF read per barcode at a time on this instance (a scan and a stale refresh share it). */
  const inFlight = new Map<string, Promise<'stored' | 'unavailable'>>();

  const version = (() => {
    try {
      return String((JSON.parse(readFileSync(path.join(strapi.dirs.app.root, 'package.json'), 'utf8')) as { version?: unknown }).version ?? '0');
    } catch {
      return '0';
    }
  })();

  let fake: OffClient | null = null;
  /** The client, or null while the feature is off (no contact, and no OFF_FAKE). */
  const client = (): OffClient | null => {
    if (injected && (offFakeOn() || offContact())) return injected;
    if (offFakeOn()) return (fake ??= fakeOffClient());
    const contact = offContact();
    if (!contact) return null;
    if (injected) return injected;
    if (real?.contact !== contact) real = { contact, client: createOffClient({ contact, version }) };
    return real.client;
  };

  const cache = () => strapi.db.query(CACHE);

  /** Writes one read into the cache; a concurrent first write by another instance becomes an update. */
  const store = async (key: string, data: { payload: OffProduct | null; fetchedAt: Date; notFoundUntil: Date | null }) => {
    const existing = (await cache().findOne({ where: { barcode: key }, select: ['id'] })) as { id: number } | null;
    if (existing) return void (await cache().update({ where: { id: existing.id }, data }));
    try {
      await cache().create({ data: { barcode: key, ...data } });
    } catch {
      await cache().update({ where: { barcode: key }, data });
    }
  };

  /**
   * One OFF read of `code` into the cache, within the budget. Errors are never cached (§2): only a
   * product or OFF's "not found" is written.
   */
  const read = (off: OffClient, code: string, key: string): Promise<'stored' | 'unavailable'> => {
    const running = inFlight.get(key);
    if (running) return running;
    const work = (async () => {
      const budget = await consumeRate(strapi, 'off-budget', 'server', OFF_BUDGET.max, OFF_BUDGET.windowMs);
      if (!budget.ok) return 'unavailable' as const;
      const answer = await off.fetch(code);
      const now = new Date();
      if (answer.kind === 'not_found') {
        await store(key, { payload: null, fetchedAt: now, notFoundUntil: new Date(now.getTime() + NOT_FOUND_MS) });
        return 'stored' as const;
      }
      if (answer.kind === 'unavailable') return 'unavailable' as const;
      const product = toProduct(answer.raw);
      if (product === 'unreadable') return 'unavailable' as const;
      // A product without a name is not found (§1)
      if (product === null) await store(key, { payload: null, fetchedAt: now, notFoundUntil: new Date(now.getTime() + NOT_FOUND_MS) });
      else await store(key, { payload: product, fetchedAt: now, notFoundUntil: null });
      return 'stored' as const;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, work);
    return work;
  };

  const answer = (code: string, row: Row): BarcodeLookupResult =>
    row.payload
      ? { found: true, barcode: code, ...row.payload, source: { name: 'Open Food Facts', licence: 'ODbL', url: offProductUrl(code) }, fetchedOn: day(row.fetchedAt) }
      : { found: false, barcode: code };

  const cached = async (key: string) =>
    (await cache().findOne({ where: { barcode: key }, select: ['id', 'payload', 'fetchedAt', 'notFoundUntil'] })) as Row | null;

  return {
    /** Whether the feature is on: NOKARU_OFF_CONTACT is set (it's checked at boot), or OFF_FAKE. */
    enabled: (): boolean => offFakeOn() || offContact() !== null,
    use(fake: OffClient | null) {
      injected = fake;
    },
    /** For tests: wait for any background refresh. */
    settled: () => Promise.allSettled([...inFlight.values()]),

    /** A lookup of a validated GTIN (§1–§2): from the cache, or one OFF read within the budget. */
    async lookup(code: string): Promise<Lookup> {
      const off = client();
      if (!off) return { kind: 'unavailable', retryAfter: 3600 };
      const key = toGtin14(code);
      const now = Date.now();
      const hit = await cached(key);
      if (hit?.payload) {
        // Stale: answered at once, refreshed in the background within the budget (§2, §3)
        if (now - time(hit.fetchedAt) >= FRESH_MS) void read(off, code, key).catch(() => undefined);
        return { kind: 'answer', body: answer(code, hit) };
      }
      if (hit && time(hit.notFoundUntil) > now) return { kind: 'answer', body: answer(code, hit) };
      if ((await read(off, code, key)) === 'unavailable') return { kind: 'unavailable', retryAfter: 60 };
      const row = await cached(key);
      return row ? { kind: 'answer', body: answer(code, row) } : { kind: 'unavailable', retryAfter: 60 };
    },
  };
};
