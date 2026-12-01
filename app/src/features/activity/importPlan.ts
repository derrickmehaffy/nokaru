/**
 * What to do with each exercise session another app wrote to Health Connect (docs/contracts/
 * activity.md §3). Pure, so every rule is pinned by tests; import.ts carries the plan out.
 *
 * For each record, in order:
 *  1. Nokaru's own records are never imported.
 *  2. Already a live row with this `hcRecordId`:
 *     - a Nokaru workout holds it (merged before): nothing to do;
 *     - an import row holds it: merge it into an overlapping Nokaru workout if one has appeared
 *       since (the import row is tombstoned first), else nothing to do.
 *  3. A deleted row held it (the user removed it, or a merge replaced it): never brought back.
 *  4. It overlaps a Nokaru workout by more than half of the shorter of the two: it merges into
 *     that workout (sets `hcRecordId`, `hcOrigin` and `enrichment`) and never gets a row. Each
 *     workout takes at most one record, the one overlapping it most; any other record overlapping
 *     a Nokaru workout that way is the same activity from another app and gets no row either.
 *  5. It overlaps a gym session by more than half of the shorter: it belongs to that gym day
 *     (a band's "strength training", a finisher). No row; the gym day reads its own numbers.
 *  6. It overlaps another imported workout (stored, or created earlier in this pass) the same
 *     way: the same activity recorded by two apps. No second row.
 *  7. Otherwise a new `health_connect` row, unless it's longer than 24 h, starts before 2010 or in
 *     the future, or its day already holds the 50 workouts the server keeps.
 */
import { MAX_ACTIVITY_SESSIONS_PER_DAY } from '@nokaru/shared';
import type { HcExercise } from '@/features/health/hc';
import type { ActivitySessionRow, PauseIso } from './schema';
import type { ActivityType } from './timer';

export const OWN_PACKAGE = 'app.nokaru';
const MAX_SPAN_MS = 86_400_000;
const EARLIEST_MS = Date.parse('2010-01-01T00:00:00Z');
const MAX_PAUSES = 100;

/** Health Connect ExerciseType (library 4.1.3 constants) → Nokaru's types; anything else is `other`. */
const TYPE_OF: Record<number, ActivityType> = {
  79: 'walk',
  56: 'run',
  57: 'run', // treadmill
  8: 'ride',
  9: 'ride', // stationary
  37: 'hike',
  25: 'elliptical',
  53: 'row',
  54: 'row', // machine
  73: 'swim', // open water
  74: 'swim', // pool
  83: 'yoga',
};
export const activityTypeOf = (exerciseType: number): ActivityType => TYPE_OF[exerciseType] ?? 'other';

export interface Window {
  start: number;
  end: number;
}
const span = (w: Window) => w.end - w.start;
export const overlapMs = (a: Window, b: Window) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
/** The merge rule: they overlap by more than half of the shorter one. */
export const mergesInto = (a: Window, b: Window) => overlapMs(a, b) * 2 > Math.min(span(a), span(b));

const windowOfRow = (r: Pick<ActivitySessionRow, 'startedAt' | 'endedAt'>): Window => ({ start: Date.parse(r.startedAt), end: Date.parse(r.endedAt) });
export const windowOfRecord = (r: HcExercise): Window => ({ start: Date.parse(r.startTime), end: Date.parse(r.endTime) });

export type ImportAction =
  | { kind: 'create'; record: HcExercise; localDate: string }
  /** Merge into a Nokaru workout; `tombstone`: an import row holding the record that goes first. */
  | { kind: 'merge'; record: HcExercise; targetClientId: string; tombstone: string | null };

export interface PlanInput {
  records: readonly HcExercise[];
  /** Every local activity row, deleted ones included. */
  rows: readonly Pick<ActivitySessionRow, 'clientId' | 'source' | 'hcRecordId' | 'startedAt' | 'endedAt' | 'deletedAt' | 'localDate'>[];
  /** Gym sessions' windows (finished or not; an open one runs to `now`). */
  gym: readonly Window[];
  now: number;
  /** The phone's local day for an instant. */
  localDateOf: (ms: number) => string;
}

