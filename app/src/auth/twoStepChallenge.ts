/**
 * The two-step sign-in challenge (contract, Phase 4 › Two-factor › Sign-in): after a correct
 * password, the server answers with no token and a `strapi.two_factor` cookie that lasts
 * 10 minutes. The code screen sends it back with `verify-totp` / `verify-backup-code`.
 *
 * It lives in this module's memory only: never in SecureStore, kv storage, zustand persist,
 * a route param or a log. A restart forgets it, and the user signs in with the password again.
 */
import { now } from '../data/clock';

/** The server's challenge lifetime. */
export const CHALLENGE_MS = 10 * 60_000;

/** Better Auth names it `strapi.two_factor`, with a `__Secure-` prefix on https. */
const CHALLENGE_COOKIE = /(?:^|[\s,;])((?:__Secure-|__Host-)?strapi\.two_factor)=([^;,\s]+)/;

export interface ChallengeCookie {
  name: string;
  value: string;
}

interface Challenge {
  cookie: ChallengeCookie;
  email: string;
  expiresAt: number;
}

let current: Challenge | null = null;
/** The address of the last challenge, kept after it expires so sign-in can be prefilled. */
let lastEmail: string | null = null;

/** The challenge cookie from a sign-in answer's `Set-Cookie` (several may be joined by ", "). */
export function challengeCookieOf(headers: Headers): ChallengeCookie | null {
  const raw = headers.get('set-cookie');
  if (!raw) return null;
  const m = CHALLENGE_COOKIE.exec(raw);
  return m && m[2] ? { name: m[1], value: m[2] } : null;
}

export function setChallenge(cookie: ChallengeCookie, email: string): void {
  current = { cookie, email, expiresAt: now() + CHALLENGE_MS };
  lastEmail = email;
}

/** The live challenge, or null (none, or past its 10 minutes: then it is forgotten). */
export function getChallenge(): Challenge | null {
  if (current && now() >= current.expiresAt) current = null;
  return current;
}

/** The address the challenge is for (to prefill sign-in again), even once it has expired. */
export function challengeEmail(): string | null {
  return current?.email ?? lastEmail;
}

export function clearChallenge(): void {
  current = null;
}
