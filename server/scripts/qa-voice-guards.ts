/**
 * The guards of scripts/qa-voice.ts, pure so tests can pin them. Local QA only: never a production
 * database, never a non-local host, never an account that isn't a synthetic @example.test one.
 */
import path from 'node:path';

/** The hosts a local server answers on (the same list as app/scripts/qa-seed/seed.mjs). */
export const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$|\.(localhost|test)$/;
export const QA_EMAIL = /^[^@\s]+@example\.test$/i;

/** The voice tools the script may call: the live ones, nothing else on the connector. */
export const QA_VOICE_TOOLS = ['workout_status', 'start_workout', 'log_set', 'rate_set', 'do_later', 'undo_last', 'skip_lift', 'set_next_weight', 'add_lift', 'find_lift', 'end_workout'] as const;

export type Refusal = { ok: false; message: string };
export type Ok<T> = { ok: true } & T;

const isLocalUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOCAL_HOST.test(url.hostname);
  } catch {
    return false;
  }
};

/**
 * Whether this environment is a local development server: not production, a SQLite file inside
 * the server's own `.tmp/`, a local HOST, and any public URL local too. Returns the origin the
 * server answers MCP on (its public URL when set, else http://127.0.0.1:PORT).
 */
export function localServer(env: NodeJS.ProcessEnv, appDir: string): Ok<{ origin: string }> | Refusal {
  const no = (message: string): Refusal => ({ ok: false, message });
  if ((env.NODE_ENV ?? 'development') === 'production') return no('refusing NODE_ENV=production: local development servers only');
  if ((env.DATABASE_CLIENT ?? 'sqlite') !== 'sqlite') return no(`refusing DATABASE_CLIENT=${env.DATABASE_CLIENT}: only the local SQLite database`);
  // As config/database.ts: joined onto the app directory, whatever the value
  const file = path.join(path.resolve(appDir), env.DATABASE_FILENAME || '.tmp/data.db');
  const tmp = path.resolve(appDir, '.tmp') + path.sep;
  if (!file.startsWith(tmp)) return no(`refusing database ${file}: it must be inside ${tmp}`);
  const host = env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return no(`refusing HOST=${host}: bind the server to 127.0.0.1 (scripts/local-env.sh does)`);
  if (env.CLOUD_APP_URL) return no('refusing: CLOUD_APP_URL is set (Strapi Cloud)');
  for (const key of ['NOKARU_PUBLIC_URL', 'PUBLIC_URL'] as const) {
    const value = env[key];
    if (value && !isLocalUrl(value)) return no(`refusing ${key}=${value}: it must be a local URL`);
  }
  const port = env.PORT ?? '1337';
  if (!/^\d{2,5}$/.test(port)) return no(`refusing PORT=${port}`);
  const publicUrl = env.NOKARU_PUBLIC_URL || env.PUBLIC_URL;
  return { ok: true, origin: publicUrl ? new URL(publicUrl).origin : `http://127.0.0.1:${port}` };
}

/** A synthetic QA account only. */
export const qaEmail = (value: string | undefined): Ok<{ email: string }> | Refusal =>
  value && QA_EMAIL.test(value) ? { ok: true, email: value.toLowerCase() } : { ok: false, message: 'the account must be an @example.test QA account' };

/** A saved token's origin must still be local before anything is sent to it. */
export const localOrigin = (origin: string): Ok<{ origin: string }> | Refusal =>
  isLocalUrl(origin) ? { ok: true, origin: new URL(origin).origin } : { ok: false, message: `refusing ${origin}: local servers only` };

/** A tool name and its JSON arguments, from the command line. */
export function toolCall(tool: string | undefined, json: string | undefined): Ok<{ tool: string; args: Record<string, unknown> }> | Refusal {
  if (!tool || !(QA_VOICE_TOOLS as readonly string[]).includes(tool)) return { ok: false, message: `the tool must be one of: ${QA_VOICE_TOOLS.join(', ')}` };
  let args: unknown;
  try {
    args = json ? JSON.parse(json) : {};
  } catch {
    return { ok: false, message: 'the arguments must be a JSON object' };
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { ok: false, message: 'the arguments must be a JSON object' };
  return { ok: true, tool, args: args as Record<string, unknown> };
}

/**
 * The database Strapi actually loaded (`strapi.config.get('database.connection')`), re-checked after
 * boot and before any write (Security on #795): the guard above reads the environment, but Strapi
 * may have loaded another env file (ENV_PATH). Only the SQLite file inside the app's `.tmp/`, and
 * never in production.
 */
export function loadedDatabase(connection: unknown, environment: unknown, appDir: string): Ok<object> | Refusal {
  const no = (message: string): Refusal => ({ ok: false, message: `refusing the loaded server: ${message}` });
  if (environment === 'production') return no('it runs in production');
  const conn = connection as { client?: unknown; connection?: { filename?: unknown } } | null;
  if (!conn || conn.client !== 'sqlite') return no(`its database is ${String(conn?.client ?? 'unknown')}, not the local SQLite file`);
  const filename = conn.connection?.filename;
  if (typeof filename !== 'string' || filename === '') return no('its SQLite file is unknown');
  const tmp = path.resolve(appDir, '.tmp') + path.sep;
  if (!path.resolve(filename).startsWith(tmp)) return no(`its database ${path.resolve(filename)} isn’t inside ${tmp}`);
  return { ok: true };
}

/** The env file Strapi loads (ENV_PATH, else the app's .env), loaded before the guard (QA 3 on #795). */
export const envFileOf = (env: NodeJS.ProcessEnv, appDir: string): string => (env.ENV_PATH ? path.resolve(env.ENV_PATH) : path.join(path.resolve(appDir), '.env'));
