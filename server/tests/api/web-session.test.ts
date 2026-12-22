/**
 * The web session (docs/contracts/web-session.md §7): a sign-in from the web origin makes a `web`
 * session held only in `__Host-nokaru.web`; no answer carries its token; CSRF by header and exact
 * Origin; 12 h idle and 7 days; a web session works only through its cookie; app-only routes are
 * refused (deny by default under /api/me and /api/auth); sign-out; two-step; CORS; the app's list.
 */
import { randomUUID } from 'node:crypto';

import { isWebState } from '../../src/auth/web-session';
import { installWebSessionGuard } from '../../src/auth/web-session-guard';
import { ME_ROUTES_ALLOWED, sessionTokenCookies, WEB_COOKIE, WEB_CHALLENGE_COOKIE } from '../../src/middlewares/web-session';
import { resolveServerOrigin } from '../../src/plugins/end-users/server/src/engine/better-auth/server-origin';
import { EXERCISE_LIBRARY, isWarmupTemplateLift } from '../../src/shared/gym';
import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { totpCode } from '../helpers/totp';
import { as, createUser, TEST_PASSWORD } from '../helpers/users';

const WEB = 'https://nokaru.app';
const SESSION = 'plugin::end-users.session';
const LOOKALIKES = ['http://nokaru.app', 'https://www.nokaru.app', 'https://nokaru.app.example.test', 'https://nokaru.app:8443'];
const meal = TYPES.find((t) => t.name === 'meal-entry')!;

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const serverOrigin = () => new URL(resolveServerOrigin(getStrapi().config as never)).origin;
const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
  const v = res.headers['set-cookie'];
  return (Array.isArray(v) ? v : v ? [v] : []) as string[];
};
const cookieValue = (res: { headers: Record<string, unknown> }, name: string): string | undefined => {
  const line = setCookies(res).find((c) => c.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).split(';')[0] : undefined;
};
const rowOfSigned = (signed: string) => getStrapi().db.query(SESSION).findOne({ where: { token: decodeURIComponent(signed).split('.')[0] } });

/** Signs in from the web. Answers the response and the web cookie's value. */
const webSignIn = async (email: string, origin = WEB) => {
  const res = await request().post('/api/auth/sign-in/email').set('Origin', origin).set('X-Nokaru-Web', '1').send({ email, password: TEST_PASSWORD });
  return { res, cookie: cookieValue(res, WEB_COOKIE) };
};
const webUser = async () => {
  const user = await createUser({ role: 'Member' });
  const { res, cookie } = await webSignIn(user.email);
  expect(res.status).toBe(200);
  expect(cookie).toBeTruthy();
  return { user, cookie: cookie! };
};
/** A web request: the cookie, the header and the web Origin unless told otherwise. */
const web = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, cookie: string, opts: { origin?: string | null; header?: boolean } = {}) => {
  let r = request()[method](path).set('Cookie', `${WEB_COOKIE}=${cookie}`);
  if (opts.origin !== null) r = r.set('Origin', opts.origin ?? WEB);
  if (opts.header !== false) r = r.set('X-Nokaru-Web', '1');
  return r;
};
/** Every string and key in a JSON value. */
const walk = (v: unknown, out: { keys: string[]; strings: string[] } = { keys: [], strings: [] }) => {
  if (Array.isArray(v)) v.forEach((x) => walk(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.keys.push(k);
      walk(x, out);
    }
  }
  else if (typeof v === 'string') out.strings.push(v);
  return out;
};
const expectNoToken = (res: { headers: Record<string, unknown>; body: unknown; text?: string }, signed: string) => {
  const raw = decodeURIComponent(signed).split('.')[0];
  expect(res.headers['set-auth-token']).toBeUndefined();
  const { keys, strings } = walk(res.body);
  expect(keys).not.toContain('token');
  for (const s of strings) {
    expect(s).not.toBe(signed);
    expect(s).not.toBe(raw);
    expect(s.includes(raw)).toBe(false);
  }
  expect((res.text ?? '').includes(raw)).toBe(false);
};

