/**
 * Timestamp-based timers. The end time is stored; remaining time is always
 * derived from it, so backgrounding, reloads and remounts can't drift it.
 */
import { REST_SECONDS } from './plan';
import type { RestState } from './draft';
import type { SlotId } from './library';

/**
 * The vibration when a gym timer ends (the rest, the warm-up and finisher, the extra's holds):
 * vibration only, no sound. The rest notification's channel uses the same pattern (notify.ts).
 */
export const END_VIBRATION = [0, 400, 200, 400];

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

/**
 * Take `seconds` off a rest (−15 s). Its start stays put: the end and the length move together,
 * as +30 s moves them. Never before `now`: a cut that reaches or passes now ends the rest now, and
 * the screen ends it as when it runs out.
 */
export function shortenRest(rest: RestState, now: number, seconds: number): RestState {
  const endAt = Math.max(rest.endAt - seconds * 1000, now);
  return { ...rest, endAt, durationMs: Math.max(0, rest.durationMs - (rest.endAt - endAt)) };
}
