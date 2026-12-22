/**
 * The import step (#955; gym.md "Imported sessions", #1042): grouped sessions → the bulk endpoint's
 * payloads, sent 100 at a time. Each session's clientId is stable, so a re-run answers `exists` for
 * what already landed: resuming after a stop (offline, the daily cap) is just running it again. The
 * rows reach this phone through the normal pull afterwards, never the outbox.
 */
import { dumbbellBasis, type SetEffort, type WorkoutSet } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Api } from '@/data/sync';

import { exerciseInfo } from '../library';
import type { ImportSession } from './group';
import type { NameChoice } from './match';

export const IMPORT_PATH = '/api/workout-sessions/import';
export const IMPORT_BATCH = 100;
/** A session that starts this close to one already in Nokaru is skipped (the PM's rule). */
export const OVERLAP_MS = 10 * 60_000;

export interface ImportPayload {
  clientId: string;
  localDate: string;
  startedAt: string;
  endedAt: string;
  sequenceNo: 1;
  planWeek: 1;
  gymId: null;
  sets: WorkoutSet[];
  cardio: [];
  notes: null;
  importedFrom: ImportSession['source'];
}

/** RPE → our three words: 9.5 and over is hard, 8 to 9 is OK, 7.5 and under is easy. */
export function effortOfRpe(rpe: number | null): SetEffort | null {
  if (rpe === null || !Number.isFinite(rpe)) return null;
  if (rpe >= 9.5) return 'hard';
  if (rpe >= 8) return 'ok';
  return 'easy';
}

/**
 * The payload for one session, with each file name resolved to our lift (or skipped). A library swap
 * is saved as its slot's set with `swapId`, as the phone saves a swap; a catalogue lift as its own id.
 * null: nothing left to import (every lift skipped or unmatched).
 */
export function toPayload(s: ImportSession, resolve: (name: string) => NameChoice | null, opts: { dumbbellPairs?: boolean } = {}): ImportPayload | null {
  const sets: WorkoutSet[] = [];
  const nextIndex = new Map<string, number>();
  for (const lift of s.lifts) {
    const id = resolve(lift.name);
    if (!id || id === 'skip') continue;
    const info = exerciseInfo(id);
    const exerciseId = info && !info.isMain ? info.slot : id;
    const swapId = info && !info.isMain ? id : null;
    for (const set of lift.sets) {
      const i = nextIndex.get(exerciseId) ?? 0;
      if (i >= 60 || sets.length >= 60) break;
      nextIndex.set(exerciseId, i + 1);
      const effort = set.warmup ? null : effortOfRpe(set.rpe);
      sets.push({
        exerciseId,
        swapId,
        setIndex: i,
        warmup: set.warmup,
        // The file logged both dumbbells (the user said so): Nokaru stores one (gym.md, since 1.9.1)
        weight: opts.dumbbellPairs && dumbbellBasis(id) === 'per_dumbbell' ? Math.round((set.weight / 2) * 100) / 100 : set.weight,
        unit: set.unit,
        reps: set.reps,
        done: true,
        doneAt: null,
        hr: null,
        ...(effort ? { effort } : {}),
        ...(set.tag && !set.warmup ? { tag: set.tag } : {}),
      });
    }
  }
  if (!sets.length) return null;
  return { clientId: s.clientId, localDate: s.localDate, startedAt: s.startedAt, endedAt: s.endedAt, sequenceNo: 1, planWeek: 1, gymId: null, sets, cardio: [], notes: null, importedFrom: s.source };
}

/** Whether `startedAt` is within OVERLAP_MS of any of Nokaru's own sessions' starts. */
export function overlapsNokaru(startedAt: string, nokaruStarts: readonly number[]): boolean {
  const t = Date.parse(startedAt);
  return nokaruStarts.some((n) => Math.abs(n - t) < OVERLAP_MS);
}

export type ImportStop =
  | { kind: 'invalid'; index: number }
  | { kind: 'taken'; index: number }
  | { kind: 'daily_limit'; retryAfterS: number | null }
  | { kind: 'offline' }
  | { kind: 'cancelled' }
  | { kind: 'failed' };

export interface ImportOutcome {
  created: number;
  exists: number;
  /** Sent in batches that landed (restored counts as created for the user). */
  sent: number;
  stop: ImportStop | null;
}

type Result = { clientId: string; status: 'created' | 'exists' | 'restored'; documentId: string };

function stopOf(e: unknown, offset: number): ImportStop {
  if (!(e instanceof ApiError)) return { kind: 'failed' };
  const details = (e.body as { error?: { details?: { index?: unknown; retryAfter?: unknown } } } | undefined)?.error?.details;
  const index = typeof details?.index === 'number' ? offset + details.index : offset;
  if (e.kind === 'offline') return { kind: 'offline' };
  if (e.code === 'import_daily_limit' || e.status === 429) {
    const ra = typeof details?.retryAfter === 'number' ? details.retryAfter : (e.retryAfterS ?? null);
    return { kind: 'daily_limit', retryAfterS: ra };
  }
  if (e.code === 'client_id_taken') return { kind: 'taken', index };
  if (e.kind === 'invalid') return { kind: 'invalid', index };
  return { kind: 'failed' };
}

/**
 * Sends `payloads` in order, IMPORT_BATCH at a time, each batch all or nothing. Stops at the first
 * refusal and says why; `cancelled()` is checked between batches.
 */
export async function sendImport(
  api: Api,
  payloads: readonly ImportPayload[],
  opts: { onProgress?: (done: number, total: number) => void; cancelled?: () => boolean } = {},
): Promise<ImportOutcome> {
  const out: ImportOutcome = { created: 0, exists: 0, sent: 0, stop: null };
  for (let i = 0; i < payloads.length; i += IMPORT_BATCH) {
    if (opts.cancelled?.()) return { ...out, stop: { kind: 'cancelled' } };
    const batch = payloads.slice(i, i + IMPORT_BATCH);
    let results: Result[];
    try {
      const body = await api<{ results?: Result[] }>(IMPORT_PATH, { method: 'POST', body: JSON.stringify({ sessions: batch }) });
      results = Array.isArray(body?.results) ? body.results : [];
    } catch (e) {
      return { ...out, stop: stopOf(e, i) };
    }
    for (const r of results) {
      if (r.status === 'exists') out.exists++;
      else out.created++;
    }
    out.sent += batch.length;
    opts.onProgress?.(out.sent, payloads.length);
  }
  return out;
}
