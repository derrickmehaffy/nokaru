/**
 * Nokaru's account-security rules on top of the end-users plugin's Better Auth (phase 4, P4-1;
 * docs/contracts/auth-endpoints.md "Phase 4"). A project plugin, added through `defineAuth` in
 * config/plugins.ts: the vendored plugin stays unpatched (gaps: docs/end-users-feedback.md).
 *
 * - **TOTP only** (decision 4): `two-factor/enable` with `method: 'otp'` is refused (400).
 * - **No trusted devices** (SEC-045): `trustDevice` on any `two-factor/verify-*` is refused (400).
 * - **A code to turn 2FA off or to get new backup codes** (decision 5, SEC-044): `disable` and
 *   `generate-backup-codes` need `code`, a current authenticator code (its time step claimed once,
 *   as totp-replay does) or an unused backup code (spent by compare-and-swap). Wrong codes count
 *   towards the two-factor row's lockout (Better Auth's: 10, then 15 minutes).
 * - **Hourly limits per user** (SEC-043): change-email and the 2FA changes, 5 per hour per user id.
 * - **No email-code sign-in for a 2FA user** (SEC-041a): it would skip the second factor. After a
 *   valid code, the new session is deleted and the answer is 403 `PASSWORD_SIGN_IN_REQUIRED`.
 * - **Enrolment ends every other session** (SEC-042), as a password change does. Enrolment and a
 *   new password (changed or reset) also disconnect the user's connected apps: the MCP stack
 *   registers its revoker with `connectedAppsRevokers` (a no-op until it does).
 * (Sessions keeping no IP address, SEC-046, is src/auth/session-privacy.ts.)
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, createAuthMiddleware } from 'better-auth/api';
import { symmetricDecrypt, symmetricEncrypt, verifyJWT } from 'better-auth/crypto';
import type { Core } from '@strapi/strapi';

import { changedAtFor, deviceForEmail, recipientOf, sendAccountEmail, type AccountEmail } from '../emails/account-emails';
import { createAttemptLimiter } from '../lib/attempt-limiter';
import { withSharedLock } from '../lib/owner-lock';
import { createSharedLimiter, type SharedLimiter } from '../lib/shared-attempts';
import { INTERNAL_HEADER, clearStepUpsOf, isInternalStepUp, recordStepUp } from '../lib/step-up';
import { OPEN_IN_APP_PATH, OPEN_IN_APP_URL } from '../lib/site';

const TWO_FACTOR_UID = 'plugin::end-users.two-factor';
const BASE32_PREFIX = 'base32:';

export const PATHS = {
  enable: '/two-factor/enable',
  disable: '/two-factor/disable',
  backupCodes: '/two-factor/generate-backup-codes',
  verifyTotp: '/two-factor/verify-totp',
  changeEmail: '/change-email',
  emailOtpSignIn: '/sign-in/email-otp',
  changePassword: '/change-password',
  resetPassword: '/reset-password',
  sendOtp: '/two-factor/send-otp',
  verifyOtp: '/two-factor/verify-otp',
} as const;

/**
 * SEC-056: Nokaru's second factor is an authenticator app only, so the emailed-code endpoints are
 * refused. Otherwise any session, even one that skipped the second factor, could send code after
 * code to the account's own inbox (only Better Auth's per-IP limit applied).
 */
const EMAILED_CODE_PATHS = new Set<string>([PATHS.sendOtp, PATHS.verifyOtp]);

const VERIFY_PATHS = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code', '/two-factor/verify-otp']);
const CODE_PATHS = new Set<string>([PATHS.disable, PATHS.backupCodes]);
const PER_USER_LIMITED = new Set<string>([PATHS.changeEmail, PATHS.enable, PATHS.disable, PATHS.backupCodes]);

/** Better Auth's own lockout for the second factor (verify-two-factor.mjs defaults). */
export const LOCKOUT = { maxFailedAttempts: 10, durationMs: 15 * 60 * 1000 };

/** A limit every instance shares (SEC-064), with an in-memory fallback where no database runs. */
const shared = (scope: string, max: number, windowMs: number): SharedLimiter => createSharedLimiter({ scope, max, windowMs }, createAttemptLimiter({ max, windowMs }));

