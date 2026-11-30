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
 * Two-step sign-in and change of password (PR-B, contract Phase 4 › Two-factor, Change password):
 *  - POST /api/auth/sign-in/email               a 2FA user → 200 { twoFactorRedirect, twoFactorMethods: ['totp'] },
 *                                               no token, Set-Cookie strapi.two_factor (10 min) + dont_remember;
 *                                               otherwise a new session in set-auth-token
 *  - POST /api/auth/two-factor/verify-totp      with Bearer: confirms set-up, rotates the token, ends every other
 *                                               session; with the challenge cookie (+ Origin, else 403
 *                                               MISSING_OR_NULL_ORIGIN): a new session in set-auth-token and a
 *                                               strapi.session_token cookie (to be ignored). Wrong → 401
 *                                               INVALID_CODE; gone/expired cookie → 401 INVALID_TWO_FACTOR_COOKIE;
 *                                               10 wrong → 429 ACCOUNT_TEMPORARILY_LOCKED (15 minutes)
 *  - POST /api/auth/two-factor/verify-backup-code  the same with a backup code (works once); wrong → 401 INVALID_BACKUP_CODE
 *  - POST /api/auth/two-factor/enable           { password } → { totpURI, backupCodes } (10); wrong → 400 INVALID_PASSWORD
 *  - POST /api/auth/two-factor/generate-backup-codes { password, code } → { backupCodes }; old ones stop working
 *  - POST /api/auth/two-factor/disable          { password, code } → 200 + rotated token; 400 CODE_REQUIRED,
 *                                               403 INVALID_CODE, 429 ACCOUNT_TEMPORARILY_LOCKED
 *      enable, generate-backup-codes, disable: 5 per hour per user each (separately) → 429 TOO_MANY_ATTEMPTS
 *  - POST /api/auth/change-password             { currentPassword, newPassword } → 200 { token, user } + rotated
 *                                               token, every other session ends; 400 INVALID_PASSWORD,
 *                                               PASSWORD_TOO_WEAK (< 8), VALIDATION_ERROR; 3 per 10 s → 429
 *                                               with X-Retry-After
 *  - GET  /api/auth/get-session                 { session, user: { twoFactorEnabled } } or null
 *  - POST /api/auth/email-otp/send-verification-otp  200, or 429 TOO_MANY_REQUESTS when `emailLimited`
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
  cookie: string | null;
  origin: string | null;
}

/** The fake's server origin (the app's server URL in these tests). */
export const FAKE_ORIGIN = 'http://localhost:1337';
/** The fake's one valid authenticator code, and a well-formed setup key. */
export const APP_CODE = '246810';
export const SETUP_KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
export const TEST_PASSWORD = 'correct horse battery';

interface TwoFactorRow {
  enabled: boolean;
  backupCodes: string[];
  failures: number;
  lockedUntil: number;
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
  /** Two-step rows by user id. */
  twoFactor = new Map<string, TwoFactorRow>();
  /** Sign-in challenges by cookie value. */
  challenges = new Map<string, { userId: string; expiresAt: number }>();
  /** Calls per endpoint and user (the 5-per-hour budget of each). */
  perUser = new Map<string, number>();
  changePasswordCalls = 0;
  /** The email-send limit (429 TOO_MANY_REQUESTS) for code sends. */
  emailLimited = false;
  /** A wait the lockout 429 sends as Retry-After (seconds), when set. */
  lockoutRetryAfterS: number | null = null;
  /** A wait the lockout 429 sends in its body as `retryAfter` (seconds), when set (the server follow-up). */
  lockoutBodyRetryAfterS: number | null = null;
  /** The fake's clock (tests move it). */
  clock: () => number = () => Date.now();
  private serial = 0;

