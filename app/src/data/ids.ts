/**
 * clientId generation: a uuid v4 (spec §12: clientId is a globally unique uuid).
 *
 * Uses crypto.randomUUID, else crypto.getRandomValues, when the runtime has them.
 * Without either (Hermes has no Web Crypto unless polyfilled) it falls back to
 * Math.random: uniqueness is all a clientId needs, and a collision with another
 * account's row is handled by the 409 re-key in sync.ts anyway.
 * TODO: switch to expo-crypto's randomUUID once a dev-client rebuild is scheduled.
 */
type IdSource = () => string;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(id: string): boolean {
  return UUID_V4.test(id);
}

function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (typeof c?.getRandomValues === 'function') return c.getRandomValues(bytes);
  for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

function defaultSource(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let source: IdSource = defaultSource;

/** A fresh uuid v4 for a new local row. */
export function newClientId(): string {
  return source();
}

/** Tests: make ids deterministic (null restores the default). */
export function setIdSource(fn: IdSource | null): void {
  source = fn ?? defaultSource;
}
