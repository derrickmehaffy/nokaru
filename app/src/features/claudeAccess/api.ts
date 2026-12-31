/**
 * Connected apps (docs/contracts/connected-apps.md): the Claude connector's grants and the
 * "share my data with connected apps" consent. Member only. The answers never carry a token,
 * code or hash, and the app parses only the fields it shows: nothing else can reach the screen.
 */
import { z } from 'zod';
import { isPlanLift, PushupRungSchema } from '@nokaru/shared';

import { ApiError, apiFetch } from '@/api/client';

import { serverHasLiveCommands, serverHasMcpRecipes, serverHasMcpWater, serverHasClaudeFoodChanges, serverHasFoodProfileConnector, serverHasGoalConnector, serverHasBreakWrites, serverHasPastSetChanges, serverHasPushupRung } from '@/features/appConfig/appConfig';
import { parseAreaTable, parseLevels, type AreaRow, type Levels, type Preset } from './areas';

/** The __DEV__-only demo (devDemo.ts): required only in development, so release bundles drop it. */
const demo: typeof import('./devDemo') | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('./devDemo') as typeof import('./devDemo'))
  : null;
const inDemo = () => !!demo && demo.isClaudeDemoOn();

const ConnectedAppSchema = z.object({
  id: z.string().min(1),
  clientHost: z.string().min(1).max(253),
  verified: z.boolean(),
  scopes: z.array(z.string()),
  includeHealthConnect: z.boolean(),
  connectedAt: z.string(),
  lastUsedAt: z.string().nullable(),
  // The levels in effect (M7). Optional, so a server from before M7 still lists its apps.
  areas: z.unknown().optional(),
  // One connector (mcp-one-connector.md §3): which connector the grant is for, and a gym grant's
  // cutoff. `ceiling` is still answered for 1.8 apps; this app never reads it.
  connector: z.enum(['main', 'gym']).optional().catch(undefined),
  stopsAt: z.string().max(40).nullable().optional().catch(null),
});
type ConnectedAppWire = z.infer<typeof ConnectedAppSchema>;
export type ConnectedApp = Omit<ConnectedAppWire, 'areas' | 'connector' | 'stopsAt'> & {
  areas: Levels | null;
  connector: 'main' | 'gym';
  stopsAt: string | null;
};

/**
 * The opt-in areas this app asks for: My foods always; Food preferences and Weight goal (health
 * areas, never in a preset) only while the server announces them (`foodProfileConnector`,
 * mcp-food-profile.md §1; `goalConnector`, mcp-set-goal.md §1).
 */
export const optInAreas = (): string =>
  ['foods', ...(serverHasFoodProfileConnector() ? ['food_profile'] : []), ...(serverHasGoalConnector() ? ['goal'] : [])].join(',');

const ListSchema = z.object({ sharing: z.boolean(), apps: z.array(z.unknown()), areaTable: z.unknown().optional() });

export interface ConnectedApps {
  sharing: boolean;
  apps: ConnectedApp[];
  /** The server's area table (§3 "The wire"), or null on a server from before the one connector: no controls then. */
  areaTable: AreaRow[] | null;
}

/** GET /api/me/connected-apps: live grants, most recently used first. A malformed app is dropped. */
export async function fetchConnectedApps(): Promise<ConnectedApps> {
  if (demo && inDemo()) return demo.demoFetch();
  // `include=foods` (mcp-food-tools.md §1): this app caps every preset at the area's presetHighest, so
  // the server may list the foods area to it (a shipped app's "Read only" would raise it); Food
  // preferences only while the server offers it (mcp-food-profile.md §1)
  const body = await apiFetch(`/api/me/connected-apps?include=${optInAreas()}`, { schema: ListSchema });
  const apps: ConnectedApp[] = [];
  for (const a of body.apps) {
    const r = ConnectedAppSchema.safeParse(a);
    if (r.success) {
      const { areas, connector, stopsAt, ...rest } = r.data;
      apps.push({ ...rest, areas: areas === undefined ? null : parseLevels(areas), connector: connector ?? 'main', stopsAt: stopsAt ?? null });
    }
  }
  return { sharing: body.sharing, apps, areaTable: parseAreaTable(body.areaTable) };
}

