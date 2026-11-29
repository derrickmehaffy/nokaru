/**
 * Injectable wall clock for the data layer (outbox timestamps, sync backoff).
 * Tests call setClock() for deterministic time; the app never does.
 */
let clock: () => number = () => Date.now();

/** Current time in epoch milliseconds. */
export function now(): number {
  return clock();
}

/** Current time as ISO-8601. */
export function nowIso(): string {
  return new Date(clock()).toISOString();
}

/** Replace the clock (tests). Pass null to restore Date.now. */
export function setClock(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}
