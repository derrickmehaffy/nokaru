/**
 * SEC-065: Better Auth's sign-in rate-limit rows hold the client IP (`<ip>|<path>`), so they're
 * purged once past the longest window any rule uses, derived from the config.
 */
import fs from 'node:fs';
import path from 'node:path';

import { BUILT_IN_MAX_WINDOW_S, RATE_LIMIT, longestRateLimitWindowMs, purgeRateLimits } from '../../src/lib/rate-limit-purge';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const q = () => getStrapi().db.query(RATE_LIMIT as never);
const row = (key: string, lastRequest: number) => q().create({ data: { key, count: 1, lastRequest } });

it('the longest window comes from the config: our 15-minute two-factor rules here', () => {
  expect(longestRateLimitWindowMs(getStrapi())).toBe(15 * 60 * 1000);
});

it('a longer custom rule added to the config lengthens it; a shorter one doesn’t', () => {
  const key = 'plugin::end-users.rateLimit';
  const before = getStrapi().config.get(key) as Record<string, unknown>;
  try {
    getStrapi().config.set(key, { ...before, customRules: { ...(before.customRules as object), '/x': { window: 3_600, max: 1 } } });
    expect(longestRateLimitWindowMs(getStrapi())).toBe(3_600_000);
    getStrapi().config.set(key, { window: 5, customRules: { '/y': { window: 20, max: 1 } } });
    expect(longestRateLimitWindowMs(getStrapi())).toBe(BUILT_IN_MAX_WINDOW_S * 1000);
  } finally {
    getStrapi().config.set(key, before);
  }
});

it('an expired row goes, a live one stays (by the longest window)', async () => {
  const now = Date.now();
  const longest = longestRateLimitWindowMs(getStrapi());
  await row('203.0.113.7|/two-factor/verify-totp', now - longest - 1_000);
  await row('203.0.113.8|/sign-in/email', now - longest + 60_000);
  expect(await purgeRateLimits(getStrapi(), now)).toBeGreaterThanOrEqual(1);
  const left = ((await q().findMany({ select: ['key'] })) as Array<{ key: string }>).map((r) => r.key);
  expect(left).toContain('203.0.113.8|/sign-in/email');
  expect(left).not.toContain('203.0.113.7|/two-factor/verify-totp');
});

it('no Better Auth rule in the installed library is longer than BUILT_IN_MAX_WINDOW_S (an upgrade can’t outlive the purge)', () => {
  // Its exports map hides package.json, so find the installed package folder directly
  const dist = fs.realpathSync(path.join(process.cwd(), 'node_modules', 'better-auth'));
  const files = [path.join(dist, 'dist/api/rate-limiter/index.mjs'), ...fs.readdirSync(path.join(dist, 'dist/plugins')).map((p) => path.join(dist, 'dist/plugins', p, 'index.mjs'))].filter((f) => fs.existsSync(f));
  const windows = files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\bwindow:\s*(\d+)/g)].map((m) => Number(m[1])));
  expect(windows.length).toBeGreaterThan(0);
  expect(Math.max(...windows)).toBeLessThanOrEqual(BUILT_IN_MAX_WINDOW_S);
});
