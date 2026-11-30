/**
 * A fetch-level fake of the server's account-security routes, shaped by
 * docs/contracts/auth-endpoints.md (Phase 4) and the server code they describe:
 *
 *  - GET    /api/me                         { user, role, profile }
 *  - GET    /api/me/sessions                200 { data: [{ id, current, device, createdAt, lastActiveAt, expiresAt }] }
 *  - DELETE /api/me/sessions/:id            204; unknown / another user's / junk → 404 alike
 *  - POST   /api/me/sessions/revoke-others  200 { revoked: n }
 *      the three: more than `sessionLimit` calls → 429 `too_many_requests` (error.details.code)
 *  - POST   /api/auth/change-email          200 { status: true } whether or not the address is free;
 *                                           mails the current address a `change-email-confirmation` link;
 *                                           over 5 → 429 TOO_MANY_ATTEMPTS ({ code })
 *  - GET    /api/auth/verify-email?token=   confirmation → 200 { status: true } (mails the new address);
 *                                           verification → 200 { status: true, user } (email changed, every
 *                                           other session ends); junk → 401 INVALID_TOKEN; expired → 401
 *                                           TOKEN_EXPIRED; another account's session → 401 INVALID_USER
 *  - POST   /api/auth/sign-out              ends this session
 *  - POST   /api/auth/sign-in/email-otp     two-step user → 403 PASSWORD_SIGN_IN_REQUIRED
 *  - GET    /api/health
 *
 * `twoStepPending` marks a token whose session skipped the second step: every /api call answers
 * 403 TWO_FACTOR_REQUIRED (`{ code }` under /api/auth, `error.details.code` elsewhere), except
 * sign-out. No token → 403, an unknown token → 401, as for /api/me.
 *
 * Every request is recorded with its headers (User-Agent and Authorization included). Tokens are
 * fake JWTs (unsigned): the app only decodes them for display.
 */

export interface FakeSession {
  id: string;
  userId: string;
  token: string;
  device: string;
  lastActiveAt: string;
}

export interface FakeUser {
  documentId: string;
  name: string;
  email: string;
  twoFactorEnabled?: boolean;
}

export interface Recorded {
  method: string;
  path: string;
  search: string;
  body: unknown;
  userAgent: string | null;
  auth: string | null;
}

const b64url = (s: string) =>
  Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A JWT-shaped token with this payload (the signature is fake: the app never checks it). */
export function fakeJwt(payload: Record<string, unknown>): string {
  return `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}.c2lnbmF0dXJl`;
}

