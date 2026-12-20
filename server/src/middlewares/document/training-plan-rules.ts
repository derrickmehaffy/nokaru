import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import { acquireLocalLock, sharedLockInTransaction } from '../../lib/owner-lock';
import { MAX_PLANS, PLAN_CONTENT_FIELDS, planIssues } from '../../shared/gym/plans';

/** The fields the whole-plan rules read (training-plans.md §2). */
const PLAN_RULE_FIELDS = ['source', 'templateId', 'weekdays', ...PLAN_CONTENT_FIELDS] as const;
const listOf = (v: unknown) => (Array.isArray(v) ? v : []);

const PLAN = 'api::training-plan.training-plan';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };
type JoinTable = { name: string; joinColumn: { name: string }; inverseJoinColumn: { name: string } };
type Stored = { id: number; deletedAt: string | Date | null; active: boolean | null; revision: number | null; owner?: { id: number } | null } & Record<string, unknown>;

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * A value as canonical JSON (training-plans.md §3 `revision`): object keys sorted, and an absent
 * optional field the same as `null` or empty (`note`, `startWeight`, `byWeek`, `weekdays`).
 */
export function canonical(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as object).sort()) {
        const inner = norm((v as Record<string, unknown>)[key]);
        if (inner === null || inner === undefined || (Array.isArray(inner) && inner.length === 0)) continue;
        out[key] = inner;
      }
      return out;
    }
    return v ?? null;
  };
  const n = norm(value);
  return JSON.stringify(n === undefined || (Array.isArray(n) && n.length === 0) ? null : n);
}

/** Whether `data` changes the plan's content (§3): a content field sent, differing from the stored one. */
export const contentChanged = (stored: Record<string, unknown>, data: Record<string, unknown>): boolean =>
  PLAN_CONTENT_FIELDS.some((key) => key in data && canonical(data[key]) !== canonical(stored[key]));

/**
 * Document Service middleware for training plans (training-plans.md §3). Every create and update runs
 * under the owner's lock, in one transaction, so its checks and its write are one step on every
 * instance (lib/owner-lock.ts, SEC-064):
 * - **`revision`** is the server's: 1 on a create, +1 on an update that changes the content
 *   (`weeks`, `days`, `lighterWeeks`, `weekSets`, compared as canonical JSON); anything a client
 *   sent is replaced;
 * - **tombstones are inactive:** an update that sets `deletedAt`, or leaves a tombstoned plan
 *   tombstoned, stores `active: false`;
 * - **at most {@link MAX_PLANS} live plans:** a create, or a restore (`deletedAt: null` on a
 *   tombstoned plan), past that is 400 `too_many_plans`;
 * - **one active plan:** a write that leaves its plan live and active sets `active: false` on the
 *   owner's other live active plans in one UPDATE that moves their `updatedAt`, so every device pulls
 *   the change (as the default gym, document/gym-default.ts).
 * A write whose owner can't be found is refused (fail closed, Security on #766).
 */
