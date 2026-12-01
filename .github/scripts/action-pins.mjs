// Fails when a workflow or local action uses an action by a tag or branch instead of a full commit
// sha. A tag can be moved to other code; a 40-hex sha can't (Security OA-002, Actions hardening).
// Run: node .github/scripts/action-pins.mjs   (scans .github/workflows and .github/actions)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

// `uses:` as a YAML key, with or without a list dash, quoted or not; a trailing `# vX.Y.Z` is fine
const USES = /^\s*(?:-\s+)?uses:\s*(['"]?)([^'"#\s]*)\1\s*(?:#.*)?$/;
const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;
const DOCKER_PINNED = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;

/** Is this `uses:` value acceptable? Local paths, a full commit sha, or a docker digest. */
export function isPinned(ref) {
  if (ref.startsWith('./')) return !ref.includes('@');
  return PINNED.test(ref) || DOCKER_PINNED.test(ref);
}

/**
 * The unpinned `uses:` lines in one YAML file's text, as `{ line, ref }` (1-based line numbers).
 * Comment lines are skipped. A `uses:` the pattern can't read (flow style, an expression, empty) is
 * reported too, so the check fails closed instead of passing what it doesn't understand.
 */
export function unpinned(text) {
  const found = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*#/.test(raw) || !/\buses\s*:/.test(raw)) return;
    const m = USES.exec(raw);
    const ref = m ? m[2] : raw.trim();
    if (!m || !isPinned(ref)) found.push({ line: i + 1, ref });
  });
  return found;
}

/** Every .yml/.yaml file under `dir` (recursive); none when `dir` doesn't exist. */
export function yamlFiles(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return yamlFiles(path);
    return /\.ya?ml$/.test(name) ? [path] : [];
  });
}

/** The problems in a repository checkout, as `{ file, line, ref }`. */
export function scan(root) {
  return ['.github/workflows', '.github/actions'].flatMap((d) =>
    yamlFiles(join(root, d)).flatMap((file) =>
      unpinned(readFileSync(file, 'utf8')).map((p) => ({ file: relative(root, file), ...p }))
    )
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.cwd();
  const files = ['.github/workflows', '.github/actions'].flatMap((d) => yamlFiles(join(root, d)));
  if (files.length === 0) {
    console.error('No workflow files found: run from the repository root.');
    process.exit(1);
  }
  const found = scan(root);
  if (found.length > 0) {
    // JSON-quoted, so nothing in a ref can start a workflow command (`::error`) on its own line
    for (const { file, line, ref } of found) console.error(`${file}:${line} ${JSON.stringify(ref)} is not pinned to a full commit sha`);
    console.error(`${found.length} action reference(s) must be pinned: owner/repo@<40-hex sha> # vX.Y.Z`);
    process.exit(1);
  }
  console.log(`All action references in ${files.length} file(s) are pinned to a commit sha.`);
}