function decode(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part || !token.endsWith('.c2lnbmF0dXJl')) return null;
  try {
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const strapiError = (status: number, name: string, code?: string, headers: Record<string, string> = {}) =>
  json(status, { data: null, error: { status, name, message: name, ...(code ? { details: { code } } : {}) } }, headers);

export class FakeAuthServer {
  users: FakeUser[] = [];
  sessions: FakeSession[] = [];
  role: 'Pending' | 'Member' = 'Member';
  profile: Record<string, unknown> | null = { timezone: 'UTC' };
  /** Tokens whose session never passed the second step. */
  twoStepPending = new Set<string>();
  /** Links "mailed" (to, token), newest last. */
  mail: { to: string; token: string }[] = [];
  requests: Recorded[] = [];
  /** Session-route calls allowed before 429 (the server's 30 a minute). */
  sessionLimit = 30;
  sessionCalls = 0;
  changeEmailCalls = 0;
  /** A wait the next 429 sends as Retry-After (seconds). */
  retryAfterS: number | null = null;
  offline = false;
  /** Tokens marked expired (verify-email answers TOKEN_EXPIRED). */
  expiredLinks = new Set<string>();

  user(id: string): FakeUser | undefined {
    return this.users.find((u) => u.documentId === id);
  }

  addSession(userId: string, token: string, device: string, lastActiveAt: string): FakeSession {
    const s = { id: `s-${this.sessions.length + 1}-${token.slice(0, 4)}`, userId, token, device, lastActiveAt };
    this.sessions.push(s);
    return s;
  }

  sessionsOf(userId: string): FakeSession[] {
    return this.sessions.filter((s) => s.userId === userId);
  }

  private bySessionToken(auth: string | null): FakeSession | null {
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    return token ? (this.sessions.find((s) => s.token === token) ?? null) : null;
  }

  readonly fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
    this.requests.push({
      method,
      path: url.pathname,
      search: url.search,
      body,
      userAgent: headers.get('user-agent'),
      auth: headers.get('authorization'),
    });
    if (this.offline) throw new TypeError('Network request failed');
    return this.handle(method, url, body, headers.get('authorization'));
  };

  private handle(method: string, url: URL, body: Record<string, unknown> | undefined, auth: string | null): Response {
    const path = url.pathname;
    const route = `${method} ${path}`;
    const underAuth = path.startsWith('/api/auth/');

    if (route === 'GET /api/health') return json(200, { ok: true, strapiVersion: '5.9.0' });
    if (route === 'POST /api/auth/sign-in/email-otp') {
      const user = this.users.find((u) => u.email === body?.email);
      if (user?.twoFactorEnabled) return json(403, { code: 'PASSWORD_SIGN_IN_REQUIRED', message: 'Sign in with your password.' });
      return json(401, { code: 'INVALID_OTP', message: 'Invalid code' });
    }

    const session = this.bySessionToken(auth);
    if (route === 'POST /api/auth/sign-out') {
      if (session) this.sessions = this.sessions.filter((s) => s !== session);
      return json(200, { success: true });
    }
    if (session && this.twoStepPending.has(session.token)) {
      return underAuth
        ? json(403, { code: 'TWO_FACTOR_REQUIRED', message: 'Two-factor verification required' })
        : strapiError(403, 'ForbiddenError', 'TWO_FACTOR_REQUIRED');
    }

    if (route === 'GET /api/auth/verify-email') return this.verifyEmail(url.searchParams.get('token') ?? '', session);

    if (!session) {
      if (underAuth) return json(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
      return auth ? strapiError(401, 'UnauthorizedError') : strapiError(403, 'ForbiddenError');
    }
    const user = this.user(session.userId)!;

    if (route === 'GET /api/me') return json(200, { user, role: this.role, profile: this.profile });

    if (route === 'POST /api/auth/change-email') {
      this.changeEmailCalls += 1;
      if (this.changeEmailCalls > 5) {
        return json(429, { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts: try again in an hour.' });
      }
      const newEmail = typeof body?.newEmail === 'string' ? body.newEmail.trim().toLowerCase() : '';
      if (!/^[^@\s]+@[^@\s]+$/.test(newEmail)) return json(400, { code: 'VALIDATION_ERROR', message: 'Invalid email' });
      // The same answer whether or not the address is free (no enumeration); a taken one mails nothing
      if (!this.users.some((u) => u.email === newEmail)) {
        this.mail.push({
          to: user.email,
          token: fakeJwt({ email: user.email, updateTo: newEmail, requestType: 'change-email-confirmation' }),
        });
      }
      return json(200, { status: true });
    }

    const sessionRoute =
      route === 'GET /api/me/sessions' ||
      route === 'POST /api/me/sessions/revoke-others' ||
      (method === 'DELETE' && path.startsWith('/api/me/sessions/'));
    if (sessionRoute) {
      this.sessionCalls += 1;
      if (this.sessionCalls > this.sessionLimit) {
        return strapiError(429, 'TooManyRequestsError', 'too_many_requests', this.retryAfterS ? { 'Retry-After': String(this.retryAfterS) } : {});
      }
    }
    if (route === 'GET /api/me/sessions') {
      return json(200, {
        data: this.sessionsOf(user.documentId)
          .map((s) => ({
            id: s.id,
            current: s === session,
            device: s.device,
            createdAt: s.lastActiveAt,
            lastActiveAt: s.lastActiveAt,
            expiresAt: '2099-01-01T00:00:00.000Z',
          }))
          .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
      });
    }
    if (route === 'POST /api/me/sessions/revoke-others') {
      const others = this.sessionsOf(user.documentId).filter((s) => s !== session);
      this.sessions = this.sessions.filter((s) => !others.includes(s));
      return json(200, { revoked: others.length });
    }
    if (method === 'DELETE' && path.startsWith('/api/me/sessions/')) {
      const id = decodeURIComponent(path.slice('/api/me/sessions/'.length));
      const target = this.sessionsOf(user.documentId).find((s) => s.id === id);
      if (!target) return strapiError(404, 'NotFoundError');
      this.sessions = this.sessions.filter((s) => s !== target);
      return new Response(null, { status: 204 });
    }
    return json(404, { code: 'NOT_FOUND' });
  }

  private verifyEmail(token: string, session: FakeSession | null): Response {
    const payload = decode(token);
    if (!payload || typeof payload.email !== 'string') return json(401, { code: 'INVALID_TOKEN', message: 'Invalid token' });
    if (this.expiredLinks.has(token)) return json(401, { code: 'TOKEN_EXPIRED', message: 'Token expired' });
    const user = this.users.find((u) => u.email === payload.email);
    if (!user) return json(401, { code: 'USER_NOT_FOUND', message: 'User not found' });
    if (typeof payload.updateTo !== 'string') return json(200, { status: true, user: null });
    const sessionUser = session ? this.user(session.userId) : undefined;
    if (sessionUser && sessionUser.email !== payload.email) return json(401, { code: 'INVALID_USER', message: 'Invalid user' });
    if (payload.requestType === 'change-email-confirmation') {
      this.mail.push({
        to: payload.updateTo,
        token: fakeJwt({ email: user.email, updateTo: payload.updateTo, requestType: 'change-email-verification' }),
      });
      return json(200, { status: true });
    }
    if (payload.requestType === 'change-email-verification') {
      user.email = payload.updateTo;
      // Every other session ends; this one stays
      this.sessions = this.sessions.filter((s) => s.userId !== user.documentId || s === session);
      return json(200, { status: true, user: { id: user.documentId, email: user.email, emailVerified: true } });
    }
    return json(400, { code: 'BAD_REQUEST' });
  }
}
