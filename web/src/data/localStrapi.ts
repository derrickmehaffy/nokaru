/**
 * Reads a signed-in user's own data from a LOCAL Strapi, through the Vite dev proxy (/api on the
 * same origin, so no CORS change). Never production: vite.config.ts refuses any target that isn't
 * localhost, and this module only ever calls relative /api paths.
 *
 * Auth is the app's Bearer flow (auth-endpoints.md): sign in with email and password, take the
 * `set-auth-token` header, keep it in memory only (never localStorage), send it as Bearer.
 * The real web app would use an HttpOnly cookie instead (docs/server-proposal.md).
 */
import { dailyWeighIns } from '@nokaru/shared/trend';
import { computeTargets, type TargetInput } from '@nokaru/shared/targets';
import { localToday } from './dates';
import type { Dataset, Meal, StepsDay, WaterDay, WeighIn, Workout } from './types';

export class LocalAuthError extends Error {}

let token: string | null = null;

export async function signIn(email: string, password: string): Promise<void> {
  if (!/@example\.test$/i.test(email.trim())) {
    // The prototype only signs in to throwaway local accounts.
    throw new LocalAuthError('Use an @example.test account on your local server.');
  }
  const res = await fetch('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    body: JSON.stringify({ email: email.trim(), password }),
  });
  if (res.status === 401 || res.status === 403) throw new LocalAuthError('That email and password didn’t match an approved account.');
  if (!res.ok) throw new LocalAuthError(`The local server answered ${res.status}. Is Strapi running on the proxied port?`);
  const body = (await res.json().catch(() => ({}))) as { twoFactorRedirect?: boolean };
  if (body.twoFactorRedirect) throw new LocalAuthError('This account has two-step sign-in on; the prototype doesn’t do that step yet.');
  const t = res.headers.get('set-auth-token');
  if (!t) throw new LocalAuthError('Signed in, but the server sent no token header.');
  token = t;
}

export function signOutLocal(): void {
  token = null;
}

async function get<T>(path: string): Promise<T> {
  if (!token) throw new LocalAuthError('Not signed in.');
  const res = await fetch(path, { headers: { authorization: `Bearer ${token}` }, credentials: 'omit' });
  if (res.status === 401) throw new LocalAuthError('Your local session ended. Sign in again.');
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return (await res.json()) as T;
}

type Row = Record<string, unknown> & { documentId: string; updatedAt: string; deletedAt?: string | null };

/** Every row of one per-user type, by the keyset pull in sync.md. */
async function pullAll(type: string): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: { t: string; id: string } | null = null;
  for (let page = 0; page < 100; page++) {
    const q = new URLSearchParams({
      'sort[0]': 'updatedAt:asc',
      'sort[1]': 'documentId:asc',
      'pagination[start]': '0',
      'pagination[limit]': '200',
      'pagination[withCount]': 'false',
    });
    if (cursor) {
      q.set('filters[$or][0][updatedAt][$gt]', cursor.t);
      q.set('filters[$or][1][$and][0][updatedAt][$eq]', cursor.t);
      q.set('filters[$or][1][$and][1][documentId][$gt]', cursor.id);
    }
    const { data } = await get<{ data: Row[] }>(`/api/${type}?${q}`);
    out.push(...data);
    if (data.length < 200) break;
    const last = data[data.length - 1];
    cursor = { t: last.updatedAt, id: last.documentId };
  }
  return out.filter((r) => !r.deletedAt);
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

