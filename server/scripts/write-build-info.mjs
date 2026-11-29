/**
 * Writes build-info.json at the app root: the short commit SHA this build is from, read by
 * GET /api/health (`commit`). Runs before `strapi build` (`prebuild`).
 *
 * Where the SHA comes from, first found wins:
 * 1. a commit variable of the build environment (Strapi Cloud documents none: the common names
 *    are tried, and the names of any commit-like variables present are logged, never their values);
 * 2. `git rev-parse --short HEAD`;
 * 3. "unknown".
 * It never fails the build: every error ends in "unknown" and exit code 0.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CANDIDATES = [
  'COMMIT_SHA',
  'GIT_COMMIT_SHA',
  'GIT_COMMIT',
  'SOURCE_VERSION',
  'SOURCE_COMMIT',
  'GITHUB_SHA',
  'KOYEB_GIT_SHA',
  'KOYEB_GIT_COMMIT_SHA',
  'VERCEL_GIT_COMMIT_SHA',
  'RENDER_GIT_COMMIT',
];

/** A 7-character lower-case SHA from a 7–40 hex string, or null. */
export const shortSha = (value) => {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null;
};

export function resolveCommit(env = process.env, cwd = process.cwd()) {
  for (const name of CANDIDATES) {
    const sha = shortSha(env[name]);
    if (sha) return { commit: sha, source: `env ${name}` };
  }
  try {
    const out = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    const sha = shortSha(out.toString());
    if (sha) return { commit: sha, source: 'git' };
  } catch {
    // no git, or not a checkout
  }
  return { commit: 'unknown', source: 'none' };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const seen = Object.keys(process.env).filter((k) => /(SHA|COMMIT|GIT_REV|REVISION)/i.test(k));
    if (seen.length) console.log(`[build-info] commit-like variables present: ${seen.join(', ')}`);
    const { commit, source } = resolveCommit(process.env, appDir);
    writeFileSync(path.join(appDir, 'build-info.json'), `${JSON.stringify({ commit, builtAt: new Date().toISOString() })}\n`);
    console.log(`[build-info] commit ${commit} (${source})`);
  } catch (error) {
    console.log(`[build-info] skipped: ${error?.message ?? error}`);
  }
  process.exitCode = 0;
}