/** Change-email and the 2FA changes: 5 per hour per user (SEC-043). */
export const accountChangeAttempts = shared('account-change', 5, 60 * 60 * 1000);

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];
type Plain = Record<string, unknown>;
type SessionRef = { session: { id: string; token: string; userId: string }; user: { id: string; twoFactorEnabled?: boolean | null } };
interface TwoFactorRow {
  id: number;
  userId: string;
  secret?: string | null;
  backupCodes?: string | null;
  failedVerificationCount?: number | null;
  lockedUntil?: string | Date | null;
}

const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);
const bodyOf = (ctx: HookContext): Plain => (isPlain((ctx as { body?: unknown }).body) ? ((ctx as { body: Plain }).body) : {});
const queryOf = (ctx: unknown): Plain => (isPlain((ctx as { query?: unknown }).query) ? ((ctx as { query: Plain }).query) : {});
const VERIFICATION_UID = 'plugin::end-users.verification';
const strapi = (): Core.Strapi => (globalThis as unknown as { strapi: Core.Strapi }).strapi;
const refuse = (status: 'BAD_REQUEST' | 'FORBIDDEN' | 'UNAUTHORIZED' | 'TOO_MANY_REQUESTS', code: string, message: string) =>
  new APIError(status, { code, message });

/** Compared as bytes, in constant time; different lengths are simply different. */
export const sameCode = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 (no padding needed), as authenticator secrets are written. */
export const base32Decode = (input: string): Uint8Array => {
  const clean = input.replace(/=+$/, '').toUpperCase();
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Not base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
};

/** RFC 4226 HOTP, 6 digits (SHA-1), the code Better Auth's TOTP uses for a time step. */
export const hotp = (secret: string | Uint8Array, counter: number): string => {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', typeof secret === 'string' ? Buffer.from(secret) : Buffer.from(secret)).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
};

/** The time step `code` belongs to (this 30-second period or one on either side), or null. */
export const stepOfCode = (secret: string | Uint8Array, code: string, now = Date.now()): number | null => {
  const current = Math.floor(now / 30_000);
  for (const step of [current + 1, current, current - 1]) {
    if (sameCode(code, hotp(secret, step))) return step;
  }
  return null;
};

const decryptSecret = async (key: unknown, data: string): Promise<string | Uint8Array> => {
  const secret = await symmetricDecrypt({ key: key as string, data });
  return secret.startsWith(BASE32_PREFIX) ? base32Decode(secret.slice(BASE32_PREFIX.length)) : secret;
};

const twoFactorRow = (userId: string) => strapi().db.query(TWO_FACTOR_UID).findOne({ where: { userId } }) as Promise<TwoFactorRow | null>;

/** Whole seconds until `lockedUntil`, at least 1; null when it isn't locked. */
export const secondsLeft = (lockedUntil: string | Date | null | undefined, now = Date.now()): number | null => {
  if (!lockedUntil) return null;
  const ms = new Date(lockedUntil).getTime() - now;
  return Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : null;
};

/**
 * The two-step lockout's answer, with `retryAfter` (seconds) so the app shows the real wait rather
 * than always 15 minutes (PM). Otherwise the same body: Better Auth's code, and the message given.
 */
const lockedAnswer = (message: string, retryAfter: number) =>
  new APIError('TOO_MANY_REQUESTS', { code: 'ACCOUNT_TEMPORARILY_LOCKED', message, retryAfter });

/** One wrong code: counts towards the row's lockout, as Better Auth's own verification does. */
const countFailure = async (row: TwoFactorRow) => {
  const failures = (row.failedVerificationCount ?? 0) + 1;
  await strapi()
    .db.query(TWO_FACTOR_UID)
    .update({
      where: { id: row.id },
      data: {
        failedVerificationCount: failures,
        ...(failures >= LOCKOUT.maxFailedAttempts ? { lockedUntil: new Date(Date.now() + LOCKOUT.durationMs) } : {}),
      },
    });
};

/**
 * Checks `code` for the signed-in user's second factor and spends it: an authenticator code claims
 * its time step (a later one than the last taken, in one conditional update), a backup code is
 * removed from the encrypted list by compare-and-swap. Throws the refusal; returns on success.
 */
