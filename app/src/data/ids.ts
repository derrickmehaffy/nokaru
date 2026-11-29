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
