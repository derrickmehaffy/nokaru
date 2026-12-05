import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The E4 run's start-up guards (PM and Security): the owner runs it by hand, never CI or a
 * production box, with a key from the process environment only. Pure: the caller passes the
 * environment, so tests never set real variables.
 */

/** The repository root: server/scripts/estimate-accuracy → ../../.. */
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

/** Why the run may not start, or null when it may. Never includes the key or any part of it. */
export function envRefusal(env: NodeJS.ProcessEnv): string | null {
  if (env.CI !== undefined && env.CI !== '') return 'CI is set: this test is run by the owner by hand, never in CI.';
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production: run this on your own machine, not a server.';
  if (!env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY.trim() === '') {
    return 'ANTHROPIC_API_KEY is not set. Export the separate E4 key in your shell first (see docs/ops/estimate-accuracy-e4.md).';
  }
  return null;
}

/** The default run directory: ~/nokaru-e4-<YYYY-MM-DD>, outside the repository. */
export const defaultDataDir = (now = new Date(), home = os.homedir()): string => path.join(home, `nokaru-e4-${now.toISOString().slice(0, 10)}`);

/** The real path of `p`, or of its nearest existing ancestor with the rest appended (for a dir not yet made). */
const realish = (p: string): string => {
  const abs = path.resolve(p);
  let probe = abs;
  const rest: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    rest.unshift(path.basename(probe));
    probe = parent;
  }
  return path.join(fs.existsSync(probe) ? fs.realpathSync(probe) : probe, ...rest);
};

const inside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** The files a run directory holds; a directory with anything else in it is not one of ours. */
export const RUN_FILES = new Set(['ledger.json', 'ledger.json.tmp', 'results.jsonl', 'report.md', 'aggregates.json', 'images']);

/**
 * Why `dir` may not be the run directory, or null when it may: inside the repository (raw output must
 * never land where it could be committed), or an existing directory that holds other files.
 */
export function dataDirRefusal(dir: string, repoRoot = REPO_ROOT): string | null {
  const real = realish(dir);
  if (inside(real, realish(repoRoot))) return `The data directory ${real} is inside the repository: choose one outside it (the default is ~/nokaru-e4-<date>).`;
  if (fs.existsSync(real)) {
    if (!fs.statSync(real).isDirectory()) return `${real} exists and is not a directory.`;
    const foreign = fs.readdirSync(real).filter((name) => !RUN_FILES.has(name));
    if (foreign.length > 0) return `${real} already holds other files: choose a fresh directory (or the one an earlier E4 run made, to resume it).`;
  }
  return null;
}

/** Removes every occurrence of `secret` from `text` (defence in depth: nothing is meant to print it). */
export const redact = (text: string, secret: string | undefined): string =>
  secret && secret.length >= 8 ? text.split(secret).join('[redacted]') : text;
