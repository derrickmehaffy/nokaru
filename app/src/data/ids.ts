/**
 * clientId generation: a uuid v4 (spec §12: clientId is a globally unique uuid).
 *
 * First choice is the runtime's Web Crypto `crypto.randomUUID` when present (Node, so
 * jest; Hermes only if polyfilled). Otherwise expo-crypto's `randomUUID`, which is
 * backed by the platform CSPRNG. expo-crypto is a native module: the dev client must
 * be rebuilt after it was added (B4 follow-up). There is no Math.random fallback.
 */
import * as ExpoCrypto from 'expo-crypto';

type IdSource = () => string;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(id: string): boolean {
  return UUID_V4.test(id);
}

function defaultSource(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return ExpoCrypto.randomUUID();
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

/** Bytes → a uuid v4 string, with the version (4) and RFC 4122 variant bits set. */
function uuidFromBytes(b: Uint8Array): string {
  const bytes = Array.from(b.slice(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * A deterministic uuid-v4-shaped id from `name` (SHA-256, first 16 bytes, version and
 * variant bits set). For rows that must exist once per account however often they're
 * created: the server answers a second create with the same clientId with 409, which sync
 * resolves to the existing row (tombstones included).
 */
export async function stableClientId(name: string): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(name));
    return uuidFromBytes(new Uint8Array(digest));
  }
  const hex = await ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, name);
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return uuidFromBytes(bytes);
}
