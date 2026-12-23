/**
 * The phone's plan library (training-plans.md §7 "The phone's plan library", plan-tree.md): the
 * bundled templates to browse, and a plan started from one, unedited (`source: 'template'`, the
 * template's `plan` as bundled). Building and editing plans stay on the web.
 *
 * - `templateId` and a template's metadata are labels only: the server checks every plan's content
 *   the same way, whoever wrote it.
 * - The tree's metadata (`level`, `next`, `notFor`, plan-tree.md §2) arrives with Server's plan-tree
 *   build. Until a template has it, the library is one flat list and nothing about levels shows.
 */
import { MAX_PLANS, PLAN_TEMPLATES, type PlanTemplate } from '@nokaru/shared';

import { ApiError } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { validateInput } from '@/data/inputValidators';
import { emitEnqueued, enqueueInTx } from '@/data/outbox';
import { serverHasTrainingPlans } from '@/features/appConfig/appConfig';

import { planRowsAll, setActivePlan } from './trainingPlans';

export type PlanLevel = 'beginner' | 'intermediate' | 'advanced' | 'any';

/** A template as the library shows it: the metadata read only when the bundle has it. */
export interface LibraryTemplate {
  template: PlanTemplate;
  level: PlanLevel | null;
  next: string[];
  notFor: string | null;
  /** plan-tree.md §2: a plan's week is one pass through its days. */
  daysPerWeek: number;
}

const LEVELS: readonly PlanLevel[] = ['beginner', 'intermediate', 'advanced', 'any'];

function toLibrary(t: PlanTemplate): LibraryTemplate {
  const meta = t as PlanTemplate & { level?: unknown; next?: unknown; notFor?: unknown };
  const level = LEVELS.includes(meta.level as PlanLevel) ? (meta.level as PlanLevel) : null;
  const next = Array.isArray(meta.next) ? meta.next.filter((id): id is string => typeof id === 'string' && PLAN_TEMPLATES.some((x) => x.id === id)) : [];
  const notFor = typeof meta.notFor === 'string' && meta.notFor.trim() !== '' ? meta.notFor : null;
  return { template: t, level, next, notFor, daysPerWeek: t.plan.days.length };
}

/** Every bundled template, in the bundle's order (the built-in plan first). */
export const libraryTemplates = (): LibraryTemplate[] => PLAN_TEMPLATES.map(toLibrary);

export const libraryTemplate = (id: string): LibraryTemplate | null => {
  const t = PLAN_TEMPLATES.find((x) => x.id === id);
  return t ? toLibrary(t) : null;
};

/**
 * The library's sections: by level once the templates carry it (beginner, intermediate, advanced,
 * then the "any" lane), else one section with no heading.
 */
export function librarySections(list: LibraryTemplate[] = libraryTemplates()): { level: PlanLevel | null; templates: LibraryTemplate[] }[] {
  if (!list.some((t) => t.level !== null)) return [{ level: null, templates: list }];
  const out = LEVELS.map((level) => ({ level: level as PlanLevel | null, templates: list.filter((t) => t.level === level) }));
  const unlevelled = list.filter((t) => t.level === null);
  if (unlevelled.length > 0) out.push({ level: null, templates: unlevelled });
  return out.filter((s) => s.templates.length > 0);
}

/** The live plan already started from this template, if any (the newest by name order is fine: one is enough). */
export function planFromTemplate(db: Db, templateId: string): { clientId: string } | null {
  return planRowsAll(db).find((r) => r.source === 'template' && r.templateId === templateId) ?? null;
}

export class TooManyPlans extends Error {}

/** The create a template start sends: the template's plan exactly as bundled. */
export function templatePlanPayload(t: PlanTemplate, active: boolean) {
  const p = t.plan;
  return {
    name: p.name,
    source: 'template' as const,
    templateId: t.id,
    weeks: p.weeks,
    days: p.days,
    weekdays: p.weekdays,
    lighterWeeks: p.lighterWeeks,
    weekSets: p.weekSets,
    // plan-week-values.md §2: the template's lighter-week load (sent only with planWeekReps: sync.ts)
    lighterLoadPct: p.lighterLoadPct ?? null,
    active,
    // The server's: 1 on the local row until the pull brings its own; never sent (sync.ts pushData)
    revision: 1 as const,
  };
}

/**
 * Starts a plan from a template, unedited. Already started from it: that plan (made the one in use
 * when `use`), nothing new written. Otherwise a new plan, in use from the next workout when `use`
 * (the server turns the others off in the same write). Returns the plan's clientId.
 * Throws TooManyPlans at MAX_PLANS, and ApiError('invalid') when the input check refuses it.
 */
export function startFromTemplate(db: Db, templateId: string, use: boolean): string {
  if (!serverHasTrainingPlans()) throw new ApiError('invalid', { message: 'Training plans are off' });
  const t = PLAN_TEMPLATES.find((x) => x.id === templateId);
  if (!t) throw new ApiError('invalid', { message: 'Unknown template' });
  const existing = planFromTemplate(db, templateId);
  if (existing) {
    if (use) setActivePlan(db, existing.clientId);
    return existing.clientId;
  }
  if (planRowsAll(db).length >= MAX_PLANS) throw new TooManyPlans();
  const clientId = newClientId();
  const payload = templatePlanPayload(t, use);
  const issues = validateInput('training_plans', { ...payload, clientId }, 'create');
  if (issues && issues.length > 0) throw new ApiError('invalid', { message: 'Invalid training_plans create', issues });
  db.transaction((tx) => enqueueInTx(tx as unknown as Db, { entity: 'training_plans', clientId, op: 'create', payload }));
  emitEnqueued();
  return clientId;
}
