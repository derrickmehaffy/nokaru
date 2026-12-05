// Fails when a workflow or local action uses an action by a tag or branch instead of a full commit
// sha. A tag can be moved to other code; a 40-hex sha can't (Security OA-002, Actions hardening).
// It also fails when an actions/checkout step doesn't set persist-credentials explicitly: `false`,
// or `true` with a same-line `# persist: <reason>` (release-prepare pushes with it). And it fails when
// a workflow other than qa-gate.yml and promotion.yml mentions pull_request_target.
// Run: node .github/scripts/action-pins.mjs   (scans .github/workflows and .github/actions)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// `uses:` as a YAML key, with or without a list dash, the key and the value each quoted or not; a
// trailing `# vX.Y.Z` is fine. Groups: indent, the key's quote, the value's quote, the value.
const USES = /^(\s*(?:-\s+)?)(['"]?)uses\2\s*:\s*(['"]?)([^'"#\s]*)\3\s*(?:#.*)?$/;
const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/;
const DOCKER_PINNED = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;

/** Is this `uses:` value acceptable? Local paths, a full commit sha, or a docker digest. */
export function isPinned(ref) {
  if (ref.startsWith('./')) return !ref.includes('@');
  return PINNED.test(ref) || DOCKER_PINNED.test(ref);
}

/**
 * The unpinned `uses:` lines in one YAML file's text, as `{ line, ref }` (1-based line numbers).
 * Comment lines are skipped. Any other line mentioning `uses` that the pattern can't read (flow
 * style, an expression, empty) is reported too, so the check fails closed instead of passing what it
 * doesn't understand.
 */
export function unpinned(text) {
  const found = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    // Any non-comment line mentioning `uses` (SEC-075): a quoted key ("uses": …) or a flow mapping
    // ({uses: …}) the pattern can't read is reported, never skipped. The price is a false positive on
    // prose, e.g. `run: echo "this uses x"`, on purpose: reword the line (or say "calls"), don't loosen this
    if (/^\s*#/.test(raw) || !/\buses\b/.test(raw)) return;
    const m = USES.exec(raw);
    const ref = m ? m[4] : raw.trim();
    if (!m || !isPinned(ref)) found.push({ line: i + 1, ref });
  });
  return found;
}

const indentOf = (line) => line.length - line.trimStart().length;
const blank = (line) => /^\s*(#.*)?$/.test(line);
const PERSIST = /^\s*persist-credentials:\s*(.*?)\s*$/;
const PERSIST_FALSE = /^false(\s+#.*)?$/;
const PERSIST_TRUE = /^true\s+#\s*persist:\s*\S.*$/;

/**
 * The actions/checkout steps in one YAML file's text that don't set persist-credentials as the
 * policy requires, as `{ line, problem }` (the line of the step's `uses:`). A step is the block from
 * its `- ` line down to the next line indented less than its keys, or the next `- ` at its own level.
 */
export function checkoutProblems(text) {
  const lines = text.split(/\r?\n/);
  const found = [];
  lines.forEach((raw, i) => {
    if (/^\s*#/.test(raw)) return;
    const m = USES.exec(raw);
    if (!m || !/^actions\/checkout@/.test(m[4])) return;
    const dash = /-\s+$/.test(m[1]);
    const keyIndent = m[1].length; // where the (maybe quoted) key starts
    if (keyIndent < 2) return found.push({ line: i + 1, problem: 'is not inside a steps list' });
    const stepStart = (line) => new RegExp(`^\\s{${keyIndent - 2}}-\\s`).test(line) && indentOf(line) === keyIndent - 2;
    let start = i;
    if (!dash) {
      while (start > 0) {
        start -= 1;
        if (blank(lines[start])) continue;
        if (stepStart(lines[start])) break;
        if (indentOf(lines[start]) < keyIndent) return found.push({ line: i + 1, problem: 'cannot find the start of this checkout step' });
      }
    }
    let end = i + 1;
    while (end < lines.length && (blank(lines[end]) || (indentOf(lines[end]) >= keyIndent && !stepStart(lines[end])))) end += 1;
    const values = lines.slice(start, end).map((l) => PERSIST.exec(l)).filter(Boolean).map((p) => p[1]);
    if (values.length === 0) found.push({ line: i + 1, problem: 'sets no persist-credentials (use false)' });
    else if (values.length > 1) found.push({ line: i + 1, problem: 'sets persist-credentials more than once' });
    else if (!PERSIST_FALSE.test(values[0]) && !PERSIST_TRUE.test(values[0])) {
      found.push({ line: i + 1, problem: `persist-credentials ${JSON.stringify(values[0])}: use false, or true with "# persist: <reason>"` });
    }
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

/**
 * The only workflows that may run on `pull_request_target`. Both judge PRs from the base branch and
 * never run PR code (docs/ops/qa-gate.md). GitHub has blocked the event in public repositories by
 * default since 2026-12-02. The owner's Actions policy allows it again for exactly these two files
 * (docs/ops/actions-policy.md), so a third workflow must not start using it without review.
 */
export const PR_TARGET_ALLOWED = ['.github/workflows/qa-gate.yml', '.github/workflows/promotion.yml'];

/**
 * The non-comment lines of one workflow's text that mention `pull_request_target`, as `{ line }`.
 * Any mention counts, in any trigger form (block, flow list, scalar), so the check fails closed; a
 * trailing comment saying "never pull_request_target" is reported too: put it on its own line.
 */
export function prTargetLines(text) {
  const found = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!/^\s*#/.test(raw) && /\bpull_request_target\b/.test(raw)) found.push({ line: i + 1 });
  });
  return found;
}

/** Workflows outside PR_TARGET_ALLOWED that mention `pull_request_target`, as `{ file, line }`. */
export function scanPrTarget(root) {
  return yamlFiles(join(root, '.github/workflows'))
    .map((file) => ({ file, rel: relative(root, file).split(sep).join('/') }))
    .filter(({ rel }) => !PR_TARGET_ALLOWED.includes(rel))
    .flatMap(({ file, rel }) => prTargetLines(readFileSync(file, 'utf8')).map((p) => ({ file: rel, ...p })));
}

/** The problems in a repository checkout, as `{ file, line, ref }`. */
export function scan(root) {
  return ['.github/workflows', '.github/actions'].flatMap((d) =>
    yamlFiles(join(root, d)).flatMap((file) =>
      unpinned(readFileSync(file, 'utf8')).map((p) => ({ file: relative(root, file), ...p }))
    )
  );
}

/** The checkout problems in a repository checkout, as `{ file, line, problem }`. */
export function scanCheckouts(root) {
  return ['.github/workflows', '.github/actions'].flatMap((d) =>
    yamlFiles(join(root, d)).flatMap((file) =>
      checkoutProblems(readFileSync(file, 'utf8')).map((p) => ({ file: relative(root, file), ...p }))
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
  const checkouts = scanCheckouts(root);
  // JSON-quoted, so nothing in a ref can start a workflow command (`::error`) on its own line
  for (const { file, line, ref } of found) console.error(`${file}:${line} ${JSON.stringify(ref)} is not pinned to a full commit sha`);
  if (found.length > 0) {
    console.error(`${found.length} action reference(s) must be pinned: owner/repo@<40-hex sha> # vX.Y.Z`);
    console.error('A line that only mentions the word "uses" (prose in a run: or a description) is reported too: reword it.');
  }
  for (const { file, line, problem } of checkouts) console.error(`${file}:${line} actions/checkout ${problem}`);
  if (checkouts.length > 0) console.error(`${checkouts.length} checkout step(s) must set persist-credentials: false (or true with "# persist: <reason>")`);
  const prTarget = scanPrTarget(root);
  for (const { file, line } of prTarget) console.error(`${file}:${line} mentions pull_request_target`);
  if (prTarget.length > 0) {
    console.error(`Only ${PR_TARGET_ALLOWED.join(' and ')} may use pull_request_target (docs/ops/actions-policy.md).`);
    console.error('Use pull_request; a comment that only names the event goes on its own # line.');
  }
  if (found.length + checkouts.length + prTarget.length > 0) process.exit(1);
  console.log(`All action references in ${files.length} file(s) are pinned to a commit sha, every checkout sets persist-credentials, and only the two gates use pull_request_target.`);
}
