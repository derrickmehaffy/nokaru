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

/**
 * `ms` as ISO-8601 in local time with the device's UTC offset at that instant, e.g.
 * "2026-12-02T18:04:11.000-08:00" (the shared IsoDateTime accepts it; UTC reads "+00:00").
 * `offsetMin` (minutes east of UTC) is for tests; it defaults to the device zone's.
 */
export function isoWithOffset(ms: number, offsetMin: number = -new Date(ms).getTimezoneOffset()): string {
  const local = new Date(ms + offsetMin * 60_000).toISOString().slice(0, -1);
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${local}${offsetMin < 0 ? '-' : '+'}${hh}:${mm}`;
}