  /** Turns two-step sign-in on for a user (as if set up earlier), with these backup codes. */
  enableTwoStep(userId: string, backupCodes = ['aaaaa-11111', 'bbbbb-22222', 'ccccc-33333']): void {
    this.twoFactor.set(userId, { enabled: true, backupCodes: [...backupCodes], failures: 0, lockedUntil: 0 });
    const u = this.user(userId);
    if (u) u.twoFactorEnabled = true;
  }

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
      cookie: headers.get('cookie'),
      origin: headers.get('origin'),
    });
    if (this.offline) throw new TypeError('Network request failed');
    const twoStep = this.handleTwoStep(method, url.pathname, body, headers);
    if (twoStep) return twoStep;
    return this.handle(method, url, body, headers.get('authorization'));
  };

  private newToken(): string {
    this.serial += 1;
    return `tok_new_${this.serial}_abcdefghijklmnop`;
  }

  /** The session gets a new token (the old one answers 401 from now on). */
  private rotate(session: FakeSession): string {
    session.token = this.newToken();
    return session.token;
  }

  private limited(path: string, userId: string): boolean {
    const key = `${path}:${userId}`;
    const n = (this.perUser.get(key) ?? 0) + 1;
    this.perUser.set(key, n);
    return n > 5;
  }

  /** Checks a code for a signed-in change (disable, new backup codes): the server's spendCode. */
  private spend(row: TwoFactorRow, code: unknown): Response | null {
    if (typeof code !== 'string' || code.trim() === '') return json(400, { code: 'CODE_REQUIRED', message: 'Enter a code.' });
    if (row.lockedUntil > this.clock()) {
      return json(429, {
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
        message: 'Locked',
        ...(this.lockoutBodyRetryAfterS !== null ? { retryAfter: this.lockoutBodyRetryAfterS } : {}),
      });
    }
    const c = code.trim();
    if (c === APP_CODE) {
      row.failures = 0;
      return null;
    }
    const i = row.backupCodes.indexOf(c);
    if (i !== -1) {
      row.backupCodes.splice(i, 1);
      row.failures = 0;
      return null;
    }
    this.fail(row);
    return json(403, { code: 'INVALID_CODE', message: 'That code is not valid.' });
  }

  private fail(row: TwoFactorRow): void {
    row.failures += 1;
    if (row.failures >= 10) row.lockedUntil = this.clock() + 15 * 60_000;
  }

  private challengeOf(cookie: string | null) {
    const m = /(?:^|;\s*)strapi\.two_factor=([^;]+)/.exec(cookie ?? '');
    const value = m?.[1];
    const ch = value ? this.challenges.get(value) : undefined;
    if (!value || !ch || ch.expiresAt <= this.clock()) return null;
    return { value, ...ch };
  }

  private handleTwoStep(method: string, path: string, body: Record<string, unknown> | undefined, headers: Headers): Response | null {
    const route = `${method} ${path}`;
    const session = this.bySessionToken(headers.get('authorization'));
    const user = session ? this.user(session.userId) : undefined;

    if (route === 'POST /api/auth/email-otp/send-verification-otp') {
      return this.emailLimited
        ? json(429, { code: 'TOO_MANY_REQUESTS', message: 'Too many requests for this address: try again later.' })
        : json(200, { success: true });
    }

    // A session that skipped the second step: the host handler answers 403 TWO_FACTOR_REQUIRED
    if (session && this.twoStepPending.has(session.token) && route !== 'GET /api/auth/get-session') return null;

    if (route === 'POST /api/auth/sign-in/email') {
      const u = this.users.find((x) => x.email === body?.email);
      if (!u || body?.password !== TEST_PASSWORD) return json(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid' });
      if (this.twoFactor.get(u.documentId)?.enabled) {
        this.serial += 1;
        const value = `chal${this.serial}.c2lnbmF0dXJl%3D`;
        this.challenges.set(value, { userId: u.documentId, expiresAt: this.clock() + 10 * 60_000 });
        return json(200, { twoFactorRedirect: true, twoFactorMethods: ['totp'] }, {
          'set-cookie': `strapi.two_factor=${value}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax, strapi.dont_remember=; Max-Age=0; Path=/`,
        });
      }
      const s = this.addSession(u.documentId, this.newToken(), 'Nokaru app', new Date(this.clock()).toISOString());
      return json(200, { redirect: false, token: 'stored-form', user: { id: u.documentId } }, { 'set-auth-token': s.token });
    }

    if (route === 'GET /api/auth/get-session') {
      if (!session || !user) return json(200, null);
      return json(200, { session: { id: session.id }, user: { id: user.documentId, email: user.email, twoFactorEnabled: !!user.twoFactorEnabled } });
    }

    const verifyApp = route === 'POST /api/auth/two-factor/verify-totp';
    const verifyBackup = route === 'POST /api/auth/two-factor/verify-backup-code';
    if (verifyApp || verifyBackup) {
      if ('trustDevice' in (body ?? {})) return json(400, { code: 'TRUST_DEVICE_NOT_SUPPORTED', message: 'No' });
      if (session && user && verifyApp) {
        // Confirming set-up (Bearer)
        const row = this.twoFactor.get(user.documentId);
        if (!row) return json(400, { code: 'TOTP_NOT_ENABLED', message: 'Not enabled' });
        if (body?.code !== APP_CODE) {
          this.fail(row);
          return json(401, { code: 'INVALID_CODE', message: 'Invalid code' });
        }
        row.enabled = true;
        user.twoFactorEnabled = true;
        const token = this.rotate(session);
        // Every other session ends (SEC-042)
        this.sessions = this.sessions.filter((x) => x.userId !== user.documentId || x === session);
        return json(200, { token: 'stored-form', user: { id: user.documentId } }, { 'set-auth-token': token });
      }
      // The sign-in challenge: its cookie and this server's own Origin
      if (headers.get('origin') !== FAKE_ORIGIN) return json(403, { code: 'MISSING_OR_NULL_ORIGIN', message: 'Missing or null Origin' });
      const ch = this.challengeOf(headers.get('cookie'));
      if (!ch) return json(401, { code: 'INVALID_TWO_FACTOR_COOKIE', message: 'Invalid two factor cookie' });
      const row = this.twoFactor.get(ch.userId)!;
      if (row.lockedUntil > this.clock()) {
        return json(
          429,
          {
            code: 'ACCOUNT_TEMPORARILY_LOCKED',
            message: 'Locked',
            ...(this.lockoutBodyRetryAfterS !== null ? { retryAfter: this.lockoutBodyRetryAfterS } : {}),
          },
          this.lockoutRetryAfterS ? { 'Retry-After': String(this.lockoutRetryAfterS) } : {},
        );
      }
      const code = typeof body?.code === 'string' ? body.code : '';
      const i = verifyBackup ? row.backupCodes.indexOf(code) : -1;
      const ok = verifyApp ? code === APP_CODE : i !== -1;
      if (!ok) {
        this.fail(row);
        return json(401, verifyApp ? { code: 'INVALID_CODE', message: 'Invalid code' } : { code: 'INVALID_BACKUP_CODE', message: 'Invalid backup code' });
      }
      if (verifyBackup) row.backupCodes.splice(i, 1);
      row.failures = 0;
      this.challenges.delete(ch.value);
      const s = this.addSession(ch.userId, this.newToken(), 'Nokaru app', new Date(this.clock()).toISOString());
      return json(200, { token: 'stored-form', user: { id: ch.userId } }, {
        'set-auth-token': s.token,
        'set-cookie': `strapi.session_token=${s.token}-cookie; Path=/; HttpOnly, strapi.two_factor=; Max-Age=0; Path=/`,
      });
    }

    const changes = ['/api/auth/two-factor/enable', '/api/auth/two-factor/generate-backup-codes', '/api/auth/two-factor/disable'];
    if (method === 'POST' && changes.includes(path)) {
      if (!session || !user) return json(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
      if (this.limited(path, user.documentId)) return json(429, { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts: try again in an hour.' });
      if (body?.password !== TEST_PASSWORD) return json(400, { code: 'INVALID_PASSWORD', message: 'Invalid password' });
      if (path.endsWith('/enable')) {
        if (this.twoFactor.get(user.documentId)?.enabled) return json(400, { code: 'TOTP_ALREADY_ENABLED', message: 'Already' });
        const backupCodes = Array.from({ length: 10 }, (_, k) => `code${k}-${String(k).repeat(5)}`);
        this.twoFactor.set(user.documentId, { enabled: false, backupCodes, failures: 0, lockedUntil: 0 });
        return json(200, {
          totpURI: `otpauth://totp/Nokaru:${encodeURIComponent(user.email)}?secret=${SETUP_KEY}&issuer=Nokaru&digits=6&period=30`,
          backupCodes,
        });
      }
      const row = this.twoFactor.get(user.documentId);
      if (!row?.enabled) return json(400, { code: 'TWO_FACTOR_NOT_ENABLED', message: 'Not enabled' });
      const refused = this.spend(row, body?.code);
      if (refused) return refused;
      if (path.endsWith('/generate-backup-codes')) {
        row.backupCodes = Array.from({ length: 10 }, (_, k) => `new${k}-${String(k).repeat(5)}`);
        return json(200, { status: true, backupCodes: row.backupCodes });
      }
      this.twoFactor.delete(user.documentId);
      user.twoFactorEnabled = false;
      return json(200, { status: true }, { 'set-auth-token': this.rotate(session) });
    }

    if (route === 'POST /api/auth/change-password') {
      this.changePasswordCalls += 1;
      if (this.changePasswordCalls > 3) {
        return json(429, { message: 'Too many requests. Please try again later.' }, { 'X-Retry-After': String(this.retryAfterS ?? 10) });
      }
      if (!session || !user) return json(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
      if (typeof body?.currentPassword !== 'string' || typeof body?.newPassword !== 'string') {
        return json(400, { code: 'VALIDATION_ERROR', message: 'Invalid body' });
      }
      if (body.currentPassword !== TEST_PASSWORD) return json(400, { code: 'INVALID_PASSWORD', message: 'Invalid password' });
      if (body.newPassword.length < 8) return json(400, { code: 'PASSWORD_TOO_WEAK', message: 'At least 8 characters' });
      const token = this.rotate(session);
      this.sessions = this.sessions.filter((x) => x.userId !== user.documentId || x === session);
      return json(200, { token: 'stored-form', user: { id: user.documentId } }, { 'set-auth-token': token });
    }
    return null;
  }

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
