// Guards the app's drizzle migration numbers, which two branches have clashed on (0018, twice).
// Migrations live in app/drizzle: NNNN_tag.sql, an entry in meta/_journal.json, an import in
// migrations.js and meta/NNNN_snapshot.json. Checks:
//   1. the tree: .sql files numbered 0000..N with no duplicates or gaps; the journal lists exactly
//      those tags in order (idx = position); migrations.js imports and exports each one; each has a
//      snapshot;
//   2. the branch: every migration the branch has that main doesn't is numbered main's last + 1,
//      + 2, … in order, so the branch lands after everything already on main;
//   3. append-only: every migration on main is on the branch byte for byte (same git blob). An
//      edited, renamed or deleted one fails; one the branch just hasn't merged yet says so.
//
//   node scripts/migration-numbers.mjs                     # working tree vs origin/main
//   node scripts/migration-numbers.mjs --base <ref> --head <ref>   # two git refs, no checkout
//   (CI on a pull_request merge commit: --base HEAD^1, the main it was built on)
//
// Exits 1 with one line per problem (each says what to renumber to), 0 when all is well.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DIR = 'app/drizzle';
const SQL = /^(\d{4})_[a-z0-9_]+\.sql$/;
const pad = (n) => String(n).padStart(4, '0');

/** `{ number, tag }` for each well-named .sql name, plus `bad` for .sql names that aren't. */
export function parseNames(names) {
  const migrations = [];
  const bad = [];
  for (const name of names) {
    if (!name.endsWith('.sql')) continue;
    const m = SQL.exec(name);
    if (m) migrations.push({ number: Number(m[1]), tag: name.slice(0, -4) });
    else bad.push(name);
  }
  migrations.sort((a, b) => a.number - b.number || a.tag.localeCompare(b.tag));
  return { migrations, bad };
}

/**
 * Problems in one tree. `tree` is `{ sqlNames, journal (parsed JSON or null), migrationsJs (text or
 * null), snapshotNames }`.
 */
export function checkTree({ sqlNames, journal, migrationsJs, snapshotNames }) {
  const problems = [];
  const { migrations, bad } = parseNames(sqlNames);
  for (const name of bad) problems.push(`${DIR}/${name}: not named NNNN_lowercase_tag.sql`);

  const seen = new Map();
  for (const { number, tag } of migrations) {
    if (seen.has(number)) problems.push(`${DIR}/${tag}.sql: ${pad(number)} is also ${seen.get(number)}.sql (duplicate number)`);
    else seen.set(number, tag);
  }
  const numbers = [...seen.keys()];
  numbers.forEach((n, i) => {
    if (n !== i) problems.push(`${DIR}/${seen.get(n)}.sql: expected ${pad(i)} here (numbers must run 0000, 0001, … with no gaps)`);
  });

  const tags = migrations.map((m) => m.tag);
  const entries = Array.isArray(journal?.entries) ? journal.entries : null;
  if (!entries) problems.push(`${DIR}/meta/_journal.json: missing or has no entries list`);
  else {
    const jt = entries.map((e) => e?.tag);
    entries.forEach((e, i) => {
      if (e?.idx !== i) problems.push(`${DIR}/meta/_journal.json: entry ${i} (${e?.tag}) has idx ${e?.idx}, expected ${i}`);
    });
    if (jt.length !== tags.length || jt.some((t, i) => t !== tags[i])) {
      problems.push(`${DIR}/meta/_journal.json: lists [${jt.join(', ')}] but the .sql files are [${tags.join(', ')}]`);
    }
  }

  if (typeof migrationsJs !== 'string') problems.push(`${DIR}/migrations.js: missing`);
  else {
    for (const tag of tags) {
      const id = `m${tag.slice(0, 4)}`;
      if (!migrationsJs.includes(`import ${id} from './${tag}.sql';`)) problems.push(`${DIR}/migrations.js: no "import ${id} from './${tag}.sql';"`);
      if (!new RegExp(`(^|[\\s{,])${id}\\s*(,|\\s*})`, 'm').test(migrationsJs.slice(migrationsJs.indexOf('migrations:')))) {
        problems.push(`${DIR}/migrations.js: ${id} isn't in the exported migrations`);
      }
    }
    const imported = [...migrationsJs.matchAll(/import \w+ from '\.\/([^']+)\.sql';/g)].map((m) => m[1]);
    for (const t of imported) if (!tags.includes(t)) problems.push(`${DIR}/migrations.js: imports ./${t}.sql, which doesn't exist`);
  }

  for (const n of numbers) {
    if (!snapshotNames.includes(`${pad(n)}_snapshot.json`)) problems.push(`${DIR}/meta/${pad(n)}_snapshot.json: missing (run drizzle-kit generate)`);
  }
  return problems;
}

/**
 * Problems with the branch's numbering against main. `mainNames` and `headNames` are the .sql names
 * on each side. A migration the branch has and main doesn't must be numbered after main's last.
 */
export function checkBranch(mainNames, headNames) {
  const main = parseNames(mainNames).migrations;
  const mainTags = new Set(main.map((m) => m.tag));
  const last = main.length ? Math.max(...main.map((m) => m.number)) : -1;
  const added = parseNames(headNames).migrations.filter((m) => !mainTags.has(m.tag));
  const problems = [];
  added.forEach(({ number, tag }, i) => {
    const want = last + 1 + i;
    if (number !== want) {
      const clash = main.find((m) => m.number === number);
      const why = clash ? `main already has ${pad(number)} (${clash.tag})` : `main's last is ${pad(last)}`;
      problems.push(`${DIR}/${tag}.sql: ${why}: renumber to ${pad(want)}`);
    }
  });
  return { problems, added: added.map((m) => m.tag), last };
}

