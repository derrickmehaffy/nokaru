/**
 * __DEV__ only (required lazily by the root layout inside `if (__DEV__)`): listens for
 * `nokaru:///dev/fixture?scenario=…&next=/path` and applies the fixture (fixtures.ts), then goes to
 * `next` (an in-app path only). There is no route file for it, so in a release build the link
 * resolves to the router's not-found screen. A refusal (not signed in, unknown scenario) changes
 * nothing and says so in the dev log only.
 */
import * as Linking from 'expo-linking';
import { router, type Href } from 'expo-router';

import { useAuth } from '@/auth/state';
import { applyFixture, FIXTURES_MARKER } from './fixtures';

const PATH = 'dev/fixture';

/** The fixture link's scenario and params, or null when the URL isn't one. */
export function parseFixtureUrl(url: string): { scenario: string; params: Record<string, string>; next: string | null } | null {
  // nokaru:///dev/fixture?a=b (or nokaru://dev/fixture?…): a small parser, no URL polyfill needed
  const rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const q = rest.indexOf('?');
  const path = (q < 0 ? rest : rest.slice(0, q)).replace(/^\/+/, '').replace(/\/+$/, '');
  if (path !== PATH) return null;
  const params: Record<string, string> = {};
  for (const pair of (q < 0 ? '' : rest.slice(q + 1)).split('&').filter(Boolean)) {
    const i = pair.indexOf('=');
    try {
      const k = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
      const v = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
      if (k) params[k] = v;
    } catch {
      return null;
    }
  }
  const scenario = params.scenario ?? '';
  // An in-app path only: never a scheme or another host
  const next = params.next && /^\/[A-Za-z0-9/_?=&.-]*$/.test(params.next) && !params.next.startsWith('//') ? params.next : null;
  return { scenario, params, next };
}

/** Waits (at most `ms`) for the auth gate to settle: a link that cold-starts the app arrives while it loads. */
function authSettled(ms = 15_000): Promise<void> {
  if (useAuth.getState().status !== 'loading') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    const unsub = useAuth.subscribe((s) => s.status !== 'loading' && done());
    function done() {
      clearTimeout(t);
      unsub();
      resolve();
    }
  });
}

export async function handleFixtureUrl(url: string | null): Promise<void> {
  if (!url) return;
  const f = parseFixtureUrl(url);
  if (!f) return;
  await authSettled();
  const r = applyFixture(f.scenario, f.params);
  if (!r.ok) {
    console.warn(`${FIXTURES_MARKER}: ${f.scenario || '(none)'} refused: ${r.reason}`);
    return;
  }
  console.info(`${FIXTURES_MARKER}: ${f.scenario} applied`);
  router.replace((f.next ?? '/') as Href);
}

/** Starts listening (and handles the link the app was opened with). Returns the unsubscribe. */
export function installDevFixtures(): () => void {
  void Linking.getInitialURL().then(handleFixtureUrl);
  const sub = Linking.addEventListener('url', (e) => void handleFixtureUrl(e.url));
  return () => sub.remove();
}