/** PUT /api/me/mcp-sharing. Off revokes every grant and token at once (contract). */
export async function setSharing(enabled: boolean): Promise<{ sharing: boolean; revoked: number }> {
  if (demo && inDemo()) return demo.demoSetSharing(enabled);
  return apiFetch('/api/me/mcp-sharing', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
    schema: z.object({ sharing: z.boolean(), revoked: z.number().int().nonnegative() }),
  });
}

/** DELETE /api/me/connected-apps/:id: that app only; the others keep working. */
export async function disconnectApp(id: string): Promise<void> {
  if (demo && inDemo()) return demo.demoDisconnect(id);
  await apiFetch(`/api/me/connected-apps/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** POST /api/me/connected-apps/revoke-all: every grant and token. */
export async function disconnectAll(): Promise<{ revoked: number }> {
  if (demo && inDemo()) return demo.demoDisconnectAll();
  return apiFetch('/api/me/connected-apps/revoke-all', {
    method: 'POST',
    schema: z.object({ revoked: z.number().int().nonnegative() }),
  });
}

export type AccessResult =
  | { ok: true; areas: Levels }
  /** A Gym raise without the Gym line shown (the app always shows it, so this means a bug or an old copy). */
  | { ok: false; reason: 'gym_line_required' }
  /** An area or level the server doesn't take: nothing changed. */
  | { ok: false; reason: 'invalid_areas' }
  | { ok: false; reason: 'too_many_tries' };

/**
 * PATCH /api/me/connected-apps/:id { areas?, preset?, gymLineShown? } (mcp-one-connector.md §3):
 * `areas` is a merge, so only the areas that change are sent; all of them apply or none. Any Gym
 * raise carries `gymLineShown: true`, sent only after the screen has shown Gym's line. No step-up.
 */
export async function setAccess(id: string, body: { areas?: Levels; preset?: Preset; gymLineShown?: true }): Promise<AccessResult> {
  if (demo && inDemo()) return demo.demoSetAccess(id, body);
  try {
    // `include=foods`: the server takes a change to the foods area only from an app that asked (mcp-food-tools.md §1)
    const res = await apiFetch(`/api/me/connected-apps/${encodeURIComponent(id)}?include=${optInAreas()}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
      schema: z.object({ areas: z.unknown() }).passthrough(),
    });
    return { ok: true, areas: parseLevels(res.areas) };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.code === 'gym_line_required') return { ok: false, reason: 'gym_line_required' };
      if (e.code === 'invalid_areas') return { ok: false, reason: 'invalid_areas' };
      if (e.status === 429) return { ok: false, reason: 'too_many_tries' };
    }
    throw e;
  }
}

// --- Access history (mcp-one-connector.md §3) ----------------------------------------------------

const HistorySchema = z.object({
  at: z.string(),
  area: z.string().min(1).max(64),
  from: z.enum(['none', 'read', 'write']),
  to: z.enum(['none', 'read', 'write']),
  // 'app', 'migration' or 'cutoff'; anything newer reads as a plain change
  reason: z.string().max(32),
});
export type AccessChange = z.infer<typeof HistorySchema>;
const HistoryPage = z.object({ history: z.array(z.unknown()), nextBefore: z.union([z.string(), z.number()]).transform(String).nullable() });
/** The server's page size. */
export const HISTORY_PAGE = 50;

/** GET /api/me/connected-apps/:id/access-history?before=: newest first, ids and levels only. A malformed row is dropped. */
export async function fetchAccessHistory(id: string, before?: string): Promise<{ history: AccessChange[]; nextBefore: string | null }> {
  if (demo && inDemo()) return demo.demoHistory(id, before);
  const q = new URLSearchParams({ limit: String(HISTORY_PAGE), ...(before ? { before } : {}) });
  const body = await apiFetch(`/api/me/connected-apps/${encodeURIComponent(id)}/access-history?${q.toString()}`, { schema: HistoryPage });
  const history: AccessChange[] = [];
  for (const h of body.history) {
    const r = HistorySchema.safeParse(h);
    if (r.success) history.push(r.data);
  }
  return { history, nextBefore: body.nextBefore };
}

// --- Changes by Claude (spec §6 requirements 20 and 22) ------------------------------------------

const ChangeSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  at: z.string(),
  tool: z.string(),
  // 'gym': a voice-logged gym command (mcp-live-gym.md §8a), only when the app asks (?include=gym)
  // 'recipe': the user's own recipe, added, edited or deleted by Claude (mcp-recipes.md §4), only with ?include=recipes
  // 'water': a drink logged by log_water (mcp-write.md req. 22), only when the app asks (?include=water)
  // 'pushup_rung': the push-up surface set by Claude (profile.md pushupRung), only with ?include=pushup_rung
  // 'workout_set': a past session's set added, changed or removed (mcp-past-sets.md §4), only with ?include=workout_sets
  // 'saved_meal' / 'my_food': a usual or leftover, or a My food, changed by Claude (mcp-food-tools.md §5), only with ?include=saved_meals,my_foods
  // 'food_profile': one food-question answer changed by Claude (mcp-food-profile.md §4), only with ?include=food_profile
  // 'goal': the weight goal changed by Claude (mcp-set-goal.md §4), only with ?include=goal
  // 'pause': a planned break Claude added, ended or cancelled (mcp-plan-break.md §4), only with ?include=pauses
  type: z.enum(['meal', 'weight', 'day_off', 'gym', 'recipe', 'water', 'pushup_rung', 'workout_set', 'saved_meal', 'my_food', 'food_profile', 'goal', 'pause']),
  documentId: z.string().nullable(),
  clientId: z.string().nullable(),
  byClient: z.string().max(255).nullable(),
  undoable: z.boolean(),
  undoneAt: z.string().nullable(),
  /** Gym items only: the command's last status (null once purged unsettled). No numbers, no exercise. */
  live: z
    .object({ sessionClientId: z.string().nullable().optional(), status: z.enum(['pending', 'applied', 'refused']).nullable() })
    .nullable()
    .optional(),
  /**
   * Push-up surface items only (#704): the rung before Claude's change and the one it set. Rung ids,
   * no numbers. A value the app doesn't know reads as absent (the row isn't dropped).
   */
  pushupRung: z
    .object({ from: PushupRungSchema.nullable(), to: PushupRungSchema })
    .nullable()
    .optional()
    .catch(undefined),
  /**
   * Past-set items only (mcp-past-sets.md §4): what was done to which set. Ids only, no numbers:
   * `exerciseId` the stored set's own (the slot, or an added lift's id), `setIndex` the set's own
   * after an add or update and its old one for a remove. Null on rows from before the server kept it
   * (the row then reads as a generic past-workout change); a malformed value reads as null too.
   */
  pastSet: z
    .object({ action: z.enum(['add', 'update', 'remove']), exerciseId: z.string().min(1).max(64), setIndex: z.number().int().min(0).max(59), warmup: z.boolean() })
    .nullable()
    .optional()
    .catch(null),
  /**
   * Past-lift items only (mcp-past-sets.md §7c): a lift changed or added on a past session. Lift ids
   * only, never a number; each is re-checked here as a Nokaru lift (isPlanLift) and reads as null
   * when it isn't (stored ids are user text). `pastSet` is null on these rows; an older app shows
   * them as a past-workout change. A malformed value reads as null.
   */
  pastLift: z
    .object({
      action: z.enum(['change', 'add']),
      from: z.string().max(64).nullable().transform((v) => (v != null && isPlanLift(v) ? v : null)),
      to: z.string().max(64).nullable().transform((v) => (v != null && isPlanLift(v) ? v : null)),
    })
    .nullable()
    .optional()
    .catch(null),
  /** Food-preferences items only (mcp-food-profile.md §4): the question's key, never the answer. */
  foodProfile: z.object({ question: z.string().min(1).max(40) }).nullable().optional().catch(null),
  /** Break items only (mcp-plan-break.md §4): the action and the break's dates after it. Dates only. */
  pause: z
    .object({ action: z.enum(['add', 'end', 'cancel']), fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
    .nullable()
    .optional()
    .catch(null),
});
export type ClaudeChange = z.infer<typeof ChangeSchema>;
/** The server's page size cap (requirement 22). */
export const CHANGES_PAGE = 50;