/**
 * Migrations on main are append-only. `mainBlobs` and `headBlobs` map .sql name → git blob id;
 * `forkNames` are the .sql names where the branch left main (the merge base): a main migration
 * missing from the branch was deleted or renamed by it if the fork had it, else the branch is behind.
 */
export function checkAppendOnly(mainBlobs, headBlobs, forkNames) {
  const problems = [];
  const fork = new Set(forkNames);
  for (const [name, blob] of Object.entries(mainBlobs)) {
    if (!name.endsWith('.sql')) continue;
    if (name in headBlobs) {
      if (headBlobs[name] !== blob) problems.push(`${DIR}/${name} is on main and was edited: migrations on main are append-only, so revert it and add a new migration`);
      continue;
    }
    // Only a migration the branch started with can have been renamed or deleted by it
    if (!fork.has(name)) {
      problems.push(`${DIR}/${name} is on main but not on this branch: merge origin/main first`);
      continue;
    }
    const renamed = Object.keys(headBlobs).find((n) => headBlobs[n] === blob && !(n in mainBlobs));
    if (renamed) problems.push(`${DIR}/${name} is on main and was renamed to ${renamed}: migrations on main are append-only, so restore the name`);
    else problems.push(`${DIR}/${name} is on main and was deleted: migrations on main are append-only, so restore it`);
  }
  return problems;
}

/** The git blob id of some bytes, as `git hash-object` computes it. */
export const blobId = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** The migration files of a git ref (no checkout). */
export function treeFromGit(ref, gitFn = git) {
  // An unknown ref must fail, not read as "no migrations" (then every migration would look new).
  // --end-of-options: a ref is never read as an option, whatever it looks like (Security nit, #415)
  gitFn(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  // "<mode> <type> <blob>\t<name>" per entry; a missing directory is an empty list
  const entries = (path) => {
    let out;
    try {
      out = gitFn(['ls-tree', '-z', '--end-of-options', `${ref}:${path}`]);
    } catch {
      return [];
    }
    return out
      .split('\0')
      .filter(Boolean)
      .map((line) => ({ blob: line.split('\t')[0].split(' ')[2], name: line.slice(line.indexOf('\t') + 1) }));
  };
  const show = (path) => {
    try {
      return gitFn(['show', '--end-of-options', `${ref}:${path}`]);
    } catch {
      return null;
    }
  };
  const top = entries(DIR);
  return {
    sqlNames: top.map((e) => e.name),
    sqlBlobs: Object.fromEntries(top.filter((e) => e.name.endsWith('.sql')).map((e) => [e.name, e.blob])),
    journal: parseJson(show(`${DIR}/meta/_journal.json`)),
    migrationsJs: show(`${DIR}/migrations.js`),
    snapshotNames: entries(`${DIR}/meta`).map((e) => e.name),
  };
}

/** The migration files of a working tree. */
export function treeFromFs(root) {
  const dir = join(root, DIR);
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
  const sqlNames = existsSync(dir) ? readdirSync(dir) : [];
  return {
    sqlNames,
    sqlBlobs: Object.fromEntries(sqlNames.filter((n) => n.endsWith('.sql')).map((n) => [n, blobId(readFileSync(join(dir, n)))])),
    journal: parseJson(read(join(dir, 'meta/_journal.json'))),
    migrationsJs: read(join(dir, 'migrations.js')),
    snapshotNames: existsSync(join(dir, 'meta')) ? readdirSync(join(dir, 'meta')) : [],
  };
}

function parseJson(text) {
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Runs every check; returns `{ problems, summary }`. */
export function run({ base = 'origin/main', head = null, root = process.cwd(), gitFn = git } = {}) {
  const headTree = head ? treeFromGit(head, gitFn) : treeFromFs(root);
  const mainTree = treeFromGit(base, gitFn);
  // Where the branch left main: tells "deleted by the branch" from "not merged yet"
  const fork = gitFn(['merge-base', '--end-of-options', base, head ?? 'HEAD']).trim();
  const forkTree = treeFromGit(fork, gitFn);
  const problems = [...checkTree(headTree)];
  const branch = checkBranch(mainTree.sqlNames, headTree.sqlNames);
  problems.push(...branch.problems);
  problems.push(...checkAppendOnly(mainTree.sqlBlobs, headTree.sqlBlobs, forkTree.sqlNames));
  const summary = branch.added.length ? `${branch.added.length} new after ${pad(branch.last)} (${branch.added.join(', ')})` : `none new (main's last is ${pad(branch.last)})`;
  return { problems, summary };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  let result;
  try {
    result = run({ base: opt('--base') ?? 'origin/main', head: opt('--head') ?? null });
  } catch (e) {
    console.error(`migration-numbers: could not read the migrations: ${String(e.message ?? e).split('\n')[0]}`);
    process.exit(1);
  }
  // JSON.stringify keeps every name on one line, so nothing in it can start a workflow command
  for (const p of result.problems) console.error(`migration-numbers: ${JSON.stringify(p).slice(1, -1)}`);
  if (result.problems.length) process.exit(1);
  console.log(`migration-numbers: ok, ${result.summary}`);
}
