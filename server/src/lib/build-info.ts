import { readFileSync } from 'node:fs';
import path from 'node:path';

/** A 7-character lower-case SHA from a 7–40 hex string, or null. */
export const shortSha = (value: unknown): string | null => {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null;
};

/**
 * The commit variables a host may set, the same list as scripts/write-build-info.mjs (a test keeps
 * them equal). Checked again at runtime, since a host may set one only when the server runs.
 */
export const COMMIT_VARIABLES = [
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
] as const;

/** Filled in by `git archive` (export-subst, see .gitattributes); a placeholder in a checkout. */
export const ARCHIVE_FILE = 'commit-archive.txt';

const readSha = (file: string): string | null => {
  try {
    return shortSha(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The commit this server was built from, for GET /api/health: build-info.json at the app root
 * (written by scripts/write-build-info.mjs before `strapi build`), else commit-archive.txt (filled
 * in when the source came from a GitHub archive), else a commit variable of the running
 * environment, else "unknown". Only a 7-character SHA is ever returned. Read once.
 */
let cached: string | undefined;
export function buildCommit(appRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  if (cached !== undefined) return cached;
  let fromFile: string | null = null;
  try {
    const info = JSON.parse(readFileSync(path.join(appRoot, 'build-info.json'), 'utf8')) as { commit?: unknown };
    fromFile = shortSha(info.commit);
  } catch {
    // no file, or not JSON
  }
  cached = fromFile ?? readSha(path.join(appRoot, ARCHIVE_FILE)) ?? COMMIT_VARIABLES.map((name) => shortSha(env[name])).find((sha) => sha !== null) ?? 'unknown';
  return cached;
}

/**
 * The source fingerprint of this build (scripts/source-fingerprint.mjs, production-branch.md §3a),
 * from build-info.json: `sha256:` and 64 hex characters, or "unknown" when the file has none (a build from before
 * it, or a fingerprint that failed). Never computed here: the file was written once, at build time.
 * Read once.
 */
let cachedSource: string | undefined;
export function buildSource(appRoot: string): string {
  if (cachedSource !== undefined) return cachedSource;
  let value = 'unknown';
  try {
    const info = JSON.parse(readFileSync(path.join(appRoot, 'build-info.json'), 'utf8')) as { source?: unknown };
    if (typeof info.source === 'string' && /^sha256:[0-9a-f]{64}$/.test(info.source)) value = info.source;
  } catch {
    // no file, or not JSON
  }
  cachedSource = value;
  return cachedSource;
}

/** One part of the fingerprint (scripts/source-fingerprint.mjs `partsOf`): its file count and hash. */
export type SourcePart = { files: number; sha256: string };

const MAX_PARTS = 2000;
const isPart = (v: unknown): v is SourcePart =>
  !!v && typeof v === 'object' && Number.isInteger((v as SourcePart).files) && (v as SourcePart).files > 0 && typeof (v as SourcePart).sha256 === 'string' && /^[0-9a-f]{64}$/.test((v as SourcePart).sha256);

/**
 * The fingerprint's parts from build-info.json (GET /api/health?parts=1), or null when the file has
 * none or any part is malformed. Paths of the server's own source folders and their hashes only.
 * Never computed here. Read once.
 */
let cachedParts: Record<string, SourcePart> | null | undefined;
export function buildSourceParts(appRoot: string): Record<string, SourcePart> | null {
  if (cachedParts !== undefined) return cachedParts;
  let value: Record<string, SourcePart> | null = null;
  try {
    const info = JSON.parse(readFileSync(path.join(appRoot, 'build-info.json'), 'utf8')) as { sourceParts?: unknown };
    const parts = info.sourceParts;
    if (parts && typeof parts === 'object' && !Array.isArray(parts)) {
      const entries = Object.entries(parts as Record<string, unknown>);
      if (entries.length > 0 && entries.length <= MAX_PARTS && entries.every(([k, v]) => k.length > 0 && k.length <= 300 && isPart(v))) {
        value = Object.fromEntries(entries.map(([k, v]) => [k, { files: (v as SourcePart).files, sha256: (v as SourcePart).sha256 }]));
      }
    }
  } catch {
    // no file, or not JSON
  }
  cachedParts = value;
  return cachedParts;
}

/** For tests: forget the cached values. */
export const resetBuildCommit = () => {
  cached = undefined;
  cachedSource = undefined;
  cachedParts = undefined;
};
