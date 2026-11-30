import { readFileSync } from 'node:fs';
import path from 'node:path';

/** A 7-character lower-case SHA from a 7–40 hex string, or null. */
export const shortSha = (value: unknown): string | null => {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null;
};

/**
 * The commit this server was built from, for GET /api/health: build-info.json at the app root
 * (written by scripts/write-build-info.mjs before `strapi build`), else "unknown". Read once.
 */
let cached: string | undefined;
export function buildCommit(appRoot: string): string {
  if (cached !== undefined) return cached;
  try {
    const info = JSON.parse(readFileSync(path.join(appRoot, 'build-info.json'), 'utf8')) as { commit?: unknown };
    cached = shortSha(info.commit) ?? 'unknown';
  } catch {
    cached = 'unknown';
  }
  return cached;
}

/** For tests: forget the cached value. */
export const resetBuildCommit = () => {
  cached = undefined;
};
