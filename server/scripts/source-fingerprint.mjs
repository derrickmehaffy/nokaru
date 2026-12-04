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

/** The fingerprint of the server folder `root`: `sha256:` and 64 lower-case hex characters. */
export function sourceFingerprint(root) {
  // A wrong folder must fail, not print the fingerprint of nothing
  if (!lstatSync(path.join(root, 'package.json')).isFile()) throw new Error(`${root}: package.json is not a file`);
  const lines = sourceFiles(root).map((rel) => `${rel}\0${sha256(readFileSync(path.join(root, rel)))}\n`);
  return `sha256:${sha256(lines.join(''))}`;
}

/** The server folder this script lives in. */
export const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // `node scripts/source-fingerprint.mjs [server folder]`: prints the fingerprint, nothing else; any
  // error (an unreadable file) throws, so the exit code is non-zero
  process.stdout.write(`${sourceFingerprint(path.resolve(process.argv[2] ?? SERVER_ROOT))}\n`);
}