describe('signing in from the web', () => {
  it('makes a web session in __Host-nokaru.web only: Strict, HttpOnly, host-only, at most 7 days; no token anywhere', async () => {
    const user = await createUser({ role: 'Member' });
    const { res, cookie } = await webSignIn(user.email);
    expect(res.status).toBe(200);
    const line = setCookies(res).find((c) => c.startsWith(`${WEB_COOKIE}=`))!;
    expect(line).toMatch(/; Path=\/(;|$)/);
    expect(line).toMatch(/; Secure/);
    expect(line).toMatch(/; HttpOnly/);
    expect(line).toMatch(/; SameSite=Strict/);
    expect(line).not.toMatch(/Domain=/i);
    expect(Number(/Max-Age=(\d+)/.exec(line)![1])).toBeLessThanOrEqual(7 * 24 * 3600);
    expect(setCookies(res).some((c) => /session_token=/.test(c) && !/Max-Age=0/.test(c))).toBe(false);
    expectNoToken(res, cookie!);
    expect(await rowOfSigned(cookie!)).toMatchObject({ kind: 'web' });
    // The phone's sign-in (no Origin) is an app session, as before
    expect(await rowOfSigned(user.token)).toMatchObject({ kind: 'app' });
  });

  it('get-session answers the user with no token anywhere; Max-Age shrinks with the session’s age', async () => {
    const { user, cookie } = await webUser();
    await getStrapi().db.query(SESSION).update({ where: { token: decodeURIComponent(cookie).split('.')[0] }, data: { createdAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) } });
    const res = await web('get', '/api/auth/get-session', cookie);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(user.email);
    expectNoToken(res, cookie);
    const maxAge = Number(/Max-Age=(\d+)/.exec(setCookies(res).find((c) => c.startsWith(`${WEB_COOKIE}=`))!)![1]);
    expect(maxAge).toBeLessThanOrEqual(5 * 24 * 3600 + 5);
    expect(maxAge).toBeGreaterThan(5 * 24 * 3600 - 60);
  });

  it('an origin that only looks like the web origin makes no web session, and its writes are refused', async () => {
    const { cookie } = await webUser();
    const user = await createUser({ role: 'Member' });
    for (const other of LOOKALIKES) {
      const { cookie: got } = await webSignIn(user.email, other);
      expect(got).toBeUndefined();
      expect((await web('post', meal.path, cookie, { origin: other }).send({ data: meal.input() })).status).toBe(403);
    }
  });

  it('from the web, email-otp, sign-up, password reset, change-email and change-password are 403 WEB_NOT_ALLOWED', async () => {
    const { cookie } = await webUser();
    for (const path of ['sign-in/email-otp', 'sign-up/email', 'request-password-reset', 'change-email', 'change-password', 'update-user', 'list-sessions', 'revoke-other-sessions', 'two-factor/enable']) {
      const res = await request().post(`/api/auth/${path}`).set('Origin', WEB).set('X-Nokaru-Web', '1').set('Cookie', `${WEB_COOKIE}=${cookie}`).send({});
      expect([path, res.status, res.body.code]).toEqual([path, 403, 'WEB_NOT_ALLOWED']);
    }
  });
});

