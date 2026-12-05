// Fails when a workflow or local action uses an action by a tag or branch instead of a full commit
// sha. A tag can be moved to other code; a 40-hex sha can't (Security OA-002, Actions hardening).
// It also fails when an actions/checkout step doesn't set persist-credentials explicitly: `false`,
// or `true` with a same-line `# persist: <reason>` (release-prepare pushes with it). And it fails when
// a workflow other than qa-gate.yml and promotion.yml uses pull_request_target, or could spell it.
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

const PR_TARGET = /\bpull_request_target\b/;

// YAML double-quoted escapes (YAML 1.2 §5.7), enough to see what a quoted key spells
const ESCAPES = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: ' ', P: ' ' };

/** The text of a double-quoted YAML scalar's body, escapes decoded (an unknown escape keeps its character). */
export function unescapeDouble(body) {
  return body.replace(/\\(x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|[\s\S])/g, (_, e) =>
    /^[xuU]./.test(e) ? String.fromCodePoint(parseInt(e.slice(1), 16)) : (ESCAPES[e] ?? e));
}

/**
 * One line's quoting, read outside block scalars: the bodies of the double-quoted scalars on it, and
 * whether a double-quoted scalar is still open at the end of the line. A quote opens a scalar only
 * where a scalar can start (the line's start, or after `:`, `-`, `?`, `[`, `{`, `,`), so quotes inside
 * a plain value (`run: echo "x"`) are read as text. A `#` after a space, outside quotes, ends the line.
 */
export function quoting(raw) {
  const bodies = [];
  let i = 0;
  let canStart = true; // at a place where a scalar may begin
  while (i < raw.length) {
    const c = raw[i];
    if (c === ' ' || c === '\t') {
      i += 1;
      continue;
    }
    if (c === '#' && (i === 0 || /\s/.test(raw[i - 1]))) break;
    if (canStart && c === '"') {
      let j = i + 1;
      while (j < raw.length && raw[j] !== '"') j += raw[j] === '\\' ? 2 : 1;
      if (j >= raw.length) return { bodies: [...bodies, raw.slice(i + 1)], open: true };
      bodies.push(raw.slice(i + 1, j));
      i = j + 1;
      canStart = false;
      continue;
    }
    if (canStart && c === "'") {
      let j = i + 1;
      while (j < raw.length && !(raw[j] === "'" && raw[j + 1] !== "'")) j += raw[j] === "'" ? 2 : 1;
      if (j >= raw.length) return { bodies, open: false }; // a single-quoted scalar can't spell the name across lines
      i = j + 1;
      canStart = false;
      continue;
    }
    canStart = ':-?[{,'.includes(c);
    i += 1;
  }
  return { bodies, open: false };
}

// `key: |`, `- >-`, `run: |2`: the line ends in a block scalar indicator (after a space)
const BLOCK_HEADER = /(?:^|\s)[|>][1-9+-]{0,2}\s*(?:#.*)?$/;

/**
 * The lines of one workflow's text that use `pull_request_target`, or could spell it, as
 * `{ line, problem }`. It fails closed, so a third workflow can't reach the event by a spelling the
 * check doesn't read (Security, #682):
 * - any non-comment line naming it, in any form (block, flow list, scalar, a trailing comment):
 *   put a comment that only names the event on its own `#` line;
 * - a double-quoted scalar whose escapes decode to it (`"pull_request_target"`);
 * - a double-quoted scalar that continues on the next line, outside block scalars (`run: |`), since
 *   an escaped line break joins its lines with no space.
 */
export function prTargetLines(text) {
  const found = [];
  let block = null; // inside a block scalar: { parent, indent }
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const ind = indentOf(raw);
    if (block && raw.trim() !== '') {
      if (block.indent === null && ind > block.parent) block.indent = ind;
      if (block.indent === null || ind < block.indent) block = null;
    }
    const comment = /^\s*#/.test(raw);
    if (!comment && PR_TARGET.test(raw)) return found.push({ line, problem: 'mentions pull_request_target' });
    if (block || comment) return;
    const { bodies, open } = quoting(raw);
    if (bodies.some((b) => PR_TARGET.test(unescapeDouble(b)))) return found.push({ line, problem: 'spells pull_request_target with escapes' });
    if (open) return found.push({ line, problem: 'has a double-quoted string that continues on the next line: keep it on one line' });
    if (BLOCK_HEADER.test(raw)) block = { parent: ind, indent: null };
  });
  return found;
}

/** Workflows outside PR_TARGET_ALLOWED that use, or could spell, `pull_request_target`, as `{ file, line, problem }`. */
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
  for (const { file, line, problem } of prTarget) console.error(`${file}:${line} ${problem}`);
  if (prTarget.length > 0) {
    console.error(`Only ${PR_TARGET_ALLOWED.join(' and ')} may use pull_request_target (docs/ops/actions-policy.md).`);
    console.error('Use pull_request; a comment that only names the event goes on its own # line.');
  }
  if (found.length + checkouts.length + prTarget.length > 0) process.exit(1);
  console.log(`All action references in ${files.length} file(s) are pinned to a commit sha, every checkout sets persist-credentials, and only the two gates use pull_request_target.`);
}
