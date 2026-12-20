import type { Core } from '@strapi/strapi';

import { PER_USER_UIDS } from '../lib/per-user';

export const PENDING = 'Pending';
export const MEMBER = 'Member';

type Row = { documentId: string; name: string };

const ROLES = [
  {
    name: PENDING,
    description: 'New accounts. No access until an administrator approves them (moves them to Member).',
  },
  {
    name: MEMBER,
    description: 'Approved users. Their own meals, weights, saved meals and days off, and the recipes.',
  },
] as const;

type PermissionRow = {
  action: string;
  subject: string | null;
  properties: Record<string, unknown>;
  conditions: Array<{ name: string; params?: Record<string, unknown> }>;
};

/** A grant on a per-user type, limited to the caller's own entries ("is the owner" on `owner`). */
const owned = (uid: string, action: string): PermissionRow => ({
  action: `${uid}.${action}`,
  subject: null,
  properties: {},
  conditions: [{ name: 'plugin::end-users.is-owner', params: { field: 'owner' } }],
});

/** An unconditioned read of a shared type. */
const read = (uid: string, action: string): PermissionRow => ({
  action: `${uid}.${action}`,
  subject: null,
  properties: {},
  conditions: [],
});

/** A route-level grant (a custom route: no subject, no fields, no conditions). */
const route = (action: string): PermissionRow => ({ action, subject: null, properties: {}, conditions: [] });

/** Settings › Security, sessions (phase 4): any signed-in user, Pending included. */
const SESSION_ROUTES: PermissionRow[] = [
  route('api::me.sessions.list'),
  route('api::me.sessions.revoke'),
  route('api::me.sessions.revokeOthers'),
  // Notices (docs/contracts/notices.md): a maintenance notice matters before approval too
  route('api::notice.notice.list'),
];

/**
 * Pending may ask who it is (GET /api/me), so the app can show the Pending screen, and read the
 * public recipe library. Nothing else: no own content, no profile writes, no estimates. (A signed-in
 * user holds only their own roles' permissions, not Public's, so the recipe reads are granted here too.)
 */
export const pendingPermissions = (): PermissionRow[] => [
  route('api::me.me.find'),
  route('api::me.me.deleteAccount'),
  ...SESSION_ROUTES,
  read('api::recipe.recipe', 'find'),
  read('api::recipe.recipe', 'findOne'),
];

/**
 * The Content API permissions of Member, as code (C2 and C3 add the collections). Each start sets
 * the role to exactly this list.
 */
export const memberPermissions = (): PermissionRow[] => [
  route('api::me.me.find'),
  route('api::me.me.deleteAccount'),
  ...SESSION_ROUTES,
  route('api::me.me.updateProfile'),
  route('api::me.connected-apps.list'),
  route('api::me.connected-apps.setSharing'),
  route('api::me.connected-apps.revoke'),
  route('api::me.connected-apps.setAreas'),
  route('api::me.connected-apps.revokeAll'),
  route('api::me.connected-apps.history'),
  route('api::me.claude-changes.list'),
  route('api::me.claude-changes.undo'),
  // Live gym logging (mcp-live-gym.md §2–§3): the snapshot and the commands, the caller's own only
  route('api::live-session.live.put'),
  route('api::live-session.live.remove'),
  route('api::live-session.live.pending'),
  route('api::live-session.live.result'),
  route('api::me.me.patchProfile'),
  // The food profile (food-profile.md §4): the caller's own row only; 404 while it's off
  route('api::food-profile.food-profile.find'),
  route('api::food-profile.food-profile.patch'),
  route('api::food-profile.food-profile.remove'),
  // export.md §1: the user's own export (the app's end-user JWT only; a web session is refused by its guard)
  route('api::data-export.data-export.create'),
  // gym.md "Imported sessions" (#955): the bulk import of the user's own sessions
  route('api::workout-session.workout-session.importSessions'),
  ...PER_USER_UIDS.flatMap((uid) =>
    (['find', 'findOne', 'create', 'update'] as const).map((action) => owned(uid, action))
  ),
  // Photo capture (docs/contracts/photo.md); each controller works on the caller's own data only
  route('api::photo.photo.estimate'),
  route('api::photo.photo.scale'),
  route('api::photo.photo.createMeal'),
  route('api::photo.photo.thumbnail'),
  // Barcode lookup (docs/contracts/foods-barcode.md); counted per caller, nothing of theirs stored
  route('api::food-lookup.food-lookup.lookup'),
  // Recipe import from a link (recipe-import.md §5); counted per caller, nothing stored
  route('api::recipe-import.recipe-import.import'),
  // Developer options: the model and tokens of the user's own estimate (spec §8.8)
  route('api::meal-entry.estimate-info.find'),
  read('api::recipe.recipe', 'find'),
  read('api::recipe.recipe', 'findOne'),
];