export async function loadLocal(): Promise<Dataset> {
  const [me, mealRows, weightRows, stepRows, waterRows, workoutRows, offRows, gymRows] = await Promise.all([
    get<{ user?: Record<string, unknown>; profile?: Record<string, unknown> | null }>('/api/me'),
    pullAll('meal-entries'),
    pullAll('weight-entries'),
    pullAll('daily-steps'),
    pullAll('water-entries'),
    pullAll('workout-sessions'),
    pullAll('day-offs'),
    pullAll('gyms').catch(() => [] as Row[]),
  ]);
  const gymNames = new Map(gymRows.map((g) => [g.documentId, str(g.name, 'Your gym')]));

  const meals: Meal[] = mealRows.map((r) => ({
    id: r.documentId,
    localDate: str(r.localDate),
    eatenAt: str(r.eatenAt),
    slot: (['breakfast', 'lunch', 'dinner', 'snack'].includes(str(r.slot)) ? r.slot : 'snack') as Meal['slot'],
    description: str(r.description),
    items: Array.isArray(r.items) ? (r.items as Meal['items']) : [],
    calories: num(r.calories),
    proteinG: num(r.proteinG),
    source: (str(r.source, 'ai') as Meal['source']),
    edited: Boolean(r.calorieOverride ?? r.edited ?? false),
  }));

  const weighIns: WeighIn[] = dailyWeighIns(
    weightRows.map((r) => ({
      id: r.documentId,
      localDate: str(r.localDate),
      measuredAt: str(r.measuredAt),
      weightKg: num(r.weightKg),
      source: (str(r.source, 'manual') as WeighIn['source']),
      manual: r.source !== 'health_connect',
    })),
  );

  // Steps: one row per day; duplicates are merged by keeping the larger count (sync.md).
  const stepsByDay = new Map<string, StepsDay>();
  for (const r of stepRows) {
    const d = str(r.localDate);
    const s: StepsDay = { localDate: d, steps: num(r.steps), source: (str(r.source, 'manual') as StepsDay['source']) };
    const held = stepsByDay.get(d);
    if (!held || s.steps > held.steps) stepsByDay.set(d, s);
  }

  const waterByDay = new Map<string, WaterDay>();
  for (const r of waterRows) {
    const d = str(r.localDate);
    const held = waterByDay.get(d) ?? { localDate: d, totalMl: 0, drinks: 0 };
    waterByDay.set(d, { localDate: d, totalMl: held.totalMl + num(r.amountMl), drinks: held.drinks + 1 });
  }

  const CARDIO_LABEL: Record<string, string> = { warmup: 'Warm-up', finisher: 'Finisher', incline_walk: 'Incline walk' };
  const workouts: Workout[] = workoutRows.map((r) => ({
    id: r.documentId,
    localDate: str(r.localDate),
    startedAt: str(r.startedAt),
    endedAt: (r.endedAt as string | null) ?? null,
    sequenceNo: num(r.sequenceNo, 1),
    planWeek: num(r.planWeek, 1),
    gymName: gymNames.get(str(r.gymId)) ?? 'Your gym',
    sets: Array.isArray(r.sets) ? (r.sets as Workout['sets']) : [],
    cardio: (Array.isArray(r.cardio) ? (r.cardio as { kind?: string; minutes?: number; inclinePct?: number | null }[]) : []).map((c) => ({
      kind: c.kind === 'warmup' ? 'warmup' : 'finisher',
      // The server stores no machine name; only an incline walk says more than its kind.
      equipment: c.kind === 'incline_walk' ? `${CARDIO_LABEL.incline_walk}${typeof c.inclinePct === 'number' ? ` at ${c.inclinePct}%` : ''}` : '',
      minutes: num(c.minutes),
    })),
    effort: typeof r.effort === 'number' ? r.effort : null,
    notes: (r.notes as string | null) ?? null,
    deletedAt: null,
  }));

  // GET /api/me answers { user, role, profile } (profile.md); profile is null before setup.
  const user = me.user ?? {};
  const profile = me.profile ?? {};
  // Targets as the app works them out: the manual override if set, else computeTargets (targets-v2.md).
  const latestKg = weighIns.length ? weighIns[weighIns.length - 1].weightKg : num(profile.startWeightKg, 0);
  let computed: { calories: number; proteinG: number } | null = null;
  try {
    if (profile.birthDate && profile.heightCm && latestKg) computed = computeTargets({ ...(profile as object), weightKg: latestKg } as unknown as TargetInput);
  } catch {
    computed = null;
  }

  return {
    origin: { kind: 'local', url: 'local Strapi (proxied)' },
    today: localToday(),
    profile: {
      displayName: str(user.name, str(user.email, 'You')),
      email: str(user.email),
      units: profile.units === 'imperial' ? 'lb' : 'kg',
      timeZone: str(profile.timezone, 'UTC'),
    },
    targets: {
      calories: num(profile.calorieTarget, computed?.calories ?? 1800),
      proteinG: num(profile.proteinTargetG, computed?.proteinG ?? 100),
      steps: num(profile.stepsTarget, num(profile.stepRampCap, 8000)),
      // The app's default water goal is 64 fl oz (water.md).
      waterMl: num(profile.waterGoalMl, 1893),
      goalWeightKg: num(profile.goalWeightKg, 0),
    },
    meals,
    weighIns,
    steps: [...stepsByDay.values()].sort((a, b) => a.localDate.localeCompare(b.localDate)),
    water: [...waterByDay.values()].sort((a, b) => a.localDate.localeCompare(b.localDate)),
    workouts: workouts.sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    daysOff: offRows.map((r) => ({ localDate: str(r.localDate) })),
  };
}