const spendCode = async (ctx: HookContext, userId: string, code: unknown) => {
  if (typeof code !== 'string' || code.trim() === '') {
    throw refuse('BAD_REQUEST', 'CODE_REQUIRED', 'Enter a code from your authenticator app, or a backup code.');
  }
  const row = await twoFactorRow(userId);
  // No second factor to check: Better Auth's own endpoint answers
  if (!row?.secret) return;
  const wait = secondsLeft(row.lockedUntil);
  if (wait !== null) throw lockedAnswer('Too many wrong codes: try again later.', wait);
  const key = ctx.context.secretConfig;
  const trimmed = code.trim();

  if (/^\d{6}$/.test(trimmed)) {
    const step = stepOfCode(await decryptSecret(key, row.secret), trimmed);
    if (step !== null) {
      const { count } = (await strapi()
        .db.query(TWO_FACTOR_UID)
        .updateMany({
          where: { id: row.id, $or: [{ lastTotpStep: null }, { lastTotpStep: { $lt: step } }] },
          data: { lastTotpStep: step, failedVerificationCount: 0, lockedUntil: null },
        })) as { count: number };
      if (count === 1) return;
    }
  } else if (row.backupCodes) {
    const stored = JSON.parse(await symmetricDecrypt({ key: key as string, data: row.backupCodes })) as string[];
    let matched = -1;
    // Every code is compared, so the time taken doesn't say which one matched
    stored.forEach((candidate, i) => {
      if (sameCode(candidate, trimmed) && matched === -1) matched = i;
    });
    if (matched !== -1) {
      const remaining = stored.filter((_, i) => i !== matched);
      const data = await symmetricEncrypt({ key: key as string, data: JSON.stringify(remaining) });
      const { count } = (await strapi()
        .db.query(TWO_FACTOR_UID)
        .updateMany({
          where: { id: row.id, backupCodes: row.backupCodes },
          data: { backupCodes: data, failedVerificationCount: 0, lockedUntil: null },
        })) as { count: number };
      if (count === 1) return;
    }
  }
  await countFailure(row);
  throw refuse('FORBIDDEN', 'INVALID_CODE', 'That code is not valid.');
};

/**
 * Revokers of a user's connected-app grants (the MCP stack, #44–#60, registers one): called when
 * two-factor is turned on and when the password changes. A no-op while none is registered. Kept on
 * a global key, not a module-local array: Strapi loads the compiled copy of this file (dist/), and a
 * plugin or a test may load another copy, and every copy must see the same list.
 */
type Revoker = (userId: string) => Promise<void>;
const REVOKERS = Symbol.for('nokaru.connectedAppsRevokers');
const registry = globalThis as unknown as Record<symbol, Revoker[] | undefined>;
export const connectedAppsRevokers: Revoker[] = (registry[REVOKERS] ??= []);
const revokeConnectedApps = async (userId: string) => {
  for (const revoke of connectedAppsRevokers) await revoke(userId);
};

const failed = (ctx: HookContext) => ctx.context.returned instanceof APIError;

/**
 * Change-email step 2 (the current address approves) works **once** (QA 1). Better Auth's approval
 * link is a signed token with no record of use, so a second tap sent the new address another
 * confirmation. Each approval spends a row in Better Auth's verification table, kept until the token
 * would have expired anyway; a second use gets Better Auth's own expired-link answer and sends
 * nothing. Two taps at once both write a row; only the first row's request goes on.
 *
 * Only the request that can approve spends the link: a session (the app's Bearer) whose user is the
 * token's. Mail scanners and link previews fetch URLs without one, so they must not burn it (PM).
 * Better Auth itself approves with no session at all, so that is refused here (the contract already
 * says "with Bearer"), as is another user's session (Better Auth's own answer, INVALID_USER), and
 * neither spends the link.
 */
/**
 * The new address's link (step 3) is app-only too (PM, after #178). Better Auth completes it with no
 * session by making one: a browser that opened the mail was signed in, with no password or second
 * factor. So step 3 has step 2's rules (a session whose user is the token's, once), and as both are
 * refused before Better Auth runs, a refusal changes nothing and sets no cookie. A browser never gets
 * a session from an email link.
 *
 * A used link is checked first: after step 3 the account's address is the new one, so without that
 * a reuse would read as another user (INVALID_USER) rather than the expired link it is.
 */