/**
 * What a caller without a token may do: read the shared recipe library (generic seed content),
 * so recipe responses can be cached once for everyone (rest-cache). Nothing per-user, ever.
 */
export const publicPermissions = (): PermissionRow[] => [
  read('api::recipe.recipe', 'find'),
  read('api::recipe.recipe', 'findOne'),
];

/**
 * Adds `wanted` to the plugin's built-in Public role where missing. Only adds: the Public role's
 * other rows are the plugin's and an administrator's.
 */
async function ensurePublicGrants(strapi: Core.Strapi, wanted: PermissionRow[]): Promise<void> {
  const publicRole = (await strapi.db
    .query('plugin::end-users.role')
    .findOne({ where: { type: 'public' }, select: ['documentId'] })) as { documentId: string } | null;
  if (!publicRole) return;
  const roleService = strapi.plugin('end-users').service('role');
  const role = (await roleService.get(publicRole.documentId)) as { revision: number; permissions: Stored[] };
  const have = new Set(role.permissions.map((p) => keyOf(normalise(p))));
  const create = wanted.filter((p) => !have.has(keyOf(p)));
  if (create.length === 0) return;
  await roleService.update(publicRole.documentId, { revision: role.revision, permissions: { create, update: [], delete: [] } });
}

const findRole = async (strapi: Core.Strapi, name: string): Promise<Row | null> =>
  (await strapi.db.query('plugin::end-users.role').findOne({ where: { name } })) as Row | null;

/**
 * Makes sure the Pending and Member roles exist, that Pending is the role every new account gets,
 * and that Pending has no permissions and Member has exactly `memberPermissions()`. Safe to run on
 * every start: it only writes what differs. Uses the end-users `role` and `settings` services.
 */
export async function ensureRoles(strapi: Core.Strapi): Promise<{ pending: string; member: string }> {
  const plugin = strapi.plugin('end-users');
  const roleService = plugin.service('role');

  const ids: Record<string, string> = {};
  for (const { name, description } of ROLES) {
    let role = await findRole(strapi, name);
    if (!role) {
      try {
        role = (await roleService.create({ name, description, permissions: [] })) as Row;
      } catch (error) {
        // Another instance created it first (unique name)
        role = await findRole(strapi, name);
        if (!role) throw error;
      }
    }
    ids[name] = role.documentId;
  }

  await syncPermissions(strapi, ids[PENDING], pendingPermissions());
  await syncPermissions(strapi, ids[MEMBER], memberPermissions());

  await ensurePublicGrants(strapi, publicPermissions());

  const settings = plugin.service('settings');
  const current = await settings.get();
  const defaults: string[] = current.signUp.defaultRoles;
  if (defaults.length !== 1 || defaults[0] !== ids[PENDING]) {
    await settings.set({ signUp: { defaultRoles: [ids[PENDING]] } });
  }

  return { pending: ids[PENDING], member: ids[MEMBER] };
}

type Permission = ReturnType<typeof memberPermissions>[number];
type Stored = Permission & { documentId: string };

const keyOf = (p: Permission): string =>
  JSON.stringify([p.action, p.subject ?? null, p.properties ?? {}, p.conditions ?? []]);

/** Sets the role's permissions to `wanted`: deletes what is not wanted, creates what is missing. */
async function syncPermissions(strapi: Core.Strapi, roleDocumentId: string, wanted: Permission[]): Promise<void> {
  const roleService = strapi.plugin('end-users').service('role');
  const role = (await roleService.get(roleDocumentId)) as { revision: number; permissions: Stored[] };

  const wantedKeys = new Set(wanted.map(keyOf));
  const storedKeys = new Set(role.permissions.map((p) => keyOf(normalise(p))));

  const del = role.permissions.filter((p) => !wantedKeys.has(keyOf(normalise(p)))).map((p) => p.documentId);
  const create = wanted.filter((p) => !storedKeys.has(keyOf(p)));
  if (del.length === 0 && create.length === 0) return;

  await roleService.update(roleDocumentId, {
    revision: role.revision,
    permissions: { create, update: [], delete: del },
  });
}

/** A stored row in the shape `memberPermissions()` writes, so the two compare equal. */
const normalise = (p: Stored): Permission => ({
  action: p.action,
  subject: p.subject ?? null,
  properties: Object.fromEntries(
    Object.entries(p.properties ?? {}).filter(([, v]) => v !== null && v !== undefined)
  ),
  conditions: (p.conditions ?? []).map((c) => (c.params && Object.keys(c.params).length ? c : { name: c.name })),
});
