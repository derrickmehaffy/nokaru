/**
 * The server's source fingerprint (docs/ops/production-branch.md §3a, docs/contracts/health.md):
 * a SHA-256 over the server's own source files, so production-verify can tell that the code Strapi
 * Cloud runs is the code that was promoted, with no git metadata on the host.
 *
 * One script for both sides (Security's conditions on #586):
 * - `prebuild` (scripts/write-build-info.mjs) computes it once and stores it in build-info.json;
 *   GET /api/health only reads that file, never the source tree;
 * - CI runs `node server/scripts/source-fingerprint.mjs` from production's head and expects the
 *   same value.
 *
 * The input is an **include list** (INCLUDE), never "everything minus exclusions", so files a host
 * or the build adds next to them (`.npmrc`, `.env*`, `dist/`, `.strapi/`) never feed it. Inside the
 * included folders, build output folders (SKIP_DIRS) are left out, and symlinks are skipped (never
 * followed). A test checks that every file it hashes is tracked by git.
 *
 * When a host's value differs, `--list` (and the build log's `[build-info] file` lines) show which
 * file: diff the host's lines against `--list` run on the promoted commit.
 *
 * The value: `sha256:` and the SHA-256 (hex) of the sorted lines `<path>\0<sha256 of the bytes>\n`, paths relative to
 * the server folder with `/`. File modes and times don't change it; the bytes (as checked out)
 * do.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The folders and files the server runs from, relative to the server folder. */
export const INCLUDE = ['src', 'config', 'database', 'providers', 'data', 'package.json', 'package-lock.json', 'tsconfig.json'];

/** Build output and dependency folders inside the included ones: never source. */
export const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.cache', '.strapi', 'coverage']);

/** Every file the fingerprint covers, sorted, as paths relative to `root` with `/`. */
export function sourceFiles(root) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      return; // an included path that doesn't exist (yet) adds nothing
    }
    if (st.isSymbolicLink()) return;
    if (st.isFile()) {
      out.push(rel.split(path.sep).join('/'));
      return;
    }
    if (!st.isDirectory()) return;
    for (const name of readdirSync(abs)) {
      if (SKIP_DIRS.has(name)) continue;
      walk(path.join(rel, name));
    }
  };
  for (const entry of INCLUDE) walk(entry);
  // Plain code-unit order, the same on every machine and locale
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * The fingerprint's input, one entry per file: `{ path, sha256 }` in the order the value hashes
 * them. The value and the list (`--list`, the build log) are both made from these entries, so the
 * list can never drift from the value it explains.
 */
export function sourceEntries(root) {
  // A wrong folder must fail, not print the fingerprint of nothing
  if (!lstatSync(path.join(root, 'package.json')).isFile()) throw new Error(`${root}: package.json is not a file`);
  return sourceFiles(root).map((rel) => ({ path: rel, sha256: sha256(readFileSync(path.join(root, rel))) }));
}

/** The fingerprint of these entries: `sha256:` and 64 lower-case hex characters. */
export const fingerprintOf = (entries) => `sha256:${sha256(entries.map((e) => `${e.path}\0${e.sha256}\n`).join(''))}`;

/** The fingerprint of the server folder `root`: `sha256:` and 64 lower-case hex characters. */
export const sourceFingerprint = (root) => fingerprintOf(sourceEntries(root));

/**
 * The list as the build log prints it (write-build-info.mjs) and `--list` prints it, so the two
 * diff line for line: a count, then one line per file. Paths and hashes only: never a file's
 * content, an environment variable or a value.
 */
export const listLines = (entries) => [`[build-info] files ${entries.length}`, ...entries.map((e) => `[build-info] file ${e.sha256} ${e.path}`)];

/** The server folder this script lives in. */
export const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // `node scripts/source-fingerprint.mjs [--list] [server folder]`: prints the fingerprint and
  // nothing else; with --list, the file list as the build log prints it, then the fingerprint. Any
  // error (an unreadable file) throws, so the exit code is non-zero
  const args = process.argv.slice(2);
  const list = args.includes('--list');
  const folder = args.find((a) => a !== '--list');
  const entries = sourceEntries(path.resolve(folder ?? SERVER_ROOT));
  if (list) process.stdout.write(`${listLines(entries).join('\n')}\n`);
  process.stdout.write(`${fingerprintOf(entries)}\n`);
}