const SPENT: Record<string, string> = {
  'change-email-confirmation': 'change-email-approved:',
  'change-email-verification': 'change-email-confirmed:',
};

/** Better Auth's error answer: the redirect when it has a callback it trusts, else the 401. */
const refuseApproval = (ctx: HookContext, code: string, message: string): never => {
  // A link emailed before the open-in-app path existed names the website's page: read as the path
  const sent = ((ctx as { query?: Plain }).query ?? {}).callbackURL;
  const callbackURL = sent === OPEN_IN_APP_URL ? OPEN_IN_APP_PATH : sent;
  const trusted = ctx.context as unknown as { isTrustedOrigin(url: string, settings?: { allowRelativePaths?: boolean }): boolean };
  // Only a callback Better Auth's own origin check would accept (this hook runs before that check)
  if (typeof callbackURL === 'string' && callbackURL !== '' && trusted.isTrustedOrigin(callbackURL, { allowRelativePaths: true })) {
    throw ctx.redirect(`${callbackURL}${callbackURL.includes('?') ? '&' : '?'}error=${code}`);
  }
  throw refuse('UNAUTHORIZED', code, message);
};

const spendApproval = async (ctx: HookContext): Promise<void> => {
  const token = ((ctx as { query?: Plain }).query ?? {}).token;
  if (typeof token !== 'string' || token === '') return;
  // An invalid or expired token is Better Auth's to refuse, as before
  const payload = (await verifyJWT(token, ctx.context.secret)) as { email?: unknown; updateTo?: unknown; iat?: unknown; requestType?: unknown; exp?: unknown } | null;
  const prefix = typeof payload?.requestType === 'string' ? SPENT[payload.requestType] : undefined;
  if (!payload || !prefix || typeof payload.email !== 'string') return;

  // Keyed on the signed claims, not the token's text: base64url has more than one spelling of the
  // same bytes, and every spelling would verify
  const claims = JSON.stringify([payload.email, payload.updateTo ?? null, payload.iat ?? null, payload.exp ?? null]);
  const identifier = prefix + createHash('sha256').update(claims).digest('hex');
  // One tap of a link at a time, from the check to the spent row written, on every instance
  // (lib/owner-lock.ts, SEC-064). The id-order check below alone let two taps through on Postgres:
  // the tap that drew the lower id could commit after the other had already looked (#337's CI)
  await withSharedLock(strapi(), `spend-approval:${identifier}`, () => spendOnce(ctx, payload as { email: string; exp?: unknown }, identifier));
};

/** Inside the link's lock: refuse a spent link, check the signed-in user, then write the spent row. */
const spendOnce = async (ctx: HookContext, payload: { email: string; exp?: unknown }, identifier: string): Promise<void> => {
  // The same answer as an expired link (email-verification.mjs, redirectOnError)
  if (await ctx.context.internalAdapter.findVerificationValue(identifier)) refuseApproval(ctx, 'TOKEN_EXPIRED', 'Token expired');

  const userId = await signedInUserId(ctx);
  if (!userId) refuseApproval(ctx, 'SIGN_IN_REQUIRED', 'Sign in to the app to approve this change.');
  const user = (await strapi().db.query('plugin::end-users.user').findOne({ where: { documentId: userId }, select: ['email'] })) as { email: string } | null;
  if (!user || user.email.toLowerCase() !== payload.email.toLowerCase()) refuseApproval(ctx, 'INVALID_USER', 'Invalid user');

  const expiresAt = new Date(typeof payload.exp === 'number' ? payload.exp * 1000 : Date.now() + 60 * 60 * 1000);
  // A second guard, should a row ever be written outside this lock: the adapter's id is the row's
  // documentId, and only the request whose row has the lowest database id goes on
  const mine = (await ctx.context.internalAdapter.createVerificationValue({ identifier, value: 'spent', expiresAt })) as { id: string };
  const rows = (await strapi().db.query(VERIFICATION_UID).findMany({ where: { identifier }, select: ['id', 'documentId'], orderBy: { id: 'asc' } })) as Array<{ documentId: string }>;
  if (rows[0]?.documentId !== mine.id) refuseApproval(ctx, 'TOKEN_EXPIRED', 'Token expired');
};

