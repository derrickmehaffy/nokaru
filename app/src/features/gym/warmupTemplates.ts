/**
 * Saved warm-ups per lift (docs/contracts/warmup-templates.md, #976): the ramp the user warms up
 * with on one lift, as shares of the working weight and reps, synced per user. This module reads
 * and writes them; the gym day's warm-up menu saves and removes them, and warmupSync applies them.
 *
 * - Only while the server announces `warmupTemplates` (§3): before that nothing is saved, read or
 *   synced, and the gym day keeps today's warm-up.
 * - Per lift as done (the variant's exerciseId), and only an external-load plan lift
 *   (`isWarmupTemplateLift`, §1): the app ramps by weight only for those.
 * - One live row per lift (§2): saving again updates its `sets`; removing tombstones it.
 * - A stored row is used only once the shared schema accepts its `sets` (a newer client's shape is
 *   ignored, never applied half-read).
 * - No free text: lift ids and small numbers only.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { isWarmupTemplateLift, MAX_WARMUP_TEMPLATES, WarmupSets, type WarmupSet } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { useLive } from '@/data/live';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { serverHasWarmupTemplates, useAppConfig } from '@/features/appConfig/appConfig';
import { warmupTemplates, type WarmupTemplateRow } from './warmupTemplatesSchema';

export type { WarmupTemplateRow } from './warmupTemplatesSchema';
export type { WarmupSet };

/** Thrown by saveWarmupTemplate at MAX_WARMUP_TEMPLATES live rows (the server's 400 `too_many_warmup_templates`). */
export class TooManyWarmupTemplates extends Error {
  constructor() {
    super('too_many_warmup_templates');
    this.name = 'TooManyWarmupTemplates';
  }
}

/** A lift's saved warm-up, as the gym day uses it. */
export interface WarmupTemplate {
  clientId: string;
  exerciseId: string;
  sets: WarmupSet[];
}

const liveRows = (db: Db): WarmupTemplateRow[] =>
  db.select().from(warmupTemplates).where(isNull(warmupTemplates.deletedAt)).orderBy(asc(warmupTemplates.exerciseId)).all();

const rowFor = (db: Db, exerciseId: string): WarmupTemplateRow | undefined =>
  db
    .select()
    .from(warmupTemplates)
    .where(and(eq(warmupTemplates.exerciseId, exerciseId), isNull(warmupTemplates.deletedAt)))
    .get();

/** A stored row as a template, or null when it can't be used: a lift that can't hold one, or `sets` the shared schema refuses. */
export function templateOf(row: WarmupTemplateRow): WarmupTemplate | null {
  if (!isWarmupTemplateLift(row.exerciseId)) return null;
  const sets = WarmupSets.safeParse(row.sets);
  return sets.success ? { clientId: row.clientId, exerciseId: row.exerciseId, sets: sets.data } : null;
}

/** A lift's saved warm-up, or null (none, unusable, or the server doesn't announce `warmupTemplates`). */
export function warmupTemplateFor(db: Db, exerciseId: string): WarmupTemplate | null {
  if (!serverHasWarmupTemplates()) return null;
  const row = rowFor(db, exerciseId);
  return row ? templateOf(row) : null;
}

/** Whether "Save as my warm-up" may be offered for this lift now. */
export const canSaveWarmupTemplate = (exerciseId: string): boolean => serverHasWarmupTemplates() && isWarmupTemplateLift(exerciseId);

/**
 * Saves `sets` as the lift's warm-up: a create, or an update of its live row's `sets` (one per lift,
 * §2). Throws TooManyWarmupTemplates at the cap, and ApiError('invalid') when the input check
 * refuses it (a lift that can't hold one, sets out of range or not rising) or the server doesn't
 * announce templates. Nothing is written then.
 */
export function saveWarmupTemplate(db: Db, exerciseId: string, sets: WarmupSet[]): WarmupTemplate {
  if (!serverHasWarmupTemplates()) throw new ApiError('invalid', { message: 'Warm-up templates are off' });
  const existing = rowFor(db, exerciseId);
  if (existing) {
    const payload = { sets };
    const issues = validateInput('warmup_templates', payload, 'update');
    if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid warmup_templates update', issues });
    db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'warmup_templates', clientId: existing.clientId, op: 'update', payload }));
  } else {
    if (liveRows(db).length >= MAX_WARMUP_TEMPLATES) throw new TooManyWarmupTemplates();
    const clientId = newClientId();
    const payload = { exerciseId, sets };
    const issues = validateInput('warmup_templates', { ...payload, clientId }, 'create');
    if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid warmup_templates create', issues });
    db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'warmup_templates', clientId, op: 'create', payload }));
  }
  emitEnqueued();
  return templateOf(rowFor(db, exerciseId)!)!;
}

/**
 * "Use the standard warm-up": tombstones the lift's template. Returns whether there was one. Only
 * while the server announces `warmupTemplates`, as saving (QA 2 on #1185): off, nothing is queued.
 */
export function removeWarmupTemplate(db: Db, exerciseId: string): boolean {
  if (!serverHasWarmupTemplates()) return false;
  const row = rowFor(db, exerciseId);
  if (!row) return false;
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'warmup_templates', clientId: row.clientId, op: 'delete', payload: {} }));
  emitEnqueued();
  return true;
}

/** Every usable template by lift, now (empty without `warmupTemplates`): the gym day reads it at open and after its own save or removal. */
export function warmupTemplatesMap(db: Db): ReadonlyMap<string, WarmupTemplate> {
  const out = new Map<string, WarmupTemplate>();
  if (!serverHasWarmupTemplates()) return out;
  for (const row of liveRows(db)) {
    const t = templateOf(row);
    if (t) out.set(t.exerciseId, t);
  }
  return out;
}

/** Every usable template by lift, re-read whenever the table (or the flag) changes. */
export function useWarmupTemplates(db: Db): ReadonlyMap<string, WarmupTemplate> {
  const on = useAppConfig((c) => c.warmupTemplates);
  return useLive(
    () => {
      const out = new Map<string, WarmupTemplate>();
      if (!on) return out;
      for (const row of liveRows(db)) {
        const t = templateOf(row);
        if (t) out.set(t.exerciseId, t);
      }
      return out;
    },
    [db, on],
    ['warmup_templates'],
  );
}