/** The answer (server, #129 at 99e6d00): `{ changes, nextBefore }`, nextBefore null after the last page. */
const ChangesPage = z.object({ changes: z.array(z.unknown()), nextBefore: z.union([z.string(), z.number()]).transform(String).nullable() });

/** GET /api/me/claude-changes?before=: newest first, 50 a page. No entry text or numbers: the app looks those up locally. */
export async function fetchClaudeChanges(before?: string): Promise<{ changes: ClaudeChange[]; nextBefore: string | null }> {
  if (demo && inDemo()) return demo.demoChanges(before);
  // Gym items only when the server takes live commands (§8a), recipe changes only when it writes
  // recipes (mcp-recipes.md §4), water only when its connector logs water (req. 22): an older server
  // never sees a name it would refuse (400)
  const include = [
    ...(serverHasLiveCommands() ? ['gym'] : []),
    ...(serverHasMcpRecipes() ? ['recipes'] : []),
    ...(serverHasMcpWater() ? ['water'] : []),
    // The push-up surface Claude set (profile.md pushupRung): only asked for while the server has it
    ...(serverHasPushupRung() ? ['pushup_rung'] : []),
    // Past-session set edits (mcp-past-sets.md §4): only while the server lists and undoes them
    ...(serverHasPastSetChanges() ? ['workout_sets'] : []),
    // Usuals and My foods changed by Claude (mcp-food-tools.md §5): only while the server lists them
    ...(serverHasClaudeFoodChanges() ? ['saved_meals', 'my_foods'] : []),
    // Food-question answers Claude changed (mcp-food-profile.md §4): only while the server offers the area
    ...(serverHasFoodProfileConnector() ? ['food_profile'] : []),
    // Weight-goal changes Claude made (mcp-set-goal.md §4): only while the server offers the area
    ...(serverHasGoalConnector() ? ['goal'] : []),
    // Breaks Claude planned (mcp-plan-break.md §4): only while the server announces breakWrites
    ...(serverHasBreakWrites() ? ['pauses'] : []),
  ].join(',');
  const q = new URLSearchParams({ limit: String(CHANGES_PAGE), ...(before ? { before } : {}), ...(include ? { include } : {}) });
  const body = await apiFetch(`/api/me/claude-changes?${q.toString()}`, { schema: ChangesPage });
  const changes: ClaudeChange[] = [];
  for (const c of body.changes) {
    const r = ChangeSchema.safeParse(c);
    if (r.success) changes.push(r.data);
  }
  return { changes, nextBefore: body.nextBefore };
}

export type UndoResult = 'undone' | 'changed_since' | 'already' | 'gone' | 'leftover_expired' | 'saved_meals_full' | 'foods_full' | 'break_overlap' | 'breaks_full' | 'break_too_far_back';

/**
 * POST /api/me/claude-changes/:id/undo: 200 undone; 409 changed_since (edited since); 409
 * leftover_expired (a leftover's log_usual after its expiresAt, mcp-food-tools.md §5); 409
 * already_undone; 400 too_many_saved_meals / too_many_foods (undoing a delete with the cap full);
 * 404 (no such change, or its entry is gone).
 */
export async function undoClaudeChange(id: string): Promise<UndoResult> {
  if (demo && inDemo()) return demo.demoUndo(id);
  try {
    await apiFetch(`/api/me/claude-changes/${encodeURIComponent(id)}/undo`, { method: 'POST' });
    return 'undone';
  } catch (e) {
    if (e instanceof ApiError && e.code === 'changed_since') return 'changed_since';
    if (e instanceof ApiError && e.code === 'leftover_expired') return 'leftover_expired';
    if (e instanceof ApiError && e.code === 'too_many_saved_meals') return 'saved_meals_full';
    if (e instanceof ApiError && e.code === 'too_many_foods') return 'foods_full';
    // A break's Undo the rules would now refuse (mcp-plan-break.md §4), each said plainly
    if (e instanceof ApiError && e.code === 'pause_overlap') return 'break_overlap';
    if (e instanceof ApiError && e.code === 'too_many_pauses') return 'breaks_full';
    if (e instanceof ApiError && e.code === 'pause_too_far_back') return 'break_too_far_back';
    if (e instanceof ApiError && e.status === 409) return 'already';
    if (e instanceof ApiError && e.status === 404) return 'gone';
    throw e;
  }
}
