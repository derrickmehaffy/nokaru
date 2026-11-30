/**
 * Authenticator codes for tests. Better Auth accepts the current 30-second step and one either side.
 * A code made in the last moments of a step can be two steps old by the time the server checks it,
 * so the helper first waits out the last 2 seconds of a step. Enrol with offset 0; use +1 for a
 * fresh code that a replay guard hasn't seen.
 */
import { base32Decode, hotp } from '../../src/auth/account-security';

const STEP_MS = 30_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function totpCode(totpURI: string, offset = 0): Promise<string> {
  const left = STEP_MS - (Date.now() % STEP_MS);
  if (left < 2_000) await sleep(left + 50);
  const secret = base32Decode(new URL(totpURI).searchParams.get('secret')!);
  return hotp(secret, Math.floor(Date.now() / STEP_MS) + offset);
}
