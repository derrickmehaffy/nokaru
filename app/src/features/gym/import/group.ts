/**
 * Rows → sessions (#955): grouped by the file's session, each lift's sets in the file's order, held
 * to the shared limits (reps 0–50, weight ≤ 2000, MAX_SETS a session), with what was skipped
 * counted for the review. Each session's clientId is derived from (source, its key, the account),
 * so the same file imported twice makes the same ids and adds nothing. Pure.
 */
import { MAX_SETS } from '@nokaru/shared';

import { isoWithOffset } from '@/data/clock';
import type { ImportRow, ImportSource } from './formats';

export const MAX_FILE_BYTES = 5 * 1024 * 1024; // Security's cap (#955 pre-check)
export const MAX_ROWS = 50_000;
export const MAX_SESSIONS = 3_000;
/** The server's window for an import (gym.md "Imported sessions", #1041): 2010-01-01 to today + 2 days. */
export const IMPORT_EARLIEST = new Date(2010, 0, 1).getTime();
export const IMPORT_AHEAD_MS = 2 * 86_400_000;

export interface ImportSet {
  warmup: boolean;
  tag: 'drop' | 'failure' | null;
  weight: number;
  unit: 'kg' | 'lb';
  reps: number;
  rpe: number | null;
}

export interface ImportSession {
  clientId: string;
  localDate: string;
  startedAt: string;
  endedAt: string;
  title: string;
  source: ImportSource;
  /** Each lift by its name in the file, in first-seen order. */
  lifts: { name: string; sets: ImportSet[] }[];
}

export interface Grouped {
  sessions: ImportSession[];
  skipped: { cardio: number; overLimits: number; noDate: number; outOfRange: number };
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** A file's local date-time ("2025-03-04 18:02:00", "5 Mar 2025, 07:10", an ISO string) → epoch ms in this phone's zone. */
export function parseLocal(raw: string): number | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)).getTime();
  m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})$/.exec(s);
  if (m && MONTHS[m[2]!.toLowerCase()] !== undefined) return new Date(+m[3]!, MONTHS[m[2]!.toLowerCase()]!, +m[1]!, +m[4]!, +m[5]!).getTime();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

const localDateOf = (ms: number) => isoWithOffset(ms).slice(0, 10);

/** FNV-1a, 32 bits, from a seed. */
function fnv(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A v4-shaped UUID derived from `text` (the same text, the same id). */
export function stableClientId(text: string): string {
  const hex = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x7f4a7c15].map((s) => fnv(text, s).toString(16).padStart(8, '0')).join('');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Groups `rows` into sessions. `unit`: Strong's unit, which its file doesn't say (the user picks);
 * Hevy's rows carry their own. `account`: in the id, so another account on the phone imports its own.
 */
export function groupRows(rows: readonly ImportRow[], source: ImportSource, unit: 'kg' | 'lb', account: string, now = Date.now()): Grouped {
  const skipped = { cardio: 0, overLimits: 0, noDate: 0, outOfRange: 0 };
  const byKey = new Map<string, { rows: ImportRow[]; start: number }>();
  for (const r of rows) {
    if (r.cardio) {
      skipped.cardio++;
      continue;
    }
    const start = parseLocal(r.start);
    if (start === null) {
      skipped.noDate++;
      continue;
    }
    // Outside the server's window: counted, never sent (it would refuse the batch)
    if (start < IMPORT_EARLIEST || start > now + IMPORT_AHEAD_MS) {
      skipped.outOfRange++;
      continue;
    }
    const g = byKey.get(r.sessionKey) ?? { rows: [], start };
    g.rows.push(r);
    byKey.set(r.sessionKey, g);
  }
  const sessions: ImportSession[] = [];
  for (const [key, g] of byKey) {
    const first = g.rows[0]!;
    const endMs = (first.end && parseLocal(first.end)) || (first.durationMin ? g.start + first.durationMin * 60_000 : g.start + 60 * 60_000);
    const lifts: ImportSession['lifts'] = [];
    let count = 0;
    for (const r of g.rows) {
      const reps = r.reps === null ? null : Math.round(r.reps);
      const weight = r.weight ?? 0;
      if (reps === null || reps < 0 || reps > 50 || weight < 0 || weight > 2000 || count >= MAX_SETS) {
        skipped.overLimits++;
        continue;
      }
      let lift = lifts.find((l) => l.name === r.exercise);
      if (!lift) {
        lift = { name: r.exercise, sets: [] };
        lifts.push(lift);
      }
      lift.sets.push({ warmup: r.warmup, tag: r.warmup ? null : r.tag, weight, unit: r.unit ?? unit, reps, rpe: r.rpe });
      count++;
    }
    if (!lifts.length) continue;
    sessions.push({
      clientId: stableClientId(`${source}\u0000${key}\u0000${account}`),
      localDate: localDateOf(g.start),
      startedAt: isoWithOffset(g.start),
      endedAt: isoWithOffset(Math.max(endMs, g.start)),
      title: first.title,
      source,
      lifts,
    });
  }
  sessions.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return { sessions, skipped };
}