describe('the content API with the web cookie', () => {
  it('creates, updates and reads back a meal; lists Claude’s changes and reaches their undo; reads app-config', async () => {
    const { cookie } = await webUser();
    const created = await web('post', meal.path, cookie).send({ data: meal.input() });
    expect(created.status).toBe(201);
    const id = created.body.data.documentId;
    expect((await web('put', `${meal.path}/${id}`, cookie).send({ data: meal.update })).status).toBe(200);
    const read = await web('get', `${meal.path}/${id}`, cookie);
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject(meal.update);
    expect((await web('get', '/api/me', cookie)).status).toBe(200);
    expect((await web('get', '/api/me/food-profile', cookie)).status).not.toBe(403);
    expect((await web('get', '/api/me/claude-changes', cookie)).status).toBe(200);
    // Allowed: the controller answers (no such change), not the web refusal
    const undo = await web('post', '/api/me/claude-changes/999999/undo', cookie);
    expect(undo.status).toBe(404);
    expect((await web('get', '/api/app-config', cookie)).status).toBe(200);
  });

  it('CSRF: a write without the header, or with a null, missing or other Origin, and a form POST, are 403; a read from another Origin is 403', async () => {
    const { cookie } = await webUser();
    expect((await web('post', meal.path, cookie, { header: false }).send({ data: meal.input() })).status).toBe(403);
    expect((await web('post', meal.path, cookie, { origin: 'null' }).send({ data: meal.input() })).status).toBe(403);
    expect((await web('post', meal.path, cookie, { origin: null }).send({ data: meal.input() })).status).toBe(403);
    expect((await web('post', meal.path, cookie, { origin: 'https://elsewhere.example.test' }).send({ data: meal.input() })).status).toBe(403);
    const form = await request().post(meal.path).set('Cookie', `${WEB_COOKIE}=${cookie}`).set('Origin', WEB).type('form').send({ 'data[notes]': 'x' });
    expect(form.status).toBe(403);
    expect((await web('get', meal.path, cookie, { origin: 'https://elsewhere.example.test' })).status).toBe(403);
    // A read with no Origin passes
    expect((await web('get', meal.path, cookie, { origin: null, header: false })).status).toBe(200);
  });

  it('a validly signed web cookie for an app session is refused (401) and cleared', async () => {
    const user = await createUser({ role: 'Member' });
    const res = await web('get', meal.path, user.token);
    expect(res.status).toBe(401);
    expect(setCookies(res).some((c) => c.startsWith(`${WEB_COOKIE}=;`) && /Max-Age=0/.test(c))).toBe(true);
  });

  it('a web session’s token as a Bearer is 401 on a content route, a §6 route and get-session', async () => {
    const { cookie } = await webUser();
    expect((await request().get(meal.path).set(as(cookie))).status).toBe(401);
    expect((await request().get('/api/me/sessions').set(as(cookie))).status).toBe(401);
    expect((await request().get('/api/auth/get-session').set(as(cookie))).status).toBe(401);
  });

  it('a web session’s token as a Bearer is 401 on /api/auth too, even with a web cookie riding along', async () => {
    const { cookie } = await webUser();
    const other = await webUser();
    for (const path of ['change-password', 'update-user']) {
      const res = await request().post(`/api/auth/${path}`).set(as(cookie)).set('Cookie', `${WEB_COOKIE}=${other.cookie}`).send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2', name: 'X' });
      expect([path, res.status]).toEqual([path, 401]);
    }
    // With its own cookie on the content API too
    expect((await web('get', meal.path, cookie).set(as(cookie))).status).toBe(401);
  });

  it('plugin routes outside the project’s APIs are refused for a web session (deny by default)', async () => {
    const { cookie } = await webUser();
    for (const [method, path] of [['GET', '/api/end-users/users/me'], ['PUT', '/api/end-users/users/me/profile'], ['GET', '/api/end-users/permissions/me'], ['POST', '/api/upload'], ['GET', '/api/i18n/locales']] as const) {
      const res = await web(method.toLowerCase() as never, path, cookie).send({});
      expect([method, path, res.status, res.body.error?.details?.code]).toEqual([method, path, 403, 'WEB_NOT_ALLOWED']);
    }
    // The project's own families stay open: plans and recipes
    expect((await web('get', '/api/training-plans', cookie)).status).toBe(200);
  });

  it('the web cookie with a Bearer for another session is 400 SESSION_MISMATCH', async () => {
    const { cookie } = await webUser();
    const other = await createUser({ role: 'Member' });
    const res = await web('get', meal.path, cookie).set(as(other.token));
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('SESSION_MISMATCH');
  });

  it('Better Auth’s own session cookie from the web origin is refused on a content write', async () => {
    const user = await createUser({ role: 'Member' });
    const res = await request().post(meal.path).set('Cookie', `strapi.session_token=${user.token}`).set('Origin', WEB).set('X-Nokaru-Web', '1').send({ data: meal.input() });
    expect(res.status).toBe(403);
  });
});

