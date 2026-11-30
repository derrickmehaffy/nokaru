/**
 * Two-step sign-in (an authenticator app only) and change of password, as the contract describes
 * them (docs/contracts/auth-endpoints.md, Phase 4 › Two-factor, Change password).
 *
 * Token swaps: confirming set-up (`verify-totp` with Bearer), turning it off and changing the
 * password each answer with a new `set-auth-token`, and the old token answers 401 at once. Those
 * calls run inside `withTokenSwap`: every other request waits until the new token is stored, and
 * a request that raced it is sent again with the new token instead of signing the user out
 * (api/client.ts).
 *
 * Nothing here logs: not the password, the codes, the setup key, the cookie or a token.
 */
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';

import { AUTH_TOKEN_KEY, settledTokenSwap, withTokenSwap } from '../api/client';
import { resolveServerUrl } from '../state/serverUrl';
import { AuthError, authRequest, originOf } from './client';
import { afterSignIn, type AuthStatus } from './state';
import { clearChallenge, getChallenge } from './twoStepChallenge';

/** The server's minimum password length (contract: PASSWORD_TOO_WEAK, "at least 8 characters"). */
export const SERVER_MIN_PASSWORD_LENGTH = 8;

async function currentToken(): Promise<string | null> {
  await settledTokenSwap();
  try {
    return await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** A call that rotates the session: the new token is stored before any other request goes out. */
function rotating<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return withTokenSwap(async (token) => {
    if (!token) throw new AuthError('server');
    const { data, headers } = await authRequest<T>(path, { body, token });
    const next = headers.get('set-auth-token');
    if (next) await SecureStore.setItemAsync(AUTH_TOKEN_KEY, next);
    return data;
  });
}

// ---------------------------------------------------------------------------
// Sign-in with a second step

export type SignInCodeKind = 'app' | 'backup';

/**
 * The second step of a password sign-in: `verify-totp` (an authenticator code) or
 * `verify-backup-code`, with the in-memory challenge cookie and this server's own Origin (without
 * it the server answers 403 MISSING_OR_NULL_ORIGIN). The token comes in `set-auth-token`.
 * A challenge that is gone (expired, or its tries used up) throws 'challengeExpired' and is
 * forgotten: the user signs in with the password again.
 */
export async function verifySignInCode(kind: SignInCodeKind, code: string): Promise<AuthStatus> {
  const challenge = getChallenge();
  if (!challenge) throw new AuthError('challengeExpired');
  const origin = originOf(resolveServerUrl());
  if (!origin) throw new AuthError('noServer');
  let headers: Headers;
  try {
    ({ headers } = await authRequest(kind === 'app' ? '/two-factor/verify-totp' : '/two-factor/verify-backup-code', {
      body: { code: code.trim() },
      cookie: `${challenge.cookie.name}=${challenge.cookie.value}`,
      origin,
    }));
  } catch (e) {
    if (e instanceof AuthError && e.kind === 'challengeExpired') clearChallenge();
    throw e;
  }
  const token = headers.get('set-auth-token');
  if (!token) throw new AuthError('server');
  clearChallenge();
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
  return afterSignIn();
}

// ---------------------------------------------------------------------------
// Settings › Security › Two-step sign-in

const SessionAnswer = z.object({ user: z.object({ twoFactorEnabled: z.boolean().nullish() }) }).nullable();

/** Whether two-step sign-in is on for this account (`GET get-session`, Bearer). */
export async function twoStepEnabled(): Promise<boolean> {
  const { data } = await authRequest<unknown>('/get-session', { method: 'GET', token: await currentToken() });
  const parsed = SessionAnswer.safeParse(data);
  if (!parsed.success || !parsed.data) throw new AuthError('server');
  return parsed.data.user.twoFactorEnabled === true;
}

const BackupCodes = z.array(z.string().min(1).max(64)).min(1).max(50);
const EnableAnswer = z.object({ totpURI: z.string().startsWith('otpauth://').max(2048), backupCodes: BackupCodes });

export interface TwoStepSetup {
  /** The `otpauth://` link for an authenticator app. */
  uri: string;
  /** The setup key (the URI's `secret`), for typing in by hand. */
  key: string;
  /** Shown once, after set-up is confirmed. Never stored or logged. */
  backupCodes: string[];
}

/** The `secret` of an `otpauth://` URI (base32), or null. */
export function setupKeyOf(uri: string): string | null {
  const m = /[?&]secret=([^&#]+)/i.exec(uri);
  if (!m) return null;
  let key: string;
  try {
    key = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  key = key.replace(/[\s=]/g, '').toUpperCase();
  return /^[A-Z2-7]{16,128}$/.test(key) ? key : null;
}

/** The key in groups of four, as authenticator apps show it. */
export const groupKey = (key: string) => key.replace(/(.{4})(?=.)/g, '$1 ');

/** Step 1: `POST two-factor/enable { password }` → the link and the backup codes. Not on yet. */
export async function startTwoStep(password: string): Promise<TwoStepSetup> {
  const { data } = await authRequest<unknown>('/two-factor/enable', { body: { password }, token: await currentToken() });
  const parsed = EnableAnswer.safeParse(data);
  const key = parsed.success ? setupKeyOf(parsed.data.totpURI) : null;
  if (!parsed.success || !key) throw new AuthError('server');
  return { uri: parsed.data.totpURI, key, backupCodes: parsed.data.backupCodes };
}

/** Step 3: `POST two-factor/verify-totp { code }` turns it on and swaps the token. */
export async function confirmTwoStep(code: string): Promise<void> {
  await rotating('/two-factor/verify-totp', { code: code.trim() });
}

/** `POST two-factor/generate-backup-codes { password, code }`: new codes; the old ones stop working. */
export async function newBackupCodes(password: string, code: string): Promise<string[]> {
  const { data } = await authRequest<unknown>('/two-factor/generate-backup-codes', {
    body: { password, code: code.trim() },
    token: await currentToken(),
  });
  const parsed = z.object({ backupCodes: BackupCodes }).safeParse(data);
  if (!parsed.success) throw new AuthError('server');
  return parsed.data.backupCodes;
}

/** `POST two-factor/disable { password, code }` (an authenticator or unused backup code); swaps the token. */
export async function turnOffTwoStep(password: string, code: string): Promise<void> {
  await rotating('/two-factor/disable', { password, code: code.trim() });
}

// ---------------------------------------------------------------------------
// Settings › Security › Password

/**
 * `POST change-password { currentPassword, newPassword }` (Bearer): swaps the token. Every other
 * session ends and connected apps are disconnected (server side).
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await rotating('/change-password', { currentPassword, newPassword });
}
