/**
 * Settings › Security calls (docs/contracts/auth-endpoints.md, Phase 4): sessions and change of
 * email. All go through apiFetch (Bearer, the app's User-Agent, no cookies, no redirects).
 * The answers carry no token and no IP; only the fields shown are parsed.
 */
import { z } from 'zod';

import { ApiError, apiFetch, reportTwoFactorRequired, TWO_FACTOR_REQUIRED } from '@/api/client';
import { readToken } from '@/auth/state';
import { securityCopy, sfmt } from './copy';

const SessionSchema = z.object({
  id: z.string().min(1).max(64),
  current: z.boolean(),
  device: z.string().max(200),
  lastActiveAt: z.string(),
});
export type DeviceSession = z.infer<typeof SessionSchema>;

const ListSchema = z.object({ data: z.array(z.unknown()) });

/** GET /api/me/sessions: live sessions, most recently active first. A malformed row is dropped. */
export async function fetchSessions(): Promise<DeviceSession[]> {
  const body = await apiFetch('/api/me/sessions', { schema: ListSchema });
  const out: DeviceSession[] = [];
  for (const row of body.data) {
    const r = SessionSchema.safeParse(row);
    if (r.success) out.push(r.data);
  }
  return out;
}

/** DELETE /api/me/sessions/:id (204). Not this phone's: that goes through the normal sign-out. */
export async function signOutSession(id: string): Promise<void> {
  await apiFetch(`/api/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** POST /api/me/sessions/revoke-others: `{ revoked: n }`. Connected apps stay connected. */
export async function signOutOtherSessions(): Promise<number> {
  const r = await apiFetch('/api/me/sessions/revoke-others', {
    method: 'POST',
    schema: z.object({ revoked: z.number().int().nonnegative() }),
  });
  return r.revoked;
}

/** Step 1, POST /api/auth/change-email: always `{status:true}` (never says whether the address is free). */
export async function requestEmailChange(newEmail: string): Promise<void> {
  await apiFetch('/api/auth/change-email', { method: 'POST', body: JSON.stringify({ newEmail: newEmail.trim() }) });
}

export type EmailLinkOutcome =
  | { result: 'approved' }
  | { result: 'changed'; email: string | null }
  /** No session on this phone: nothing was called. */
  | { result: 'signedOut' }
  /** The link belongs to another account than the one signed in here (401 INVALID_USER). */
  | { result: 'otherAccount' }
  /** Expired, used, junk, or its account is gone. */
  | { result: 'expired' }
  | { result: 'error'; error: unknown };

const LinkAnswerSchema = z.object({ status: z.boolean(), user: z.object({ email: z.string().max(254) }).optional() });

/**
 * Steps 2 and 3, the App Link `GET /api/auth/verify-email?token=…`, **with Bearer**. Signed out,
 * nothing is called: the server would start a session for whoever opened the link.
 * The answer's own `set-auth-token` (if any) is never stored: apiFetch keeps no token, and the
 * call handles its own 401 (an expired link is not an expired session).
 */
export async function openEmailLink(token: string): Promise<EmailLinkOutcome> {
  if (!(await readToken())) return { result: 'signedOut' };
  try {
    const body = await apiFetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
      schema: LinkAnswerSchema,
      handleAuthErrors: false,
    });
    return body.user ? { result: 'changed', email: body.user.email } : { result: 'approved' };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      return e.code === 'INVALID_USER' ? { result: 'otherAccount' } : { result: 'expired' };
    }
    if (e instanceof ApiError && e.status === 403 && e.code === TWO_FACTOR_REQUIRED) reportTwoFactorRequired();
    return { result: 'error', error: e };
  }
}

/**
 * The message for a failed security call: a limit with the real wait when the server gives one,
 * offline, or the generic line. Null for errors the caller words itself.
 */
export function securityErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.kind === 'offline') return securityCopy['security.err.offline'];
    if (e.status === 429) {
      return e.retryAfterS ? sfmt('limit.wait', { minutes: Math.max(1, Math.ceil(e.retryAfterS / 60)) }) : securityCopy['limit.later'];
    }
  }
  return securityCopy['security.err.generic'];
}
