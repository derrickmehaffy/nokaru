/**
 * Quick readiness check: our own questions (docs/research/library/parq-in-app.md,
 * "Option C: final text"), built on the ACSM 2015 pre-participation screening
 * logic. It is not the PAR-Q+ and never uses its wording.
 *
 * Stored on the device only (kv `gym.readiness`): the tier, the date, whether a
 * doctor-first tier was confirmed as checked, and the note flags needed to
 * re-render the result. The raw answers are never stored.
 */
import { useSyncExternalStore } from 'react';
import Storage from 'expo-sqlite/kv-store';

import type { CopyKey } from './copy';

export const READINESS_KEY = 'gym.readiness';
export const STOP_SIGNS_SEEN_KEY = 'gym.stopSignsSeen';

export type QuestionId = 'symptoms' | 'disease' | 'active' | 'joint' | 'other';

/** In this order (the research doc fixes it). */
export const questions: { id: QuestionId; key: CopyKey }[] = [
  { id: 'symptoms', key: 'ready.q.symptoms' },
  { id: 'disease', key: 'ready.q.disease' },
  { id: 'active', key: 'ready.q.active' },
  { id: 'joint', key: 'ready.q.joint' },
  { id: 'other', key: 'ready.q.other' },
];

export type Answers = Record<QuestionId, boolean>;

export type ReadinessTier = 'start' | 'caution' | 'refer' | 'hold';

export interface ReadinessNotes {
  /** Known disease but already active: show `ready.result.start.disease.note`. */
  disease: boolean;
  /** Joint/injury on top of a refer result: also show the caution advice. */
  joint: boolean;
}

export interface ReadinessResult {
  tier: ReadinessTier;
  notes: ReadinessNotes;
}

/**
 * The tier mapping, highest tier wins:
 *  - symptoms → hold
 *  - disease and not active → refer; other → refer
 *  - disease and active → start, with the disease note
 *  - joint → caution, added on top of any non-hold result
 *  - otherwise start. `active` alone never blocks.
 */
export function assessReadiness(a: Answers): ReadinessResult {
  if (a.symptoms) return { tier: 'hold', notes: { disease: false, joint: false } };
  const refer = (a.disease && !a.active) || a.other;
  if (refer) return { tier: 'refer', notes: { disease: false, joint: a.joint } };
  return {
    tier: a.joint ? 'caution' : 'start',
    notes: { disease: a.disease && a.active, joint: false },
  };
}

export interface Readiness {
  tier: ReadinessTier;
  /** Local date (YYYY-MM-DD) the check was taken. */
  date: string;
  /** For refer/hold: the user said they've checked with a doctor. */
  cleared: boolean;
  notes: ReadinessNotes;
}

const listeners = new Set<() => void>();
let cache: Readiness | null | undefined;

const TIERS: ReadinessTier[] = ['start', 'caution', 'refer', 'hold'];

function read(): Readiness | null {
  if (cache !== undefined) return cache;
  try {
    const raw = Storage.getItemSync(READINESS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Readiness) : null;
    cache = parsed && TIERS.includes(parsed.tier) && typeof parsed.date === 'string' ? parsed : null;
  } catch {
    cache = null;
  }
  return cache;
}

export function getReadiness(): Readiness | null {
  return read();
}

export function setReadiness(value: Readiness | null): void {
  cache = value;
  try {
    if (value) {
      const { tier, date, cleared, notes } = value;
      Storage.setItemSync(READINESS_KEY, JSON.stringify({ tier, date, cleared, notes }));
    } else Storage.removeItemSync(READINESS_KEY);
  } catch {
    // keep the in-memory value
  }
  listeners.forEach((l) => l());
}

/** Test hook: forget the in-memory copy so the next read hits storage. */
export function resetReadinessCache(): void {
  cache = undefined;
}

/** May the user start the gym plan? */
export function isCleared(r: Readiness | null): boolean {
  if (!r) return false;
  return r.tier === 'start' || r.tier === 'caution' || r.cleared;
}

/**
 * The readiness result says start light, so a new gym session never pre-fills an increase
 * (PM: "a pain or stop-sign day never prefills an increase"). This is the only pain signal the
 * app stores: the caution tier (a sore joint or an injury), the joint note on a refer result, and
 * a hold result someone went on with after checking with a doctor (its symptoms question asks
 * about chest discomfort and the like). The stop signs are information only (just
 * `gym.stopSignsSeen` is kept), and no set, session or check-in records pain or soreness.
 */
export function holdsIncrease(r: Readiness | null): boolean {
  if (!r) return false;
  return r.tier === 'caution' || r.tier === 'hold' || r.notes?.joint === true;
}

/** A year (12 months) since the check: offer `ready.recheck`. */
export function needsRecheck(r: Readiness | null, today: string): boolean {
  if (!r) return false;
  const [y, m, d] = r.date.split('-').map(Number);
  if (!y || !m || !d) return true;
  const due = `${y + 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return today >= due;
}

/** Days after the answers that hold increases before Move offers a recheck. */
export const HOLD_RECHECK_DAYS = 14;

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD; pure date arithmetic, no zone). */
function daysBetween(from: string, to: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

/**
 * The answers that hold increases (holdsIncrease) are 14 or more days old by the profile's date
 * (`today` from profileToday): Move offers "Recheck how you feel". Only while the plan is open
 * (isCleared): a held result that blocks the plan has its own screen and never gets this. A
 * recheck stores new answers dated today, so a clear one lifts the hold and a held one restarts
 * the clock.
 */
export function holdRecheckDue(r: Readiness | null, today: string): boolean {
  if (!r || !isCleared(r) || !holdsIncrease(r)) return false;
  const days = daysBetween(r.date, today);
  // An unreadable date: offer the recheck, as needsRecheck does.
  return Number.isNaN(days) || days >= HOLD_RECHECK_DAYS;
}

/**
 * The device's calendar date. Daily steps and the dev seeds only (steps use the phone's days, PM
 * ruling); the gym's dates use the profile's zone (profileToday in profileDate.ts).
 */
export function localToday(now = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function useReadiness(): Readiness | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    read,
  );
}

/** The full stop-signs list is shown once; after that the compact row and sheet are enough. */
export function stopSignsSeen(): boolean {
  try {
    return Storage.getItemSync(STOP_SIGNS_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markStopSignsSeen(): void {
  try {
    Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  } catch {
    // ignore
  }
}
