import type { Core } from '@strapi/strapi';

/** Hosts that are this machine. Anything else (Strapi Cloud's Postgres included) is remote. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

type Connection = { client?: string; connection?: { connectionString?: string; host?: string } };

/**
 * Whether the database is on this machine: SQLite, or a Postgres/MySQL whose host (from the
 * connection string when there is one, else `host`) is localhost. Unparseable means remote.
 */
export const isLocalDatabase = (db: Connection | undefined): boolean => {
  if (!db) return false;
  if (db.client === 'sqlite' || db.client === 'better-sqlite3') return true;
  const conn = db.connection ?? {};
  let host = conn.host;
  if (conn.connectionString) {
    try {
      host = new URL(conn.connectionString).hostname;
    } catch {
      return false;
    }
  }
  return host !== undefined && LOCAL_HOSTS.has(host.toLowerCase());
};

export type DevAdminDecision =
  | { seed: true; email: string; password: string }
  | { seed: false; reason: 'not_development' | 'flag_off' | 'remote_database' | 'no_credentials' };

/**
 * The conditions for the dev admin seed, all of them required: `NODE_ENV=development`,
 * `SEED_DEV_ADMIN=true`, a local database, and `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` set (no
 * default here: the values live in the developer's .env). Strapi Cloud runs production against a
 * remote Postgres, so it fails the first and third.
 */
export const devAdminDecision = (env: NodeJS.ProcessEnv, db: Connection | undefined): DevAdminDecision => {
  if (env.NODE_ENV !== 'development') return { seed: false, reason: 'not_development' };
  if (env.SEED_DEV_ADMIN !== 'true') return { seed: false, reason: 'flag_off' };
  if (!isLocalDatabase(db)) return { seed: false, reason: 'remote_database' };
  const email = env.DEV_ADMIN_EMAIL?.trim();
  const password = env.DEV_ADMIN_PASSWORD;
  if (!email || !password) return { seed: false, reason: 'no_credentials' };
  return { seed: true, email, password };
};

/**
 * Local development only: creates a super admin from DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD when
 * {@link devAdminDecision} allows it and no admin exists yet, so a fresh local database never sits
 * on the admin register page. Returns what it did. Never logs the password.
 */
export async function seedDevAdmin(
  strapi: Core.Strapi,
  env: NodeJS.ProcessEnv = process.env,
): Promise<'created' | 'admin_exists' | Extract<DevAdminDecision, { seed: false }>['reason']> {
  const decision = devAdminDecision(env, strapi.config.get('database.connection') as Connection | undefined);
  if (!decision.seed) {
    if (decision.reason === 'no_credentials') strapi.log.warn('[dev-admin] SEED_DEV_ADMIN=true but DEV_ADMIN_EMAIL or DEV_ADMIN_PASSWORD is not set: no admin seeded.');
    return decision.reason;
  }
  const users = strapi.service('admin::user');
  if (await users.exists()) return 'admin_exists';
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  await users.create({
    email: decision.email,
    firstname: 'Dev',
    lastname: 'Admin',
    password: decision.password,
    registrationToken: null,
    isActive: true,
    roles: [superAdmin.id],
  });
  strapi.log.info(`[dev-admin] created local super admin ${decision.email}`);
  return 'created';
}
