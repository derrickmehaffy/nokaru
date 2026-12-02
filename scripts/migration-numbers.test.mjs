// Run with: node --test scripts/migration-numbers.test.mjs
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { checkTree, checkBranch, checkAppendOnly, blobId, parseNames, treeFromFs, treeFromGit } from './migration-numbers.mjs';

const SCRIPT = fileURLToPath(new URL('./migration-numbers.mjs', import.meta.url));

/** A consistent tree for these tags, as drizzle-kit writes it. */
function tree(tags) {
  const imports = tags.map((t) => `import m${t.slice(0, 4)} from './${t}.sql';`).join('\n');
  const list = tags.map((t) => `m${t.slice(0, 4)}`).join(',\n');
  return {
    sqlNames: tags.map((t) => `${t}.sql`),
    journal: { version: '7', dialect: 'sqlite', entries: tags.map((tag, idx) => ({ idx, version: '6', when: 1 + idx, tag, breakpoints: true })) },
    migrationsJs: `import journal from './meta/_journal.json';\n${imports}\n\n  export default {\n    journal,\n    migrations: {\n      ${list}\n    }\n  }\n`,
    snapshotNames: [...tags.map((t) => `${t.slice(0, 4)}_snapshot.json`), '_journal.json'],
  };
}
const MAIN = ['0000_sour_terrax', '0001_workout_sessions', '0002_gyms'];
const names = (tags) => tags.map((t) => `${t}.sql`);

describe('parseNames', () => {
  it('reads NNNN_tag.sql, ignores other files, and flags badly named .sql', () => {
    const { migrations, bad } = parseNames(['0001_b.sql', '0000_a.sql', 'migrations.js', 'meta', '12_x.sql', '0003_Upper.sql', '0004-dash.sql']);
    assert.deepEqual(migrations, [{ number: 0, tag: '0000_a' }, { number: 1, tag: '0001_b' }]);
    assert.deepEqual(bad, ['12_x.sql', '0003_Upper.sql', '0004-dash.sql']);
  });
});

