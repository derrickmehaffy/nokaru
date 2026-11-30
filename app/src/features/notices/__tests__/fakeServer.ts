/**
 * A fake of GET /api/notices shaped by docs/contracts/notices.md: active notices only (startsAt <=
 * now < endsAt), newest startsAt first, at most 20, plus serverTime; 403 when signed out; and
 * the private max-age=300 / ETag headers. Version targeting is NOT applied here: the contract
 * leaves it to the app.
 */
import type { Notice } from '../schema';

export interface FakeNoticesServer {
  notices: Notice[];
  now: () => number;
  signedOut: boolean;
  fail: 'offline' | 500 | null;
  requests: { path: string; auth: string | null }[];
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export function createFakeNoticesServer(now: () => number): FakeNoticesServer {
  const server: FakeNoticesServer = {
    notices: [],
    now,
    signedOut: false,
    fail: null,
    requests: [],
    fetch: async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const auth = new Headers(init.headers).get('Authorization');
      server.requests.push({ path: url.pathname, auth });
      if (server.fail === 'offline') throw new TypeError('Network request failed');
      if (server.fail === 500) return json(500, { error: { status: 500 } });
      if (url.pathname !== '/api/notices') return json(404, {});
      if (server.signedOut || !auth) return json(403, { error: { status: 403 } });
      const t = server.now();
      const data = server.notices
        .filter((n) => Date.parse(n.startsAt) <= t && (n.endsAt == null || t < Date.parse(n.endsAt)))
        .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
        .slice(0, 20);
      return json(200, { data, serverTime: new Date(t).toISOString() }, {
        'cache-control': 'private, max-age=300',
        etag: `"${data.map((n) => n.id).join(',')}"`,
      });
    },
  };
  return server;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** A contract-valid notice with overrides. */
export function notice(p: Partial<Notice> & { id: string }): Notice {
  return {
    title: 'Planned maintenance',
    body: 'Sync pauses for about 10 minutes on Sunday at 07:00 UTC.',
    kind: 'maintenance',
    important: false,
    startsAt: '2026-11-28T00:00:00.000Z',
    endsAt: null,
    minVersionCode: null,
    maxVersionCode: null,
    link: null,
    ...p,
  };
}
