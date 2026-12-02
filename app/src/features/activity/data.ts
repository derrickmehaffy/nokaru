/**
 * Saving an ad-hoc workout (docs/contracts/activity.md §1): the finished draft becomes an
 * `activity-sessions` create, queued in the outbox like every per-user entry (offline-first).
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { localDateOf, MAX_ACTIVITY_SESSIONS_PER_DAY } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { movingMs, type ActivityDraft } from './timer';
import { activitySessions, type ActivityEnrichment, type ActivitySessionRow, type PauseIso } from './schema';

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
  extras: { distanceM: number | null; distanceSource?: DistanceSource | null; feel: Feel | null; notes: string; enrichment?: ActivityEnrichment | null; effort?: number | null },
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
    // Always with the distance it describes, never alone (activity.md §1a). The outbox leaves it out
    // of the push while the server hasn't announced `gpsDistance` (sync.ts FLAGGED_FIELDS).
    distanceSource: extras.distanceM != null ? (extras.distanceSource ?? null) : null,
    feel: extras.feel,
    // The user's 0–10 rating (session-effort.md); the outbox leaves it out while the server hasn't
    // announced sessionEffort (sync.ts FLAGGED_FIELDS)
    effort: extras.effort ?? null,
    notes: notes || null,
    source: 'nokaru',
    hcRecordId: null,
    hcOrigin: null,
    enrichment: extras.enrichment ?? null,
    timeZone: tz,
  };
}

export type DistanceSource = 'gps' | 'health_connect' | 'typed';

/** GPS totals under this are noise from standing at the start, never a distance worth filling in. */
export const MIN_GPS_FILL_M = 10;

/**
 * The distance the summary fills in, by source (design §Scope): GPS, else Health Connect's for the
 * window (B1's enrichment), else nothing (the user may type one). SEC-067: a Health Connect number is
 * always labelled as one.
 */
export function prefillDistance(d: ActivityDraft, e: ActivityEnrichment | null): { m: number; source: Exclude<DistanceSource, 'typed'> } | null {
  if (d.gps && d.gpsDistanceM != null && d.gpsDistanceM >= MIN_GPS_FILL_M) return { m: Math.min(MAX_DISTANCE_M, d.gpsDistanceM), source: 'gps' };
  if (e?.distanceM != null && e.distanceM > 0) return { m: Math.min(MAX_DISTANCE_M, e.distanceM), source: 'health_connect' };
  return null;
}

/** A filled-in distance as the field shows it: two decimals in the profile's unit. */
export function distanceFieldText(m: number, units: 'imperial' | 'metric'): string {
  return (m / (units === 'imperial' ? KM_PER_MI * 1000 : 1000)).toFixed(2);
}

/**
 * What the summary's distance field saves: the filled-in value and its source while the text is the
 * one filled in (no rounding through the field), otherwise what was typed (source `typed`), or none.
 */
export function chosenDistance(
  text: string,
  prefill: { m: number; source: Exclude<DistanceSource, 'typed'> } | null,
  units: 'imperial' | 'metric',
): { distanceM: number | null; distanceSource: DistanceSource | null } {
  if (prefill && text.trim() === distanceFieldText(prefill.m, units)) return { distanceM: Math.round(prefill.m * 10) / 10, distanceSource: prefill.source };
  const m = distanceMetres(text, units);
  if (m != null && Number.isNaN(m)) throw new BadDistanceError();
  return { distanceM: m, distanceSource: m == null ? null : 'typed' };
}

/** A day already holds the most workouts the server keeps (MAX_ACTIVITY_SESSIONS_PER_DAY). */
export class ActivityDayFullError extends Error {
  constructor() {
    super('too_many_activity_sessions');
  }
}
/** The typed distance isn't a usable number (0, or past 1,000 km). */
export class BadDistanceError extends Error {
  constructor() {
    super('bad_distance');
  }
}

/** The day's live workouts. */
export function activitiesOn(db: Db, localDate: string): ActivitySessionRow[] {
  return db
    .select()
    .from(activitySessions)
    .where(and(eq(activitySessions.localDate, localDate), isNull(activitySessions.deletedAt)))
    .orderBy(asc(activitySessions.startedAt))
    .all();
}

/**
 * Saves the finished workout through the outbox (offline-first). Refuses a 51st on the day
 * (ActivityDayFullError) and an unusable distance (BadDistanceError) before queuing anything.
 */
export async function saveActivity(
  db: Db,
  d: ActivityDraft,
  extras: { distanceText: string; feel: Feel | null; notes: string; enrichment?: ActivityEnrichment | null; effort?: number | null },
  opts: { units?: 'imperial' | 'metric'; tz?: string } = {},
): Promise<string> {
  const profile = useProfile.getState().profile;
  const units = opts.units ?? profile?.units ?? 'imperial';
  const tz = opts.tz ?? profile?.timezone ?? deviceTimeZone();
  const { distanceM, distanceSource } = chosenDistance(extras.distanceText, prefillDistance(d, extras.enrichment ?? null), units);
  const payload = activityPayload(d, { distanceM, distanceSource, feel: extras.feel, notes: extras.notes, enrichment: extras.enrichment, effort: extras.effort }, tz);
  if (activitiesOn(db, payload.localDate as string).length >= MAX_ACTIVITY_SESSIONS_PER_DAY) throw new ActivityDayFullError();
  await enqueue(db, { entity: 'activity_sessions', clientId: d.clientId, op: 'create', payload });
  return d.clientId;
}
