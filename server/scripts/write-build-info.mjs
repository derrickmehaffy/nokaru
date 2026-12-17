/**
 * Writes build-info.json at the app root: the short commit SHA this build is from, and the source
 * fingerprint (scripts/source-fingerprint.mjs), read by GET /api/health (`commit`, `source`). Runs
 * before `strapi build` (`prebuild`).
 *
 * Where the SHA comes from, first found wins:
 * 1. a commit variable of the build environment (Strapi Cloud documents none: the common names
 *    are tried, and the names of any commit-like variables present are logged, never their values);
 * 2. `commit-archive.txt`, which `git archive` fills in (`export-subst` in .gitattributes), for a
 *    build from a GitHub tarball or zip with no `.git`. In a checkout it holds the literal
 *    placeholder, which isn't a SHA, so git answers. It comes before git because the git sources
 *    walk up parent directories: an archive extracted inside some other checkout would otherwise
 *    report that checkout's HEAD;
 * 3. `git rev-parse --short HEAD`;
 * 4. the checkout's `.git` files read directly, for a build image that has the checkout but no git
 *    binary (HEAD, then the branch's loose ref or `packed-refs`);
 * 5. "unknown".
 * It never fails the build: every error ends in "unknown" and exit code 0.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fingerprintOf, listLines, partsOf, sourceEntries } from './source-fingerprint.mjs';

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

const HEX40 = /^[0-9a-f]{40}$/;

/** Filled in by `git archive` (export-subst); the literal `$Format:%H$` placeholder in a checkout. */
export const ARCHIVE_FILE = 'commit-archive.txt';

/**
 * The `.git` directory of the checkout holding `cwd` (a worktree's `gitdir:` file is followed), or null.
 * Like git, it never climbs into a directory named in GIT_CEILING_DIRECTORIES (colon-separated), so a
 * copy under a temp dir inside another checkout isn't read as that checkout.
 */
const findGitDir = (cwd) => {
  const ceilings = new Set((process.env.GIT_CEILING_DIRECTORIES ?? '').split(':').filter(Boolean).map((d) => path.resolve(d)));
  let dir = path.resolve(cwd);
  for (let i = 0; i < 6; i += 1) {
    const dotGit = path.join(dir, '.git');
    try {
      if (statSync(dotGit).isDirectory()) return dotGit;
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
      if (m) return path.resolve(dir, m[1].trim());
    } catch {
      // no .git here
    }
    const parent = path.dirname(dir);
    if (parent === dir || ceilings.has(parent)) break;
    dir = parent;
  }
  return null;
};

/** The full SHA HEAD points at, read from the `.git` files without the git binary, or null. */
export function readGitHead(cwd) {
  try {
    const gitDir = findGitDir(cwd);
    if (!gitDir) return null;
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (HEX40.test(head)) return head;
    const ref = /^ref:\s*(refs\/[\w./-]+)$/.exec(head)?.[1];
    if (!ref || ref.includes('..')) return null;
    let common = gitDir;
    try {
      common = path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    } catch {
      // not a linked worktree
    }
    for (const base of [gitDir, common]) {
      try {
        const sha = readFileSync(path.join(base, ref), 'utf8').trim();
        if (HEX40.test(sha)) return sha;
      } catch {
        // not a loose ref
      }
    }
    const packed = readFileSync(path.join(common, 'packed-refs'), 'utf8');
    for (const line of packed.split('\n')) {
      const [sha, name] = line.trim().split(' ');
      if (name === ref && HEX40.test(sha)) return sha;
    }
  } catch {
    // unreadable
  }
  return null;
}

export function resolveCommit(env = process.env, cwd = process.cwd()) {
  for (const name of CANDIDATES) {
    const sha = shortSha(env[name]);
    if (sha) return { commit: sha, source: `env ${name}` };
  }
  try {
    const fromArchive = shortSha(readFileSync(path.join(cwd, ARCHIVE_FILE), 'utf8'));
    if (fromArchive) return { commit: fromArchive, source: 'archive' };
  } catch {
    // no file
  }
  try {
    const out = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    const sha = shortSha(out.toString());
    if (sha) return { commit: sha, source: 'git' };
  } catch {
    // no git binary, or not a checkout
  }
  const fromFiles = shortSha(readGitHead(cwd));
  if (fromFiles) return { commit: fromFiles, source: 'git files' };
  return { commit: 'unknown', source: 'none' };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const seen = Object.keys(process.env).filter((k) => /(SHA|COMMIT|GIT_REV|REVISION)/i.test(k));
    if (seen.length) console.log(`[build-info] commit-like variables present: ${seen.join(', ')}`);
    const { commit, source } = resolveCommit(process.env, appDir);
    // The source fingerprint (production-branch.md §3a): computed here, once; "unknown" if it fails,
    // which production-verify treats as a mismatch, never a pass
    let fingerprint = 'unknown';
    let parts = null;
    try {
      const entries = sourceEntries(appDir);
      fingerprint = fingerprintOf(entries);
      parts = partsOf(entries);
      // Every file the fingerprint hashes, with its SHA-256: when a host's value differs from the
      // promoted commit's, diff these lines against `node scripts/source-fingerprint.mjs --list`
      // run on that commit. Paths and hashes only, never content or environment values
      for (const line of listLines(entries)) console.log(line);
    } catch (error) {
      console.log(`[build-info] source fingerprint skipped: ${error?.message ?? error}`);
    }
    writeFileSync(path.join(appDir, 'build-info.json'), `${JSON.stringify({ commit, source: fingerprint, sourceParts: parts, builtAt: new Date().toISOString() })}\n`);
    console.log(`[build-info] commit ${commit} (${source}); source ${fingerprint}`);
  } catch (error) {
    console.log(`[build-info] skipped: ${error?.message ?? error}`);
  }
  process.exitCode = 0;
}