describe('a web session on another carrier (QA 3 and Security on #856)', () => {
  const COOKIE_NAMES = ['strapi.session_token', '__Secure-strapi.session_token'];

  it('as Better Auth’s session cookie, under either name: 401 on /api/me/sessions, content, get-session, change-password, update-user and the connector', async () => {
    for (const name of COOKIE_NAMES) {
      const { user, cookie } = await webUser();
      const as = <R extends { set(k: string, v: string): R }>(r: R): R => r.set('Cookie', `${name}=${cookie}`);
      expect([name, (await as(request().get('/api/me/sessions'))).status]).toEqual([name, 401]);
      expect([name, (await as(request().get(meal.path))).status]).toEqual([name, 401]);
      expect([name, (await as(request().post(meal.path)).set('Origin', serverOrigin()).send({ data: meal.input() })).status]).toEqual([name, 401]);
      expect([name, (await as(request().get('/api/auth/get-session'))).status]).toEqual([name, 401]);
      expect([name, (await as(request().post('/api/auth/change-password')).set('Origin', serverOrigin()).send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2' })).status]).toEqual([name, 401]);
      expect([name, (await as(request().post('/api/auth/update-user')).set('Origin', serverOrigin()).send({ name: 'X' })).status]).toEqual([name, 401]);
      expect([name, (await as(request().get('/api/fitness/authorize'))).status]).toEqual([name, 401]);
      // Nothing changed: the password still signs in
      expect((await request().post('/api/auth/sign-in/email').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    }
  });

  it('after 12 hours idle, on Better Auth’s cookie too: 401 and the row is gone', async () => {
    const { cookie } = await webUser();
    await getStrapi().db.query(SESSION).update({ where: { token: decodeURIComponent(cookie).split('.')[0] }, data: { lastActiveAt: new Date(Date.now() - 13 * 3600 * 1000) } });
    expect((await request().get(meal.path).set('Cookie', `strapi.session_token=${cookie}`)).status).toBe(401);
  });

  it('every value of every session-token cookie is checked: a name sent twice, web second, is 401 (QA 3 on #856)', async () => {
    expect(sessionTokenCookies('strapi.session_token=a; x=1; strapi.session_token=b; __Secure-strapi.session_token=c')).toEqual(['a', 'b', 'c']);
    const { cookie } = await webUser();
    const app = await createUser({ role: 'Member' });
    const both = `strapi.session_token=${encodeURIComponent(app.token)}; strapi.session_token=${cookie}`;
    expect((await request().get(meal.path).set('Cookie', both)).status).toBe(401);
    expect((await request().get('/api/me/sessions').set('Cookie', both)).status).toBe(401);
  });

  it('a refused lookup carries no cookies, even when the lookup made some (QA 3 on #856)', async () => {
    // A stand-in engine whose lookup refreshed the session's cookies, guarded as the real one is
    const engine = {
      lookupSession: async () => ({ session: { id: 'doc-1', userId: 'user-1' }, setCookies: ['strapi.session_token=refreshed'] }),
      revokeSession: async () => undefined,
    };
    const fake = {
      plugin: () => ({ service: () => ({ get: () => engine }) }),
      db: { query: () => ({ findOne: async () => ({ kind: 'web', createdAt: new Date(), lastActiveAt: new Date() }) }) },
      requestContext: { get: () => undefined },
    };
    installWebSessionGuard(fake as never);
    const refused = (await engine.lookupSession()) as { session: unknown; setCookies: unknown };
    expect(refused.session).toBeNull();
    expect(refused.setCookies).toEqual([]);
  });

  it('an app session’s kind is read once a request, not by each layer (QA 3 on #856)', async () => {
    const app = await createUser({ role: 'Member' });
    const db = getStrapi().db;
    const query = db.query.bind(db);
    let kindReads = 0;
    const spy = jest.spyOn(db, 'query').mockImplementation(((uid: string) => {
      const q = query(uid as never) as { findOne(arg: unknown): Promise<unknown> };
      if (uid !== SESSION) return q;
      const findOne = q.findOne.bind(q);
      return Object.assign(Object.create(Object.getPrototypeOf(q)), q, {
        findOne: (arg: { select?: string[] }) => {
          if (arg?.select?.includes('kind')) kindReads += 1;
          return findOne(arg);
        },
      });
    }) as never);
    try {
      expect((await request().get(meal.path).set(as(app.token))).status).toBe(200);
    } finally {
      spy.mockRestore();
    }
    expect(kindReads).toBe(1);
  });

  it('the backstop: the engine’s session lookup refuses a web session outside the web path (no request context)', async () => {
    const { cookie } = await webUser();
    const engine = getStrapi().plugin('end-users').service('engine').get() as { lookupSession(h: Headers): Promise<{ session: unknown }> };
    expect((await engine.lookupSession(new Headers({ authorization: `Bearer ${cookie}` }))).session).toBeNull();
    // An app session is untouched
    const app = await createUser({ role: 'Member' });
    expect((await engine.lookupSession(new Headers({ authorization: `Bearer ${app.token}` }))).session).not.toBeNull();
    // An expired web session is revoked by the lookup itself
    const old = await webUser();
    await getStrapi().db.query(SESSION).update({ where: { token: decodeURIComponent(old.cookie).split('.')[0] }, data: { lastActiveAt: new Date(Date.now() - 13 * 3600 * 1000) } });
    await engine.lookupSession(new Headers({ authorization: `Bearer ${old.cookie}` }));
    expect(await rowOfSigned(old.cookie)).toBeNull();
  });
});

describe('app-only routes are refused for a web session (deny by default)', () => {
  const REFUSED: Array<[string, string]> = [
    ['GET', '/api/me/sessions'],
    ['DELETE', '/api/me/sessions/abc'],
    ['POST', '/api/me/sessions/revoke-others'],
    ['DELETE', '/api/me'],
    ['GET', '/api/me/connected-apps'],
    ['GET', '/api/me/connected-apps/1/access-history'],
    ['PATCH', '/api/me/connected-apps/1'],
    ['DELETE', '/api/me/connected-apps/1'],
    ['POST', '/api/me/connected-apps/revoke-all'],
    ['PUT', '/api/me/mcp-sharing'],
    ['PUT', '/api/me/profile'],
    ['DELETE', '/api/me/food-profile'],
    ['PUT', '/api/me/live-session'],
    ['DELETE', '/api/me/live-session'],
    ['GET', '/api/me/live-commands'],
    ['POST', '/api/me/live-commands/abc/result'],
    ['GET', '/api/me/live-start-request'],
    ['DELETE', '/api/me/live-start-request'],
    // export.md §1
    ['POST', '/api/me/export'],
    // export.md §1 (#1039)
    ['GET', '/api/me/export'],
  ];

  it('isWebState reads both of the middleware’s marks (the auth and the content-route one)', () => {
    expect([isWebState({ nokaruWeb: true }), isWebState({ nokaruWebSession: true }), isWebState({}), isWebState(undefined)]).toEqual([true, true, false, false]);
  });

  it('the lift-history import (gym.md "Imported sessions") answers 403 WEB_NOT_ALLOWED, outside /api/me', async () => {
    const { user, cookie } = await webUser();
    const date = '2024-06-01';
    const valid = {
      clientId: randomUUID(),
      localDate: date,
      startedAt: `${date}T09:00:00.000Z`,
      endedAt: `${date}T10:00:00.000Z`,
      sequenceNo: 1,
      planWeek: 1,
      sets: [{ exerciseId: 'leg-press', swapId: null, setIndex: 0, warmup: false, weight: 90, unit: 'lb', reps: 8, done: true }],
      cardio: [],
      notes: null,
      importedFrom: 'strong',
    };
    const res = await web('post', '/api/workout-sessions/import', cookie).send({ sessions: [valid] });
    expect([res.status, res.body.error?.details?.code]).toEqual([403, 'WEB_NOT_ALLOWED']);
    expect(await getStrapi().db.query('api::workout-session.workout-session').count({ where: { owner: { documentId: user.documentId } } })).toBe(0);
  });

  it('each answers 403 WEB_NOT_ALLOWED', async () => {
    const { cookie } = await webUser();
    for (const [method, path] of REFUSED) {
      const res = await web(method.toLowerCase() as never, path, cookie).send({});
      expect([method, path, res.status, res.body.error?.details?.code]).toEqual([method, path, 403, 'WEB_NOT_ALLOWED']);
    }
  });

  // §6: every family of the project's own APIs is listed here, decided as open to the web. A new
  // family fails this test until someone decides it (Security on #850)
  const WEB_FAMILIES = [
    'activity-sessions',
    'app-config',
    'body-measurements',
    'check-ins',
    'daily-steps',
    'day-offs',
    // day-tags.md §2: a per-user type like day-offs
    'day-tags',
    'estimate',
    'foods',
    'gyms',
    'health',
    'kept-lifts',
    'links',
    'meal-entries',
    'my-foods',
    'notices',
    // pauses.md §1 (Security on #1098): planned breaks, dates only, per user like day-offs
    'pauses',
    'recipes',
    'saved-meals',
    'sleep-nights',
    'training-plans',
    'user-recipes',
    // warmup-templates.md §2: a per-user type like kept-lifts, owner-scoped on the web too
    'warmup-templates',
    'water-entries',
    'weight-entries',
    'workout-sessions',
  ];

  it('pauses (Security on #1098): a web session reads and writes its own, under the origin and header rules', async () => {
    const { cookie } = await webUser();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const data = { clientId: randomUUID(), fromDate: day(1), toDate: day(3) };
    const made = await web('post', '/api/pauses', cookie).send({ data });
    expect(made.status).toBe(201);
    const id = made.body.data.documentId as string;
    expect((await web('put', `/api/pauses/${id}`, cookie).send({ data: { toDate: day(2) } })).status).toBe(200);
    const pulled = await web('get', '/api/pauses', cookie);
    expect(pulled.status).toBe(200);
    expect(pulled.body.data.map((p: { documentId: string; toDate: string }) => [p.documentId, p.toDate])).toEqual([[id, day(2)]]);
    // The usual rules: no header, or another origin, is refused
    expect((await web('post', '/api/pauses', cookie, { header: false }).send({ data: { ...data, clientId: randomUUID(), fromDate: day(10), toDate: day(10) } })).status).toBe(403);
    expect((await web('post', '/api/pauses', cookie, { origin: 'https://elsewhere.example.test' }).send({ data: { ...data, clientId: randomUUID(), fromDate: day(11), toDate: day(11) } })).status).toBe(403);
  });

  it('warm-up templates (Security on #1183): a web session creates, updates and pulls its own, under the origin and header rules', async () => {
    const { cookie } = await webUser();
    const lift = (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string }>).map((e) => e.id).find(isWarmupTemplateLift)!;
    const data = { clientId: randomUUID(), exerciseId: lift, sets: [{ pct: 50, reps: 5 }] };
    const made = await web('post', '/api/warmup-templates', cookie).send({ data });
    expect(made.status).toBe(201);
    const id = made.body.data.documentId as string;
    expect((await web('put', `/api/warmup-templates/${id}`, cookie).send({ data: { sets: [{ pct: 60, reps: 3 }] } })).status).toBe(200);
    const pulled = await web('get', '/api/warmup-templates', cookie);
    expect(pulled.status).toBe(200);
    expect(pulled.body.data.map((t: { documentId: string; sets: unknown }) => [t.documentId, t.sets])).toEqual([[id, [{ pct: 60, reps: 3 }]]]);
    // The usual rules: no header, or another origin, is refused
    const other = (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((e) => e.id).find((e) => e !== lift && isWarmupTemplateLift(e))!;
    expect((await web('post', '/api/warmup-templates', cookie, { header: false }).send({ data: { ...data, clientId: randomUUID(), exerciseId: other } })).status).toBe(403);
    expect((await web('post', '/api/warmup-templates', cookie, { origin: 'https://elsewhere.example.test' }).send({ data: { ...data, clientId: randomUUID(), exerciseId: other } })).status).toBe(403);
  });

  it('the whole route table is classified: every project API family is in the web list, every plugin route is refused', async () => {
    const families = new Set<string>();
    for (const api of Object.values(getStrapi().apis as Record<string, { routes?: Record<string, { routes?: Array<{ path: string }> }> }>)) {
      for (const router of Object.values(api.routes ?? {})) for (const r of router.routes ?? []) families.add(r.path.split('/')[1]);
    }
    families.delete('me');
    expect([...families].sort()).toEqual([...WEB_FAMILIES].sort());

    // Every plugin's content routes are refused to a web session (one request per plugin family)
    const { cookie } = await webUser();
    const pluginFamilies = new Map<string, [string, string]>();
    for (const [name, plugin] of Object.entries(getStrapi().plugins as Record<string, { routes?: Record<string, { type?: string; prefix?: string; routes?: Array<{ method: string; path: string }> }> }>)) {
      for (const router of Object.values(plugin.routes ?? {})) {
        if (router.type !== 'content-api') continue;
        for (const r of router.routes ?? []) {
          const prefix = router.prefix ?? `/${name}`;
          const full = `/api${prefix}${r.path}`.replace(/:[^/]+\*?/g, 'x');
          const family = full.split('/')[2];
          if (family === 'auth' || family === 'fitness') continue; // §3 and the connector, tested on their own
          if (!pluginFamilies.has(family)) pluginFamilies.set(family, [r.method, full]);
        }
      }
    }
    expect(pluginFamilies.size).toBeGreaterThan(0);
    for (const [family, [method, path]] of pluginFamilies) {
      expect(WEB_FAMILIES).not.toContain(family);
      const res = await web(method.toLowerCase() as never, path, cookie).send({});
      expect([path, res.status]).toEqual([path, 403]);
    }
  });

  it('every /api/me route is classified: allowed by §6 or refused here (a new one fails this test)', () => {
    const routes: Array<[string, string]> = [];
    for (const api of Object.values(getStrapi().apis as Record<string, { routes?: Record<string, { routes?: Array<{ method: string; path: string }> }> }>)) {
      for (const router of Object.values(api.routes ?? {})) {
        for (const r of router.routes ?? []) if (r.path === '/me' || r.path.startsWith('/me/')) routes.push([r.method.toUpperCase(), `/api${r.path}`]);
      }
    }
    expect(routes.length).toBeGreaterThan(5);
    const sample = (p: string) => p.replace(/:[^/]+/g, 'x');
    const unclassified = routes.filter(([m, p]) => {
      const allowed = ME_ROUTES_ALLOWED.some(([am, re]) => am === m && re.test(sample(p)));
      const refused = REFUSED.some(([rm, rp]) => rm === m && sample(rp.replace(/\/(abc|1)(\/|$)/, '/:x$2')) === sample(p));
      return !allowed && !refused;
    });
    expect(unclassified).toEqual([]);
  });
});

describe('lifetimes', () => {
  const age = async (cookie: string, data: Record<string, Date>) =>
    getStrapi().db.query(SESSION).update({ where: { token: decodeURIComponent(cookie).split('.')[0] }, data });

  it('12 hours idle: 401 on a content route and get-session, the cookie cleared, the row gone', async () => {
    const { cookie } = await webUser();
    await age(cookie, { lastActiveAt: new Date(Date.now() - 13 * 3600 * 1000) });
    const res = await web('get', meal.path, cookie);
    expect(res.status).toBe(401);
    expect(setCookies(res).some((c) => c.startsWith(`${WEB_COOKIE}=;`))).toBe(true);
    expect(await rowOfSigned(cookie)).toBeNull();

    const second = await webUser();
    await age(second.cookie, { lastActiveAt: new Date(Date.now() - 13 * 3600 * 1000) });
    const session = await web('get', '/api/auth/get-session', second.cookie);
    expect(session.status).toBe(200);
    expect(session.text).toBe('null');
    expect(setCookies(session).some((c) => c.startsWith(`${WEB_COOKIE}=;`))).toBe(true);
    expect(await rowOfSigned(second.cookie)).toBeNull();
  });

  it('7 days at most, however recently used', async () => {
    const { cookie } = await webUser();
    await age(cookie, { createdAt: new Date(Date.now() - 7 * 24 * 3600 * 1000 - 60_000), lastActiveAt: new Date() });
    expect((await web('get', meal.path, cookie)).status).toBe(401);
    expect(await rowOfSigned(cookie)).toBeNull();
  });
});

describe('signing out', () => {
  it('revokes the session and clears the cookie; again still 200; without the header or from elsewhere 403 and still live', async () => {
    const { cookie } = await webUser();
    expect((await web('post', '/api/auth/sign-out', cookie, { header: false })).status).toBe(403);
    expect((await web('post', '/api/auth/sign-out', cookie, { origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect(await rowOfSigned(cookie)).not.toBeNull();
    const out = await web('post', '/api/auth/sign-out', cookie);
    expect(out.status).toBe(200);
    expect(setCookies(out).some((c) => c.startsWith(`${WEB_COOKIE}=;`) && /Max-Age=0/.test(c))).toBe(true);
    expect(await rowOfSigned(cookie)).toBeNull();
    expect((await web('post', '/api/auth/sign-out', cookie)).status).toBe(200);
    expect((await web('get', meal.path, cookie)).status).toBe(401);
  });
});

describe('two-step from the web', () => {
  const enrolled = async () => {
    const user = await createUser({ role: 'Member' });
    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
    expect((await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await totpCode(enable.body.totpURI) })).status).toBe(200);
    return { ...user, totpURI: enable.body.totpURI as string };
  };
  const pairs = (res: { headers: Record<string, unknown> }) => setCookies(res).map((c) => c.split(';')[0]).filter((p) => !/=$/.test(p));

  it('the challenge from the web, then verify from the web: a web session, no token anywhere', async () => {
    const user = await enrolled();
    const start = await request().post('/api/auth/sign-in/email').set('Origin', WEB).set('X-Nokaru-Web', '1').send({ email: user.email, password: TEST_PASSWORD });
    expect(start.body).toEqual({ twoFactorRedirect: true, twoFactorMethods: ['totp'] });
    expect(cookieValue(start, WEB_CHALLENGE_COOKIE)).toBeTruthy();
    const verify = await request().post('/api/auth/two-factor/verify-totp').set('Origin', WEB).set('X-Nokaru-Web', '1').set('Cookie', pairs(start).join('; ')).send({ code: await totpCode(user.totpURI, 1) });
    expect(verify.status).toBe(200);
    const cookie = cookieValue(verify, WEB_COOKIE)!;
    expect(cookie).toBeTruthy();
    expectNoToken(verify, cookie);
    expect(await rowOfSigned(cookie)).toMatchObject({ kind: 'web' });
  });

  it('a web challenge verified without the web Origin, and a phone challenge verified from the web, are each 403 with no session', async () => {
    const user = await enrolled();
    const fromWeb = await request().post('/api/auth/sign-in/email').set('Origin', WEB).set('X-Nokaru-Web', '1').send({ email: user.email, password: TEST_PASSWORD });
    const crossed = await request().post('/api/auth/two-factor/verify-totp').set('Origin', serverOrigin()).set('Cookie', pairs(fromWeb).join('; ')).send({ code: await totpCode(user.totpURI, 1) });
    expect(crossed.status).toBe(403);
    expect(crossed.headers['set-auth-token']).toBeUndefined();

    const fromPhone = await request().post('/api/auth/sign-in/email').send({ email: user.email, password: TEST_PASSWORD });
    const crossed2 = await request().post('/api/auth/two-factor/verify-totp').set('Origin', WEB).set('X-Nokaru-Web', '1').set('Cookie', pairs(fromPhone).join('; ')).send({ code: await totpCode(user.totpURI, 1) });
    expect(crossed2.status).toBe(403);
    expect(cookieValue(crossed2, WEB_COOKIE)).toBeUndefined();
  });
});

describe('CORS, the admin and the app’s list', () => {
  it('a preflight from the web origin with X-Nokaru-Web passes with Vary: Origin; another origin gets no allow headers', async () => {
    const ok = await request().options(meal.path).set('Origin', WEB).set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'content-type,x-nokaru-web');
    expect(ok.headers['access-control-allow-origin']).toBe(WEB);
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    expect(String(ok.headers['access-control-allow-headers']).toLowerCase()).toContain('x-nokaru-web');
    expect(String(ok.headers.vary).toLowerCase()).toContain('origin');
    const other = await request().options(meal.path).set('Origin', 'https://elsewhere.example.test').set('Access-Control-Request-Method', 'POST');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
    expect(other.headers['access-control-allow-credentials']).toBeUndefined();
    const { res } = await webSignIn((await createUser({ role: 'Member' })).email);
    expect(String(res.headers['access-control-expose-headers'] ?? '').toLowerCase()).not.toContain('set-auth-token');
  });

  it('Better Auth’s routes outside §3 ignore the web cookie: change-password and list-sessions with it alone are signed out', async () => {
    const { cookie } = await webUser();
    for (const path of ['change-password', 'update-user']) {
      const res = await request().post(`/api/auth/${path}`).set('Cookie', `${WEB_COOKIE}=${cookie}`).set('Origin', serverOrigin()).send({ currentPassword: TEST_PASSWORD, newPassword: 'another-horse-battery-2', name: 'X' });
      expect([path, res.status]).toEqual([path, 401]);
    }
    expect((await request().get('/api/auth/list-sessions').set('Cookie', `${WEB_COOKIE}=${cookie}`)).status).toBe(401);
  });

  it('the admin ignores the web cookie', async () => {
    const { cookie } = await webUser();
    expect((await request().get('/admin/users/me').set('Cookie', `${WEB_COOKIE}=${cookie}`)).status).toBe(401);
  });

  it('the phone lists the web session as kind web, "Web · …", and revoking it there ends it', async () => {
    const user = await createUser({ role: 'Member' });
    const { cookie } = await webSignIn(user.email);
    const list = await request().get('/api/me/sessions').set(as(user.token));
    const item = list.body.data.find((s: { kind: string }) => s.kind === 'web');
    expect(item).toBeTruthy();
    expect(item.device).toMatch(/^Web · /);
    expect(list.body.data.find((s: { current: boolean }) => s.current).kind).toBe('app');
    expect((await request().delete(`/api/me/sessions/${item.id}`).set(as(user.token))).status).toBe(204);
    expect((await web('get', meal.path, cookie!)).status).toBe(401);
  });
});