export const trainingPlanRulesMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== PLAN || (context.action !== 'create' && context.action !== 'update')) return next();
    const data = context.params.data;
    if (!data) return next();
    const isCreate = context.action === 'create';

    let ownerId: number | null;
    let stored: Stored | null = null;
    if (isCreate) {
      const set = (data.owner as { set?: Array<{ documentId?: string }> } | undefined)?.set?.[0]?.documentId;
      const user = set ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId: set }, select: ['id'] })) as { id: number } | null) : null;
      ownerId = user?.id ?? null;
    } else {
      if (!context.params.documentId) return next();
      stored = (await strapi.db.query(PLAN).findOne({
        where: { documentId: context.params.documentId },
        select: ['id', 'deletedAt', 'active', 'revision', ...PLAN_CONTENT_FIELDS],
        populate: { owner: { select: ['id'] } },
      })) as Stored | null;
      if (!stored) return next();
      ownerId = stored.owner?.id ?? null;
    }
    if (ownerId === null) throw new errors.ValidationError('A training plan needs its owner', { code: 'owner_required' });

    const owner = ownerId;
    const key = `${PLAN}:${owner}`;
    const release = await acquireLocalLock(key);
    try {
      return await strapi.db.transaction(async ({ trx, onCommit, onRollback }: { trx: never; onCommit(cb: () => void): void; onRollback(cb: () => void): void }) => {
        await sharedLockInTransaction(strapi, trx, key);
        onCommit(release);
        onRollback(release);
        // Read again under the lock: a parallel write may have landed since
        if (!isCreate) {
          stored = (await strapi.db.query(PLAN).findOne({
            where: { documentId: context.params.documentId },
            select: ['id', 'deletedAt', 'active', 'revision', ...PLAN_RULE_FIELDS],
          })) as Stored | null;
          if (!stored) return next();
          // The whole-plan rules again, on the row as read under the lock (QA 3 on #838): validate-input
          // checks the merged plan before the lock, so two parallel one-field PUTs (templateId, then
          // source) could each pass there and together store a plan neither would pass alone. A tombstone
          // always goes through, whatever the stored plan holds
          const merged = { ...stored, ...data } as Record<string, unknown>;
          const issues = planIssues({
            ...merged,
            source: String(merged.source ?? ''),
            templateId: (merged.templateId as string | null | undefined) ?? null,
            days: listOf(merged.days),
            lighterWeeks: listOf(merged.lighterWeeks),
            weekSets: listOf(merged.weekSets),
          } as never);
          if (issues.length > 0 && !present(data.deletedAt)) throw new errors.ValidationError('Invalid input', { issues: issues.map((i) => ({ ...i, code: 'custom' })) });
        }

        // revision: the server's, whatever was sent
        if (isCreate) data.revision = 1;
        else if (contentChanged(stored!, data)) data.revision = Number(stored!.revision ?? 1) + 1;
        else delete data.revision;

        // Live after this write? A create is live unless it arrives tombstoned; an update keeps the
        // stored state unless it sends deletedAt
        const wasLive = isCreate ? false : !present(stored!.deletedAt);
        const live = 'deletedAt' in data ? !present(data.deletedAt) : isCreate ? true : wasLive;
        if (!live) data.active = false;
        const activeAfter = live && (data.active === true || (data.active === undefined && !isCreate && stored!.active === true));

        const meta = strapi.db.metadata.get(PLAN);
        const { joinTable } = meta.attributes.owner as unknown as { joinTable: JoinTable };
        const owned = (q: { select(c: string): { from(t: string): { where(c: string, v: number): unknown } } }) =>
          q.select(joinTable.joinColumn.name).from(joinTable.name).where(joinTable.inverseJoinColumn.name, owner);

        // The cap: a write that adds a live plan (a create, or a restore)
        if (live && !wasLive) {
          const row = (await strapi.db.connection(meta.tableName).transacting(trx).whereIn('id', owned as never).whereNull('deleted_at').count({ live: '*' }).first()) as
            | { live: number | string }
            | undefined;
          if (Number(row?.live ?? 0) >= MAX_PLANS) {
            const message = `At most ${MAX_PLANS} plans`;
            throw new errors.ValidationError(message, { code: 'too_many_plans', issues: [{ path: ['deletedAt'], message, code: 'custom' }] });
          }
        }

        const result = (await next()) as { documentId?: string } | null;
        if (result?.documentId && activeAfter) {
          await strapi.db
            .connection(meta.tableName)
            .transacting(trx)
            .whereIn('id', owned as never)
            .whereNot('document_id', result.documentId)
            .whereNull('deleted_at')
            .where('active', true)
            .update({ active: false, updated_at: new Date() });
        }
        return result;
      });
    } catch (error) {
      release();
      throw error;
    }
  };
