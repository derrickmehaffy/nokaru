/**
 * Timestamp-based timers. The end time is stored; remaining time is always
 * derived from it, so backgrounding, reloads and remounts can't drift it.
 */
import { REST_SECONDS } from './plan';
import type { RestState } from './draft';
import type { SlotId } from './library';

export function remainingMs(endAt: number | null, now: number): number {
  return endAt === null ? 0 : Math.max(0, endAt - now);
}

export function isRunning(endAt: number | null, now: number): boolean {
  return endAt !== null && endAt > now;
}

export function newRest(
  now: number,
  nextLabel: string,
  seconds = REST_SECONDS,
  after?: { afterSlot: SlotId; afterIndex: number },
): RestState {
  const durationMs = seconds * 1000;
  return { endAt: now + durationMs, durationMs, nextLabel, ...(after ?? {}) };
}

export function extendRest(rest: RestState, now: number, seconds: number): RestState {
  const base = Math.max(rest.endAt, now);
  return { ...rest, endAt: base + seconds * 1000, durationMs: rest.durationMs + seconds * 1000 };
}
