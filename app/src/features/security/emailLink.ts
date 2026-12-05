/**
 * Which kind of `/api/auth/verify-email?token=…` link this is (docs/contracts/auth-endpoints.md,
 * Phase 4 › Change email): the token is a JWT whose payload `requestType` is
 * `change-email-confirmation` (step 2, sent to the current address), `change-email-verification`
 * (step 3, sent to the new one), or absent (a sign-up verification).
 *
 * Decoded for display only: no signature check, and nothing here is trusted. The server checks
 * the token when the link is used. Anything that doesn't decode is treated as a sign-up link,
 * which keeps today's path (and today's "link expired" for a junk token).
 */
export type EmailLinkKind = 'signUp' | 'changeApprove' | 'changeConfirm';

export interface EmailLinkInfo {
  kind: EmailLinkKind;
  /** The new address (`updateTo`), for "We sent a link to {new}"; display only. */
  newEmail: string | null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** base64url → bytes (no padding needed). Null on any character outside the alphabet. */
function base64UrlBytes(input: string): number[] | null {
  const s = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}

function utf8(bytes: number[]): string | null {
  try {
    return decodeURIComponent(bytes.map((b) => `%${b.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

/** The payload's fields this screen may show, or null when the token isn't a readable JWT. */
export function decodeEmailLinkPayload(token: string | null | undefined): Record<string, unknown> | null {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  const bytes = base64UrlBytes(parts[1]);
  if (!bytes) return null;
  const json = utf8(bytes);
  if (json == null) return null;
  try {
    const payload: unknown = JSON.parse(json);
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function emailLinkInfo(token: string | null | undefined): EmailLinkInfo {
  const payload = decodeEmailLinkPayload(token);
  const requestType = payload?.requestType;
  const updateTo = typeof payload?.updateTo === 'string' && payload.updateTo.length <= 254 ? payload.updateTo : null;
  if (requestType === 'change-email-confirmation') return { kind: 'changeApprove', newEmail: updateTo };
  if (requestType === 'change-email-verification') return { kind: 'changeConfirm', newEmail: updateTo };
  return { kind: 'signUp', newEmail: null };
}
