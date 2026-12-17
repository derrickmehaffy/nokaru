/**
 * A MOCK of `/api/training-plans` (docs/contracts/training-plans.md, #830), kept in this browser's localStorage per
 * signed-in user. It follows the same rules the server will:
 * - the body is validated with TrainingPlanInput, and errors come back as ApiError with issues;
 * - clientId is unique (a duplicate is a 409), writes bump `revision`, delete is a tombstone;
 * - at most MAX_PLANS live plans (400 `too_many_plans`);
 * - at most one active plan: activating one deactivates the others in the same step.
 *
 * To switch to the real server, replace the bodies of these four functions with `api()` calls;
 * nothing that imports them changes. Plans are synthetic test data on this machine only.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../api';
import { useMe, useSession, uuid } from '../store';
import { MAX_PLANS, REVISION_FIELDS, TrainingPlanInput, type TrainingPlan } from './contract';

const keyFor = (userId: string) => `nokaru.web.mock.training-plans.${userId}`;
const latency = () => new Promise((ok) => setTimeout(ok, 120));

function load(userId: string): TrainingPlan[] {
  try {
    return JSON.parse(localStorage.getItem(keyFor(userId)) ?? '[]') as TrainingPlan[];
  } catch {
    return [];
  }
}
function save(userId: string, plans: TrainingPlan[]) {
  localStorage.setItem(keyFor(userId), JSON.stringify(plans));
}

function check(input: unknown, partial = false): TrainingPlanInput {
  const res = partial ? (TrainingPlanInput as unknown as { safeParse: (v: unknown) => { success: boolean; data?: unknown; error?: { issues: { path: PropertyKey[]; message: string }[] } } }).safeParse(input) : TrainingPlanInput.safeParse(input);
  if (!res.success) {
    throw new ApiError('Invalid input', 400, null, (res.error?.issues ?? []).map((i) => ({ path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)) as (string | number)[], message: i.message })));
  }
  return res.data as TrainingPlanInput;
}

export async function listPlans(userId: string): Promise<TrainingPlan[]> {
  await latency();
  return load(userId).filter((p) => !p.deletedAt);
}

export async function createPlan(userId: string, input: Omit<TrainingPlanInput, 'clientId'> & { clientId?: string }): Promise<TrainingPlan> {
  await latency();
  const data = check({ ...input, clientId: input.clientId ?? uuid() });
  const all = load(userId);
  if (all.some((p) => p.clientId === data.clientId)) throw new ApiError('Conflict', 409);
  if (all.filter((p) => !p.deletedAt).length >= MAX_PLANS) throw new ApiError(`At most ${MAX_PLANS} plans`, 400, 'too_many_plans');
  const now = new Date().toISOString();
  const row: TrainingPlan = { ...data, documentId: `plan_${uuid().slice(0, 12)}`, updatedAt: now, deletedAt: null, revision: 1 };
  const next = all.map((p) => (data.active && p.active && !p.deletedAt ? { ...p, active: false, updatedAt: now } : p));
  save(userId, [...next, row]);
  return row;
}

export async function updatePlan(userId: string, documentId: string, patch: Partial<TrainingPlanInput>): Promise<TrainingPlan> {
  await latency();
  const all = load(userId);
  const cur = all.find((p) => p.documentId === documentId && !p.deletedAt);
  if (!cur) throw new ApiError('Not Found', 404);
  const { clientId: _ignored, ...rest } = patch;
  const merged = check({ ...stripServer(cur), ...rest });
  const now = new Date().toISOString();
  // #830 §3: only weeks, days, lighterWeeks and weekSets bump the revision, compared after validation.
  const before = stripServer(cur);
  const contentChanged = REVISION_FIELDS.some((k) => JSON.stringify(before[k]) !== JSON.stringify(merged[k]));
  const row: TrainingPlan = { ...cur, ...merged, updatedAt: now, revision: cur.revision + (contentChanged ? 1 : 0) };
  save(
    userId,
    all.map((p) => (p.documentId === documentId ? row : merged.active && p.active && !p.deletedAt ? { ...p, active: false, updatedAt: now } : p)),
  );
  return row;
}

export async function deletePlan(userId: string, documentId: string): Promise<void> {
  await latency();
  const now = new Date().toISOString();
  save(userId, load(userId).map((p) => (p.documentId === documentId ? { ...p, deletedAt: now, active: false, updatedAt: now } : p)));
}

/** Undo after a delete: the same row back, keeping its id and revision (sync.md: `deletedAt: null`). */
export async function restorePlan(userId: string, documentId: string): Promise<TrainingPlan> {
  await latency();
  const all = load(userId);
  const cur = all.find((p) => p.documentId === documentId);
  if (!cur) throw new ApiError('Not Found', 404);
  if (all.filter((p) => !p.deletedAt).length >= MAX_PLANS) throw new ApiError(`At most ${MAX_PLANS} plans`, 400, 'too_many_plans');
  const row: TrainingPlan = { ...cur, deletedAt: null, updatedAt: new Date().toISOString() };
  save(userId, all.map((p) => (p.documentId === documentId ? row : p)));
  return row;
}

function stripServer(p: TrainingPlan): TrainingPlanInput {
  const { documentId: _d, updatedAt: _u, deletedAt: _x, revision: _r, ...input } = p;
  return input;
}

/* ---------- hooks ---------- */

const KEY = ['training-plans'] as const;

export function usePlans() {
  const { signedIn } = useSession();
  const me = useMe().data;
  const userId = me?.user.documentId ?? '';
  return useQuery({ queryKey: [...KEY, userId], queryFn: () => listPlans(userId), enabled: signedIn && Boolean(userId) });
}

export function usePlanWrites() {
  const qc = useQueryClient();
  const userId = useMe().data?.user.documentId ?? '';
  const invalidate = () => qc.invalidateQueries({ queryKey: KEY });
  const create = useMutation({ mutationFn: (input: Omit<TrainingPlanInput, 'clientId'> & { clientId?: string }) => createPlan(userId, input), onSettled: invalidate });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<TrainingPlanInput> }) => updatePlan(userId, id, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<TrainingPlan[]>([...KEY, userId]);
      qc.setQueryData<TrainingPlan[]>([...KEY, userId], (l) => (l ?? []).map((p) => (p.documentId === id ? { ...p, ...patch } : patch.active ? { ...p, active: false } : p)));
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData([...KEY, userId], ctx?.prev),
    onSettled: invalidate,
  });
  const remove = useMutation({ mutationFn: (id: string) => deletePlan(userId, id), onSettled: invalidate });
  const restore = useMutation({ mutationFn: (id: string) => restorePlan(userId, id), onSettled: invalidate });
  return { create, update, remove, restore };
}
