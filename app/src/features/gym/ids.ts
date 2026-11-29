/** uuid v4 for clientIds: Web Crypto when the runtime has it, else expo-crypto. */
import * as ExpoCrypto from 'expo-crypto';

export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return ExpoCrypto.randomUUID();
}