/**
 * A notice to the user's own address (P4-3); never fails the request. No name (SEC-049). `changedAt`
 * is in the user's time zone; `device` is deviceLabel()'s plain phrase of the request's User-Agent,
 * never the header itself (the text version is raw).
 */
const notify = async (userId: string, name: AccountEmail, ctx: HookContext) => {
  const to = await recipientOf(userId);
  if (!to?.email) return;
  const headers = (ctx as { headers?: Headers }).headers ?? (ctx as { request?: Request }).request?.headers;
  const data: Record<string, unknown> = { changedAt: changedAtFor(new Date(), to.timezone) };
  if (name !== 'password-changed') data.device = deviceForEmail(headers?.get('user-agent'));
  await sendAccountEmail(name, to.email, data, to.preferredLocale);
};

/** The signed-in user of a code-checked change, read before Better Auth may replace the session. */
const codeCheckedFor = new WeakMap<object, string>();

/** The user a password reset is for, read before Better Auth spends the reset token. */
const resetFor = new WeakMap<object, string>();

/**
 * Whether `password` is the user's, checked as `DELETE /api/me` does (the credential account and
 * the engine's verifier). Only to keep a wrong password from spending a code: Better Auth's own
 * endpoint still does the check that counts.
 */
const passwordMatches = async (userId: string, password: unknown): Promise<boolean> => {
  if (typeof password !== 'string' || password === '') return false;
  const credential = (await strapi().db.query('plugin::end-users.account').findOne({
    where: { userId, providerId: 'credential' },
    select: ['password'],
  })) as { password: string | null } | null;
  if (!credential?.password) return false;
  const engine = strapi().plugin('end-users').service('engine').get() as { verifyPassword(hash: string, plain: string): Promise<boolean> };
  return engine.verifyPassword(credential.password, password);
};

/**
 * The signed-in user of the request, read as the Content API reads it (the end-users engine, from
 * the Bearer header or the session cookie). A before hook can run ahead of the bearer plugin's own
 * hook, which is what lets Better Auth's `getSessionFromCtx` see a Bearer token, so it isn't used.
 */
const signedInUserId = async (ctx: HookContext): Promise<string | null> => {
  const headers = (ctx as { headers?: Headers }).headers;
  if (!headers) return null;
  const engine = strapi().plugin('end-users').service('engine').get() as {
    lookupSession(headers: Headers): Promise<{ session: { userId: string } | null }>;
  };
  const { session } = await engine.lookupSession(headers);
  return session?.userId ?? null;
};

/** The user a sign-in challenge is for: the signed two_factor cookie, read as Better Auth reads it. */
const challengedUserId = async (ctx: HookContext): Promise<string | null> => {
  const cookie = ctx.context.createAuthCookie('two_factor');
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  const verification = await ctx.context.internalAdapter.findVerificationValue(identifier);
  return verification?.value ?? null;
};

/** Step-up's password limits (M7, mcp-write.md §2.2): per user and per client IP, as DELETE /api/me. */
// On global keys, like the step-up map, so every loaded copy of this file counts the same attempts
const LIMITERS = Symbol.for('nokaru.stepUpLimiters');
const limiterHolder = globalThis as unknown as Record<symbol, { byUser: SharedLimiter; byIp: SharedLimiter } | undefined>;
const limiters = (limiterHolder[LIMITERS] ??= {
  byUser: shared('step-up-user', 5, 15 * 60 * 1000),
  byIp: shared('step-up-ip', 20, 15 * 60 * 1000),
});
export const stepUpPasswordByUser = limiters.byUser;
export const stepUpPasswordByIp = limiters.byIp;

/** The one answer to any wrong step-up: it never says which part was wrong, or whether 2FA is on. */
const stepUpFailed = () => refuse('UNAUTHORIZED', 'STEP_UP_FAILED', 'That could not be verified.');
const stepUpLimited = () => refuse('TOO_MANY_REQUESTS', 'TOO_MANY_ATTEMPTS', 'Too many attempts: try again later.');

