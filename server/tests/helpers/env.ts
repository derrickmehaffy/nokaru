import { randomBytes } from 'node:crypto';
import path from 'node:path';

export const APP_DIR = path.resolve(__dirname, '..', '..');
export const DIST_DIR = path.join(APP_DIR, 'dist');

const secret = (): string => randomBytes(32).toString('base64url');

/**
 * Test-only environment. Everything here is generated per run, so nothing secret is committed and CI
 * needs no `.env`. Values already set by the caller win.
 */
export const applyTestEnv = (): void => {
  const defaults: Record<string, string> = {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '0',
    APP_KEYS: [secret(), secret()].join(','),
    API_TOKEN_SALT: secret(),
    ADMIN_JWT_SECRET: secret(),
    TRANSFER_TOKEN_SALT: secret(),
    JWT_SECRET: secret(),
    ENCRYPTION_KEY: secret(),
    END_USERS_SECRET: secret(),
    STRAPI_TELEMETRY_DISABLED: 'true',
    BROWSER: 'false',
    LOG_LEVEL: 'warn',
    AUTH_RATE_LIMIT_ENABLED: 'false',
    // Pins "today" for the record-date window (lib/date-window.ts) so fixed test dates never age out
    NOKARU_TEST_TODAY: '2026-12-01',
  };
  for (const [key, value] of Object.entries(defaults)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
};
