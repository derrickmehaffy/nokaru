/**
 * Saving an ad-hoc workout (docs/contracts/activity.md §1): the finished draft becomes an
 * `activity-sessions` create, queued in the outbox like every per-user entry (offline-first).
 */
import { localDateOf } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { movingMs, type ActivityDraft } from './timer';
import type { PauseIso } from './schema';

export type Feel = 'easy' | 'ok' | 'hard';
/** The contract's caps (§1). */
export const MAX_PAUSES = 100;
export const MAX_DISTANCE_M = 1_000_000;
export const MAX_NOTES = 500;

const KM_PER_MI = 1.609344;

/** Typed distance in the profile's unit → metres (1 decimal), or null when empty; refused (NaN) when out of range. */
export function distanceMetres(text: string, units: 'imperial' | 'metric'): number | null {
  const t = text.trim();
  if (t === '' || t === '.') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return Number.NaN;
  const m = Math.round(n * (units === 'imperial' ? KM_PER_MI : 1) * 1000 * 10) / 10;
  return m > 0 && m <= MAX_DISTANCE_M ? m : Number.NaN;
}

/**
 * The create payload for a finished draft. Pauses: clipped to the window, zero-length ones dropped
 * (the contract wants `from` strictly before `to`), at most 100. `movingSeconds` is the moving time
 * rounded, never above the span.
 */
export function activityPayload(
  d: ActivityDraft,
  extras: { distanceM: number | null; feel: Feel | null; notes: string },
  tz: string,
): Record<string, unknown> {
  if (d.endedAt == null) throw new Error('activityPayload: the workout is still running');
  const startedAt = new Date(d.startedAt);
  const endedAt = new Date(Math.max(d.endedAt, d.startedAt + 1000));
  const pauses: PauseIso[] = d.pauses
    .map((p) => ({ from: Math.max(p.from, d.startedAt), to: Math.min(p.to ?? d.endedAt!, endedAt.getTime()) }))
    .filter((p) => p.to > p.from)
    .slice(0, MAX_PAUSES)
    .map((p) => ({ from: new Date(p.from).toISOString(), to: new Date(p.to).toISOString() }));
  const span = Math.ceil((endedAt.getTime() - startedAt.getTime()) / 1000);
  const notes = extras.notes.trim().slice(0, MAX_NOTES);
  return {
    localDate: localDateOf(startedAt, tz),
    type: d.type,
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    movingSeconds: Math.min(span, Math.round(movingMs(d, d.endedAt) / 1000)),
    pauses,
    distanceM: extras.distanceM,
    feel: extras.feel,
    notes: notes || null,
    source: 'nokaru',
    hcRecordId: null,
    hcOrigin: null,
    enrichment: null,
    timeZone: tz,
  };
}

/** Saves the finished workout. Wired to the outbox once `ActivitySessionInput` is in @nokaru/shared. */
export async function saveActivity(_db: Db, _d: ActivityDraft, _extras: { distanceText: string; feel: Feel | null; notes: string }): Promise<void> {
  throw new Error('saveActivity: waiting on the shared ActivitySessionInput (activity.md)');
}