/** The order records are kept in when several are one activity: earliest start, then app, then id (#347). */
const byKeep = (a: HcExercise, b: HcExercise) =>
  Date.parse(a.startTime) - Date.parse(b.startTime) || (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function planImport({ records: given, rows, gym, now, localDateOf }: PlanInput): ImportAction[] {
  // Deterministic: a re-run or a second phone keeps the same record of one activity
  const records = [...given].sort(byKeep);
  const live = rows.filter((r) => r.deletedAt == null);
  const heldBy = new Map<string, (typeof rows)[number]>();
  for (const r of live) if (r.hcRecordId) heldBy.set(r.hcRecordId, r);
  const deletedIds = new Set(rows.filter((r) => r.deletedAt != null && r.hcRecordId).map((r) => r.hcRecordId!));
  const perDay = new Map<string, number>();
  for (const r of live) perDay.set(r.localDate, (perDay.get(r.localDate) ?? 0) + 1);

  // Step 4 candidates: Nokaru workouts holding no record yet, each taking the record overlapping it most
  const open = live.filter((r) => r.source === 'nokaru' && !r.hcRecordId);
  const best = new Map<string, { record: HcExercise; overlap: number }>();
  for (const record of records) {
    if (record.origin === OWN_PACKAGE || record.origin.startsWith(`${OWN_PACKAGE}.`)) continue;
    const holder = heldBy.get(record.id);
    if (holder && holder.source === 'nokaru') continue;
    const w = windowOfRecord(record);
    for (const target of open) {
      const tw = windowOfRow(target);
      if (!mergesInto(w, tw)) continue;
      const o = overlapMs(w, tw);
      const cur = best.get(target.clientId);
      if (!cur || o > cur.overlap) best.set(target.clientId, { record, overlap: o });
    }
  }
  const nokaruWindows = live.filter((r) => r.source === 'nokaru').map(windowOfRow);
  const importWindows = live.filter((r) => r.source === 'health_connect').map(windowOfRow);
  const mergeOf = new Map<string, string>(); // record id → target clientId
  for (const [clientId, { record }] of best) if (!mergeOf.has(record.id)) mergeOf.set(record.id, clientId);

  const out: ImportAction[] = [];
  for (const record of records) {
    if (record.origin === OWN_PACKAGE || record.origin.startsWith(`${OWN_PACKAGE}.`)) continue;
    const holder = heldBy.get(record.id);
    if (holder?.source === 'nokaru') continue;
    const target = mergeOf.get(record.id);
    if (target) {
      out.push({ kind: 'merge', record, targetClientId: target, tombstone: holder ? holder.clientId : null });
      continue;
    }
    if (holder || deletedIds.has(record.id)) continue;
    const w = windowOfRecord(record);
    if (nokaruWindows.some((n) => mergesInto(w, n))) continue;
    if (gym.some((g) => mergesInto(w, g))) continue;
    if (importWindows.some((n) => mergesInto(w, n))) continue;
    if (span(w) > MAX_SPAN_MS || w.start < EARLIEST_MS || w.end > now) continue;
    const localDate = localDateOf(w.start);
    const n = perDay.get(localDate) ?? 0;
    if (n >= MAX_ACTIVITY_SESSIONS_PER_DAY) continue;
    perDay.set(localDate, n + 1);
    importWindows.push(w);
    heldBy.set(record.id, { clientId: '', source: 'health_connect', hcRecordId: record.id, startedAt: '', endedAt: '', deletedAt: null, localDate });
    out.push({ kind: 'create', record, localDate });
  }
  return out;
}

/** An import's pauses (its paused segments), clipped to the record, merged, at most 100. */
export function importPauses(record: HcExercise): PauseIso[] {
  const w = windowOfRecord(record);
  const parts = record.paused
    .map((p) => ({ start: Math.max(Date.parse(p.startTime), w.start), end: Math.min(Date.parse(p.endTime), w.end) }))
    .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start)
    .sort((a, b) => a.start - b.start);
  const merged: Window[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && p.start <= last.end) last.end = Math.max(last.end, p.end);
    else merged.push({ ...p });
  }
  return merged.slice(0, MAX_PAUSES).map((p) => ({ from: new Date(p.start).toISOString(), to: new Date(p.end).toISOString() }));
}

/** The span less the paused time, in whole seconds (never above the span rounded up). */
export function importMovingSeconds(record: HcExercise, pauses: readonly PauseIso[]): number {
  const w = windowOfRecord(record);
  const paused = pauses.reduce((t, p) => t + (Date.parse(p.to) - Date.parse(p.from)), 0);
  return Math.max(0, Math.min(Math.ceil(span(w) / 1000), Math.round((span(w) - paused) / 1000)));
}
