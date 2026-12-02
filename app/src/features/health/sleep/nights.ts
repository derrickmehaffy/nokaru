/**
 * Sleep nights from Health Connect sessions (P7; design 2026-12-02-sleep-app, Brief 2 §3,
 * docs/contracts/sleep.md §4). Pure, so every rule is pinned by fixtures:
 *
 * - a night is its **wake-up date** D: the window D−1 18:00 → D 18:00 in the local zone (a
 *   session's own offset, else the device zone);
 * - **one app per night** (a pinned app with a session that night, else the first app Health
 *   Connect's aggregate reports, else the longest session's), never merging stages across apps;
 *   Nokaru's own package is never used;
 * - that app's sessions are merged into **blocks** (overlaps, and gaps under 60 minutes);
 * - **main sleep** is the longest block ending in the window; a block under 90 minutes that starts
 *   09:00–18:00 is a **nap** and left out;
 * - **time asleep**: LIGHT + DEEP + REM + SLEEPING when every session in the block has stages, else
 *   the block's span (`staged: false`, shown as "in bed"); a night under 30 minutes (span or time
 *   asleep) or over 16 hours is skipped. There's never a 0 night.
 */
import { localDateOf } from '@nokaru/shared';

import { isOwnPackage } from '../ownPackage';

/** One sleep session another app wrote, as the reader needs it (never logged). */
export interface HcSleepSession {
  id: string;
  /** Package name of the app that wrote it. */
  origin: string;
  start: string;
  end: string;
  /** The record's own UTC offsets in seconds, when it has them. */
  startOffsetSeconds: number | null;
  endOffsetSeconds: number | null;
  stages: { start: string; end: string; stage: number }[];
  /** A developer sample (__DEV__ builds only): written by Nokaru itself, so read despite its origin. */
  devSample?: boolean;
}

export interface SleepNightRow {
  localDate: string;
  minutesAsleep: number;
  minutesInBed: number;
  sleepStart: string;
  staged: boolean;
  timeZone: string;
}

/** Health Connect stage constants that count as asleep (Brief 2 §2). */
export const ASLEEP_STAGES = new Set([2, 4, 5, 6]); // SLEEPING, LIGHT, DEEP, REM
export const JOIN_GAP_MS = 60 * 60_000;
export const NAP_MAX_MS = 90 * 60_000;
export const MIN_NIGHT_MS = 30 * 60_000;
export const MAX_NIGHT_MS = 16 * 3600_000;
const HOUR_MS = 3600_000;
const DAY_MS = 86_400_000;

/** The local date and hour of an instant: by its own offset when it has one, else by the zone. */
export function localParts(iso: string, offsetSeconds: number | null, tz: string): { date: string; hour: number } {
  const ms = Date.parse(iso);
  if (offsetSeconds != null) {
    const d = new Date(ms + offsetSeconds * 1000);
    return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() + d.getUTCMinutes() / 60 };
  }
  const date = localDateOf(new Date(ms), tz);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  const [h, m] = hm.split(':').map(Number);
  return { date, hour: h + m / 60 };
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The wake-up date a moment belongs to: its local date, or the next one from 18:00 on. */
export function wakeDateOf(iso: string, offsetSeconds: number | null, tz: string): string {
  const p = localParts(iso, offsetSeconds, tz);
  return p.hour >= 18 ? nextDay(p.date) : p.date;
}

/** A clock this far ahead is a wrong clock, never a night (the weigh-ins rule). */
export const FUTURE_SLACK_MS = 5 * 60_000;

/**
 * Whether a session belongs to the night `localDate` (Security on P7): times that parse, an end in
 * the window (18:00 the day before to 18:00), a start no more than 16 hours before the window opens
 * (a day sleeper's night may start before 18:00), and nothing ending in the future.
 */
export function inWindow(s: HcSleepSession, localDate: string, tz: string, nowMs: number): boolean {
  const start = Date.parse(s.start);
  const end = Date.parse(s.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start) || end > nowMs + FUTURE_SLACK_MS) return false;
  if (wakeDateOf(s.end, s.endOffsetSeconds, tz) !== localDate) return false;
  // The earliest the window can open in any zone: 18:00 the day before at UTC+14
  const opens = Date.parse(`${localDate}T00:00:00Z`) - 6 * HOUR_MS - 14 * HOUR_MS;
  return start >= opens - MAX_NIGHT_MS;
}

/** One app's sessions merged: overlaps and gaps under an hour make one block. */
export interface Block {
  start: number;
  end: number;
  sessions: HcSleepSession[];
}