/** The client address Koa resolved, passed on as x-forwarded-for (security B); never a raw header chain. */
const clientIp = (headers: Headers | undefined): string => (headers?.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';

/**
 * POST /api/auth/nokaru/step-up (M7, mcp-write.md §2.2): proves the signed-in user is present before
 * a connector area is raised in the app. Internal: only the settings PATCH calls it, in-process,
 * with the per-process secret header (a direct call is a fixed 404), so the x-forwarded-for it reads
 * is always the address Koa resolved. A session is required.
 * - **Two-factor on:** `{ code }` only, checked by `spendCode`: the same guard as turning 2FA off
 *   (the TOTP time step claimed once, backup codes by compare-and-swap, wrong codes counting towards
 *   the one shared lockout, so guesses can't be split across step-up, disable and sign-in). A
 *   password is refused, with the same answer as a wrong code (security).
 * - **Two-factor off:** `{ secret }` (the password), checked as DELETE /api/me checks it, limited per
 *   user and per client IP. Not named `password`, so end-users' password-policy hook (which refuses
 *   a short `password` with a distinguishable 400 before this runs) never sees it: every attempt
 *   reaches the limiters and gets the same fixed 401 (security).
 * Answers 204, or the fixed 401, or 429. Nothing else comes back, and the values are never logged.
 * Success records this session's step-up time (lib/step-up.ts).
 */
const stepUpEndpoint = createAuthEndpoint('/nokaru/step-up', { method: 'POST' }, async (ctx) => {
  const headers = (ctx as { headers?: Headers }).headers;
  // Only the settings PATCH's in-process call (lib/step-up.ts): anything else is a fixed 404, as an
  // unknown route, before any session or body is read
  if (!isInternalStepUp(headers?.get(INTERNAL_HEADER))) return new Response(null, { status: 404 });
  const engine = strapi().plugin('end-users').service('engine').get() as {
    lookupSession(headers: Headers): Promise<{ session: { id: string; userId: string } | null }>;
  };
  const { session } = headers ? await engine.lookupSession(headers) : { session: null };
  if (!session) throw refuse('UNAUTHORIZED', 'SESSION_REQUIRED', 'Sign in first.');
  const body = bodyOf(ctx as unknown as HookContext);
  const row = await twoFactorRow(session.userId);
  const twoFactorOn = !!row?.secret && (row as TwoFactorRow & { verified?: boolean | null }).verified !== false;

  if (twoFactorOn) {
    if (typeof body.code !== 'string' || body.code.trim() === '' || body.code.length > 64) throw stepUpFailed();
    try {
      await spendCode(ctx as unknown as HookContext, session.userId, body.code);
    } catch (error) {
      if (error instanceof APIError && error.status === 'TOO_MANY_REQUESTS') throw stepUpLimited();
      throw stepUpFailed();
    }
  } else {
    if (typeof body.secret !== 'string' || body.secret === '' || body.secret.length > 256) throw stepUpFailed();
    const ip = clientIp(headers);
    // Counted before the check (an atomic check-and-count each, shared by every instance: SEC-064),
    // forgiven on success, as DELETE /api/me
    if (!(await stepUpPasswordByIp.consume(ip))) throw stepUpLimited();
    if (!(await stepUpPasswordByUser.consume(session.userId))) throw stepUpLimited();
    if (!(await passwordMatches(session.userId, body.secret))) throw stepUpFailed();
    await stepUpPasswordByUser.reset(session.userId);
    await stepUpPasswordByIp.reset(ip);
  }
  await recordStepUp(session.id, session.userId);
  // An empty 204: nothing about the user comes back
  return new Response(null, { status: 204 });
});

export const accountSecurity = (): BetterAuthPlugin => ({
  id: 'nokaru-account-security',

  endpoints: { nokaruStepUp: stepUpEndpoint },

  hooks: {
    before: [
      {
        // M7: a sign-out or any session revoke drops the user's step-up freshness (security A)
        matcher: (c) => ['/sign-out', '/revoke-session', '/revoke-sessions', '/revoke-other-sessions'].includes(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const userId = await signedInUserId(ctx);
          if (userId) await clearStepUpsOf(userId);
        }),
      },
      {
        // SEC-045: a trusted device is a cookie, of no use to the app, and skips the second factor
        matcher: (c) => VERIFY_PATHS.has(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          if ('trustDevice' in bodyOf(ctx)) {
            throw refuse('BAD_REQUEST', 'TRUST_DEVICE_NOT_SUPPORTED', 'Trusting a device is not supported.');
          }
        }),
      },
      {
        // SEC-056: no emailed two-factor codes, whoever asks
        matcher: (c) => EMAILED_CODE_PATHS.has(c.path as string),
        handler: createAuthMiddleware(async () => {
          throw refuse('BAD_REQUEST', 'TOTP_ONLY', 'Two-factor uses an authenticator app.');
        }),
      },
      {
        // Decision 4: an authenticator app, never codes by email, as the second factor
        matcher: (c) => c.path === PATHS.enable,
        handler: createAuthMiddleware(async (ctx) => {
          const method = bodyOf(ctx).method;
          if (method !== undefined && method !== 'totp') {
            throw refuse('BAD_REQUEST', 'TOTP_ONLY', 'Two-factor uses an authenticator app.');
          }
        }),
      },
      {
        // SEC-043: per signed-in user, not per address. Every attempt counts, successful or not
        matcher: (c) => PER_USER_LIMITED.has(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const userId = await signedInUserId(ctx);
          if (!userId) return;
          if (!(await accountChangeAttempts.consume(`${ctx.path}:${userId}`))) {
            throw refuse('TOO_MANY_REQUESTS', 'TOO_MANY_ATTEMPTS', 'Too many attempts: try again in an hour.');
          }
        }),
      },
      {
        // Decision 5 / SEC-044: the password (Better Auth's check) and a code (this one)
        matcher: (c) => CODE_PATHS.has(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const userId = await signedInUserId(ctx);
          if (!userId) return;
          // The password first: a wrong one leaves the code unspent (Better Auth then refuses it)
          if (!(await passwordMatches(userId, bodyOf(ctx).password))) return;
          await spendCode(ctx, userId, bodyOf(ctx).code);
          codeCheckedFor.set(ctx.context, userId);
        }),
      },
      {
        // The approval link only works in the app. Opened in a browser (no session) it is refused,
        // and the refusal redirects to its callbackURL: always the API's own open-in-app path, which
        // redirects to the website's page. A trusted callbackURL from the client is replaced; an
        // untrusted one never gets here, as Better Auth's origin check refuses it first (403
        // INVALID_CALLBACK_URL). The app opens the link with the token only, so it gets JSON as before
        matcher: (c) => c.path === PATHS.changeEmail,
        handler: createAuthMiddleware(async (ctx) => ({ context: { body: { ...bodyOf(ctx), callbackURL: OPEN_IN_APP_PATH } } })),
      },
      {
        // A link emailed before the open-in-app path existed names the website's page itself: it is
        // read as the path, so it still redirects there (through the API) and nothing else changes.
        // Better Auth's own check and redirects read this; refuseApproval maps it the same way, as
        // the hooks before it see the query as sent
        matcher: (c) => c.path === '/verify-email' && queryOf(c).callbackURL === OPEN_IN_APP_URL,
        handler: createAuthMiddleware(async (ctx) => ({ context: { query: { ...queryOf(ctx), callbackURL: OPEN_IN_APP_PATH } } })),
      },
      {
        // Change-email links, both steps: app-only, and they work once (QA 1, PM)
        matcher: (c) => c.path === '/verify-email',
        handler: createAuthMiddleware(async (ctx) => {
          await spendApproval(ctx);
        }),
      },
      {
        // A reset has no session: note whose it is while the token is still there
        matcher: (c) => c.path === PATHS.resetPassword,
        handler: createAuthMiddleware(async (ctx) => {
          const token = bodyOf(ctx).token ?? (ctx as { query?: Plain }).query?.token;
          if (typeof token !== 'string' || token === '') return;
          const verification = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
          if (verification?.value) resetFor.set(ctx.context, verification.value);
        }),
      },
    ],
    after: [
      {
        // The sign-in's second step (and enrolment's confirmation): Better Auth's own lockout answer
        // says nothing of the wait, so it's answered again with retryAfter (PM)
        matcher: (c) => VERIFY_PATHS.has(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const returned = ctx.context.returned;
          if (!(returned instanceof APIError) || (returned.body as { code?: unknown } | undefined)?.code !== 'ACCOUNT_TEMPORARILY_LOCKED') return;
          const userId = (await signedInUserId(ctx)) ?? (await challengedUserId(ctx));
          const wait = userId ? secondsLeft((await twoFactorRow(userId))?.lockedUntil) : null;
          if (wait === null) return;
          throw lockedAnswer(returned.body?.message ?? returned.message, wait);
        }),
      },
      {
        // SEC-056 follow-up: the password step of a two-step sign-in offers the authenticator only.
        // Better Auth lists "otp" (an emailed code) whenever a sender is configured, and those
        // endpoints are refused (TOTP_ONLY), so it isn't offered
        matcher: (c) => c.path === '/sign-in/email' || c.path === '/sign-in/username',
        handler: createAuthMiddleware(async (ctx) => {
          const returned = ctx.context.returned as { twoFactorRedirect?: unknown; twoFactorMethods?: unknown } | undefined;
          if (!returned || returned instanceof Response || returned.twoFactorRedirect !== true || !Array.isArray(returned.twoFactorMethods)) return;
          return ctx.json({ ...returned, twoFactorMethods: returned.twoFactorMethods.filter((m) => m !== 'otp') });
        }),
      },
      {
        // A new password (changed, or reset by email) disconnects the user's connected apps too, as
        // it ends their other sessions (PM, with SEC-042)
        matcher: (c) => c.path === PATHS.changePassword || c.path === PATHS.resetPassword,
        handler: createAuthMiddleware(async (ctx) => {
          const reset = resetFor.get(ctx.context);
          resetFor.delete(ctx.context);
          if (failed(ctx)) return;
          const signedIn = (ctx.context.newSession ?? ctx.context.session) as SessionRef | null | undefined;
          const userId = ctx.path === PATHS.resetPassword ? reset : signedIn?.user?.id;
          if (!userId) return;
          await revokeConnectedApps(userId);
          // The account-takeover alarm (P4-3): sent after commit, on success only
          await notify(userId, 'password-changed', ctx);
        }),
      },
      {
        // Notices (P4-3): two-factor turned off, new backup codes
        matcher: (c) => CODE_PATHS.has(c.path as string),
        handler: createAuthMiddleware(async (ctx) => {
          const userId = codeCheckedFor.get(ctx.context);
          codeCheckedFor.delete(ctx.context);
          if (failed(ctx) || !userId) return;
          await notify(userId, ctx.path === PATHS.disable ? 'two-factor-disabled' : 'backup-codes-regenerated', ctx);
        }),
      },
      {
        // SEC-041a: a 2FA user signs in with the password and the second factor, never by email code
        matcher: (c) => c.path === PATHS.emailOtpSignIn,
        handler: createAuthMiddleware(async (ctx) => {
          if (failed(ctx)) return;
          const created = ctx.context.newSession as SessionRef | null | undefined;
          if (!created?.user?.twoFactorEnabled) return;
          await ctx.context.internalAdapter.deleteSession(created.session.token);
          throw refuse('FORBIDDEN', 'PASSWORD_SIGN_IN_REQUIRED', 'Sign in with your password and your authenticator app.');
        }),
      },
      {
        // SEC-042: confirming enrolment (a code given while signed in that makes a new session)
        // ends every other session and connected app, as a password change does
        matcher: (c) => c.path === PATHS.verifyTotp,
        handler: createAuthMiddleware(async (ctx) => {
          if (failed(ctx)) return;
          const created = ctx.context.newSession as SessionRef | null | undefined;
          const caller = ctx.context.session as SessionRef | null | undefined;
          if (!created || !caller || created.session.id === caller.session.id) return;
          const engine = strapi().plugin('end-users').service('engine').get() as {
            revokeSessions(userId: string, opts?: { except?: string }): Promise<void>;
          };
          await engine.revokeSessions(created.session.userId, { except: created.session.id });
          await revokeConnectedApps(created.session.userId);
          await notify(created.session.userId, 'two-factor-enabled', ctx);
        }),
      },
    ],
  },
});