describe('checkTree', () => {
  it('passes a consistent tree', () => {
    // Not the real app/drizzle: checking the repo itself in CI is a proposed repo-hygiene step
    // (the PM's call), not something these unit tests should do behind its back
    assert.deepEqual(checkTree(tree(MAIN)), []);
  });

  it('treeFromFs reads a working tree, and an absent app/drizzle as empty', () => {
    const t = treeFromFs(fileURLToPath(new URL('..', import.meta.url)));
    assert.ok(t.sqlNames.includes('0000_sour_terrax.sql'));
    assert.equal(typeof t.migrationsJs, 'string');
    assert.deepEqual(treeFromFs(tmpdir()), { sqlNames: [], sqlBlobs: {}, journal: null, migrationsJs: null, snapshotNames: [] });
  });

  it('flags a duplicate number (the 0018 clash)', () => {
    const t = tree([...MAIN, '0003_plates', '0004_recipes']);
    t.sqlNames.push('0003_other.sql');
    const p = checkTree(t);
    assert.ok(p.some((x) => /0003_plates\.sql: 0003 is also 0003_other\.sql \(duplicate number\)|0003_other\.sql: 0003 is also 0003_plates\.sql/.test(x)), p.join('\n'));
  });

  it('flags a gap', () => {
    const p = checkTree(tree([...MAIN, '0004_skip']));
    assert.ok(p.some((x) => /0004_skip\.sql: expected 0003 here/.test(x)), p.join('\n'));
  });

  it('flags a badly named .sql file', () => {
    const t = tree(MAIN);
    t.sqlNames.push('3_bad.sql');
    assert.ok(checkTree(t).some((x) => /3_bad\.sql: not named NNNN_lowercase_tag\.sql/.test(x)));
  });

  it('flags a journal that is missing an entry, out of order, or with a wrong idx', () => {
    let t = tree(MAIN);
    t.journal.entries.pop();
    assert.ok(checkTree(t).some((x) => /_journal\.json: lists \[0000_sour_terrax, 0001_workout_sessions\] but the \.sql files are/.test(x)));
    t = tree(MAIN);
    [t.journal.entries[1].tag, t.journal.entries[2].tag] = [t.journal.entries[2].tag, t.journal.entries[1].tag];
    assert.ok(checkTree(t).some((x) => /_journal\.json: lists/.test(x)));
    t = tree(MAIN);
    t.journal.entries[2].idx = 5;
    assert.ok(checkTree(t).some((x) => /entry 2 \(0002_gyms\) has idx 5, expected 2/.test(x)));
    t = tree(MAIN);
    t.journal = null;
    assert.ok(checkTree(t).some((x) => /_journal\.json: missing or has no entries list/.test(x)));
  });

  it('flags migrations.js without the import, without the export, or importing a missing file', () => {
    let t = tree(MAIN);
    t.migrationsJs = t.migrationsJs.replace("import m0002 from './0002_gyms.sql';\n", '');
    assert.ok(checkTree(t).some((x) => /no "import m0002 from '\.\/0002_gyms\.sql';"/.test(x)));
    t = tree(MAIN);
    t.migrationsJs = t.migrationsJs.replace(',\nm0002', '');
    assert.ok(checkTree(t).some((x) => /m0002 isn't in the exported migrations/.test(x)), checkTree(t).join('\n'));
    t = tree(MAIN);
    t.migrationsJs = t.migrationsJs.replace("import journal", "import m0009 from './0009_ghost.sql';\nimport journal");
    assert.ok(checkTree(t).some((x) => /imports \.\/0009_ghost\.sql, which doesn't exist/.test(x)));
    t = tree(MAIN);
    t.migrationsJs = null;
    assert.ok(checkTree(t).some((x) => /migrations\.js: missing/.test(x)));
  });

  it("doesn't take m0001 in an import line as the export", () => {
    const t = tree(MAIN);
    t.migrationsJs = t.migrationsJs.replace('m0000,\nm0001,\nm0002', 'm0000,\nm0002');
    assert.ok(checkTree(t).some((x) => /m0001 isn't in the exported migrations/.test(x)));
  });

  it('flags a missing snapshot', () => {
    const t = tree(MAIN);
    t.snapshotNames = t.snapshotNames.filter((n) => n !== '0001_snapshot.json');
    assert.ok(checkTree(t).some((x) => /meta\/0001_snapshot\.json: missing/.test(x)));
  });
});

describe('checkBranch', () => {

  it('passes a branch whose new migrations follow main', () => {
    assert.deepEqual(checkBranch(names(MAIN), names([...MAIN, '0003_a'])).problems, []);
    assert.deepEqual(checkBranch(names(MAIN), names([...MAIN, '0003_a', '0004_b'])).problems, []);
    assert.deepEqual(checkBranch(names(MAIN), names(MAIN)).problems, []);
  });

  it('says what to renumber to when main took the number first (the 0018 clash)', () => {
    const main = names([...MAIN, '0003_plates']);
    const r = checkBranch(main, names([...MAIN, '0003_recipes']));
    assert.deepEqual(r.problems, ['app/drizzle/0003_recipes.sql: main already has 0003 (0003_plates): renumber to 0004']);
    // after merging main, both 0003s are in the tree
    const merged = checkBranch(main, names([...MAIN, '0003_plates', '0003_recipes']));
    assert.deepEqual(merged.problems, ['app/drizzle/0003_recipes.sql: main already has 0003 (0003_plates): renumber to 0004']);
  });

  it('flags a branch that skips ahead, and numbers several new ones in order', () => {
    assert.deepEqual(checkBranch(names(MAIN), names([...MAIN, '0005_far'])).problems, ["app/drizzle/0005_far.sql: main's last is 0002: renumber to 0003"]);
    assert.deepEqual(checkBranch(names(MAIN), names([...MAIN, '0003_a', '0005_b'])).problems, ["app/drizzle/0005_b.sql: main's last is 0002: renumber to 0004"]);
  });

  it('reports what it added for the summary', () => {
    const r = checkBranch(names(MAIN), names([...MAIN, '0003_a']));
    assert.deepEqual([r.added, r.last], [['0003_a'], 2]);
  });
});

describe('checkAppendOnly', () => {
  const main = { '0000_a.sql': 'b0', '0001_b.sql': 'b1' };

  it('passes when every main migration is on the branch unchanged, new ones or not', () => {
    assert.deepEqual(checkAppendOnly(main, { ...main }, Object.keys(main)), []);
    assert.deepEqual(checkAppendOnly(main, { ...main, '0002_c.sql': 'b2' }, Object.keys(main)), []);
  });

  it('fails an edited main migration', () => {
    assert.deepEqual(checkAppendOnly(main, { ...main, '0001_b.sql': 'changed' }, Object.keys(main)), [
      'app/drizzle/0001_b.sql is on main and was edited: migrations on main are append-only, so revert it and add a new migration',
    ]);
  });

  it('fails a renamed main migration, naming the new name', () => {
    assert.deepEqual(checkAppendOnly(main, { '0000_a.sql': 'b0', '0001_renamed.sql': 'b1' }, Object.keys(main)), [
      'app/drizzle/0001_b.sql is on main and was renamed to 0001_renamed.sql: migrations on main are append-only, so restore the name',
    ]);
  });

  it('fails a deleted main migration, but tells a branch that is only behind to merge main', () => {
    assert.deepEqual(checkAppendOnly(main, { '0000_a.sql': 'b0' }, Object.keys(main)), [
      'app/drizzle/0001_b.sql is on main and was deleted: migrations on main are append-only, so restore it',
    ]);
    assert.deepEqual(checkAppendOnly(main, { '0000_a.sql': 'b0' }, ['0000_a.sql']), [
      'app/drizzle/0001_b.sql is on main but not on this branch: merge origin/main first',
    ]);
  });

  it("a branch that's behind isn't 'renamed' just because its new migration has the same bytes", () => {
    assert.deepEqual(checkAppendOnly(main, { '0000_a.sql': 'b0', '0001_mine.sql': 'b1' }, ['0000_a.sql']), [
      'app/drizzle/0001_b.sql is on main but not on this branch: merge origin/main first',
    ]);
  });

  it("doesn't take another main migration with the same bytes as a rename", () => {
    const same = { '0000_a.sql': 'x', '0001_b.sql': 'x' };
    assert.deepEqual(checkAppendOnly(same, { '0000_a.sql': 'x' }, Object.keys(same)), [
      'app/drizzle/0001_b.sql is on main and was deleted: migrations on main are append-only, so restore it',
    ]);
  });

  it('ignores non-.sql entries', () => {
    assert.deepEqual(checkAppendOnly({ ...main, 'migrations.js': 'j' }, { ...main }, Object.keys(main)), []);
  });
});

describe('blobId', () => {
  it('matches git hash-object', () => {
    const want = execFileSync('git', ['hash-object', '--stdin'], { input: 'SELECT 1;\n', encoding: 'utf8' }).trim();
    assert.equal(blobId(Buffer.from('SELECT 1;\n')), want);
    assert.equal(blobId(Buffer.alloc(0)), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });
});

describe('git refs and the CLI', () => {
  let base;
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  before(() => {
    base = mkdtempSync(join(tmpdir(), 'migration-numbers-'));
  });
  after(() => rmSync(base, { recursive: true, force: true }));

  const writeTree = (root, t, sqlBody = 'SELECT 1;\n') => {
    const dir = join(root, 'app/drizzle');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'meta'), { recursive: true });
    for (const n of t.sqlNames) writeFileSync(join(dir, n), sqlBody);
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(t.journal, null, 2));
    writeFileSync(join(dir, 'migrations.js'), t.migrationsJs);
    for (const n of t.snapshotNames) if (n !== '_journal.json') writeFileSync(join(dir, 'meta', n), '{}');
  };
  /** A repo whose `main` has `mainTags` and whose `feature` has `featureTags`. */
  const repo = (mainTags, featureTags) => {
    const root = mkdtempSync(join(base, 'r-'));
    const git = (...a) => execFileSync('git', a, { cwd: root, env, stdio: 'pipe', encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    writeTree(root, tree(mainTags));
    git('add', '-A');
    git('commit', '-q', '-m', 'main');
    git('checkout', '-q', '-b', 'feature');
    writeTree(root, tree(featureTags));
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'feature');
    return root;
  };
  const cli = (cwd, ...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('reads a ref without checking it out', () => {
    const root = repo(MAIN, [...MAIN, '0003_a']);
    const gitFn = (a) => execFileSync('git', a, { cwd: root, env, encoding: 'utf8' });
    const t = treeFromGit('main', gitFn);
    assert.deepEqual(t.sqlNames.filter((n) => n.endsWith('.sql')), names(MAIN));
    assert.deepEqual(checkTree(t), []);
    assert.equal(treeFromGit('feature', gitFn).journal.entries.length, 4);
  });

  it('CLI passes the next number, working tree vs a base ref', () => {
    const r = cli(repo(MAIN, [...MAIN, '0003_a']), '--base', 'main');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /migration-numbers: ok, 1 new after 0002 \(0003_a\)/);
  });

  it('CLI fails a clash with "renumber to", and so does --head on a ref', () => {
    const root = repo([...MAIN, '0003_plates'], [...MAIN, '0003_recipes']);
    let r = cli(root, '--base', 'main');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /migration-numbers: app\/drizzle\/0003_recipes\.sql: main already has 0003 \(0003_plates\): renumber to 0004/);
    r = cli(root, '--base', 'main', '--head', 'feature');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /renumber to 0004/);
  });

  it('CLI fails closed on a base ref that does not exist', () => {
    const r = cli(repo(MAIN, MAIN), '--base', 'no-such-ref');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /migration-numbers: could not read the migrations/);
    assert.doesNotMatch(r.out, /ok,/);
  });

  it('CLI fails an edited, a renamed and a deleted main migration (working tree and --head)', () => {
    const root = repo(MAIN, MAIN);
    const git = (...a) => execFileSync('git', a, { cwd: root, env, stdio: 'pipe', encoding: 'utf8' });
    writeFileSync(join(root, 'app/drizzle/0001_workout_sessions.sql'), 'SELECT 2;\n');
    let r = cli(root, '--base', 'main');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0001_workout_sessions\.sql is on main and was edited: migrations on main are append-only/);
    git('commit', '-qam', 'edit');
    r = cli(root, '--base', 'main', '--head', 'feature');
    assert.match(r.out, /0001_workout_sessions\.sql is on main and was edited/);
    git('checkout', '-q', 'main', '--', 'app/drizzle/0001_workout_sessions.sql');
    git('mv', 'app/drizzle/0002_gyms.sql', 'app/drizzle/0002_places.sql');
    r = cli(root, '--base', 'main');
    assert.match(r.out, /0002_gyms\.sql is on main and was renamed to 0002_places\.sql/);
    git('mv', 'app/drizzle/0002_places.sql', 'app/drizzle/0002_gyms.sql');
    git('rm', '-q', 'app/drizzle/0002_gyms.sql');
    r = cli(root, '--base', 'main');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0002_gyms\.sql is on main and was deleted/);
  });

  it('CLI tells a branch behind main to merge it, not that it deleted anything', () => {
    const root = repo(MAIN, [...MAIN, '0003_mine']);
    const git = (...a) => execFileSync('git', a, { cwd: root, env, stdio: 'pipe', encoding: 'utf8' });
    git('checkout', '-q', 'main');
    writeTree(root, tree([...MAIN, '0003_theirs']));
    git('add', '-A');
    git('commit', '-q', '-m', 'main moves on');
    git('checkout', '-q', 'feature');
    const r = cli(root, '--base', 'main');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0003_theirs\.sql is on main but not on this branch: merge origin\/main first/);
    assert.match(r.out, /0003_mine\.sql: main already has 0003 \(0003_theirs\): renumber to 0004/);
    assert.doesNotMatch(r.out, /was deleted/);
  });

  it('a file name with a control character is printed JSON-escaped, never as its own line', () => {
    const root = repo(MAIN, MAIN);
    writeFileSync(join(root, 'app/drizzle', '0003_x\n::error::y.sql'), 'SELECT 1;\n');
    const r = cli(root, '--base', 'main');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0003_x\\n::error::y\.sql: not named/);
    for (const line of r.out.split('\n')) assert.ok(!line.startsWith('::'), line);
  });
});