export function mergeBlocks(sessions: readonly HcSleepSession[]): Block[] {
  const sorted = [...sessions].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const out: Block[] = [];
  for (const s of sorted) {
    const start = Date.parse(s.start);
    const end = Date.parse(s.end);
    if (!(end > start)) continue;
    const last = out[out.length - 1];
    if (last && start - last.end < JOIN_GAP_MS) {
      last.end = Math.max(last.end, end);
      last.sessions.push(s);
    } else out.push({ start, end, sessions: [s] });
  }
  return out;
}

/** The night's app (design §2). */
export function pickOrigin(sessions: readonly HcSleepSession[], aggregateOrigins: readonly string[], pinned: string | null): string | null {
  const theirs = sessions.filter((s) => !isOwnPackage(s.origin) || s.devSample === true);
  const has = (o: string) => theirs.some((s) => s.origin === o);
  if (pinned && has(pinned)) return pinned;
  const fromAggregate = aggregateOrigins.find((o) => has(o));
  if (fromAggregate) return fromAggregate;
  let best: HcSleepSession | null = null;
  for (const s of theirs) if (!best || Date.parse(s.end) - Date.parse(s.start) > Date.parse(best.end) - Date.parse(best.start)) best = s;
  return best?.origin ?? null;
}

/** Minutes asleep in a block: the asleep stages (clipped to their session) when every session is staged, else the span. */
export function asleepOf(block: Block): { ms: number; staged: boolean } {
  const staged = block.sessions.every((s) => s.stages.length > 0);
  if (!staged) return { ms: block.end - block.start, staged: false };
  // Stages never overlap within a session; sessions in one block may overlap, so count each instant once
  const spans = block.sessions
    .flatMap((s) => s.stages.filter((st) => ASLEEP_STAGES.has(st.stage)).map((st) => [Math.max(Date.parse(st.start), Date.parse(s.start)), Math.min(Date.parse(st.end), Date.parse(s.end))]))
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let ms = 0;
  let cur = -Infinity;
  for (const [a, b] of spans) {
    const from = Math.max(a, cur);
    if (b > from) ms += b - from;
    cur = Math.max(cur, b);
  }
  return { ms, staged: true };
}

/**
 * The night for wake-up date `localDate` from the sessions overlapping its window, or null (no
 * night: never a 0 row). `aggregateOrigins`: the apps Health Connect's aggregate reports for the
 * window (its priority order); `pinned`: the user's "Sleep from" app.
 */
export function nightFor(
  localDate: string,
  sessions: readonly HcSleepSession[],
  tz: string,
  aggregateOrigins: readonly string[] = [],
  pinned: string | null = null,
  nowMs: number = Date.now(),
): SleepNightRow | null {
  const inNight = sessions.filter((s) => inWindow(s, localDate, tz, nowMs));
  const origin = pickOrigin(inNight, aggregateOrigins, pinned);
  if (!origin) return null;
  const blocks = mergeBlocks(inNight.filter((s) => s.origin === origin));
  const nap = (b: Block) => {
    const first = b.sessions[0];
    const h = localParts(new Date(b.start).toISOString(), first.startOffsetSeconds, tz).hour;
    return b.end - b.start < NAP_MAX_MS && h >= 9 && h < 18;
  };
  let main: Block | null = null;
  for (const b of blocks) if (!nap(b) && (!main || b.end - b.start > main.end - main.start)) main = b;
  if (!main) return null;
  const span = main.end - main.start;
  if (span < MIN_NIGHT_MS || span > MAX_NIGHT_MS) return null;
  const asleep = asleepOf(main);
  // Staged with under 30 minutes asleep (all awake, say) reads as "0 h": skipped like a short night
  if (asleep.ms < MIN_NIGHT_MS) return null;
  const minutesInBed = Math.min(1440, Math.round(span / 60_000));
  const minutesAsleep = Math.min(minutesInBed, Math.round(asleep.ms / 60_000));
  return { localDate, minutesAsleep, minutesInBed, sleepStart: new Date(main.start).toISOString(), staged: asleep.staged, timeZone: tz };
}

/** The read window for wake-up dates `from`..`to`: from 18:00 the day before `from` to 18:00 on `to`, padded a day either side. */
export function readSpan(from: string, to: string): { startIso: string; endIso: string } {
  return { startIso: new Date(Date.parse(`${from}T00:00:00Z`) - 2 * DAY_MS).toISOString(), endIso: new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS + 18 * HOUR_MS).toISOString() };
}
