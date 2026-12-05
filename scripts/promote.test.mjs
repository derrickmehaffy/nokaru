// Run with: node --test scripts/promote.test.mjs
// Runs scripts/promote.sh in a real clone of a throwaway bare "origin", with a fake `gh` on PATH.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./promote.sh', import.meta.url));
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };

// Fake gh: logs its argv (one per line) and copies the --body-file it was given
const FAKE_GH = `#!/usr/bin/env bash
printf '%s\\n' "$@" > "$FAKE_LOG"
prev=
for a in "$@"; do [ "$prev" = --body-file ] && cp "$a" "$FAKE_LOG.body"; prev=$a; done
echo https://github.com/owner/nokaru/pull/900
`;

function setup() {
  const origin = tmp('promote-origin-');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const work = tmp('promote-work-');
  const g = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8' }).trim();
  execFileSync('git', ['clone', '-q', origin, work]);
  g('config', 'user.email', 'ci@example.invalid');
  g('config', 'user.name', 'CI test');
  g('config', 'commit.gpgsign', 'false');
  const commit = (msg, files) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      writeFileSync(join(work, f), body);
    }
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const tree = (sha) => g('rev-parse', `${sha}^{tree}`);
  const commitTree = (t, parents, msg = 'x') => g('commit-tree', t, ...parents.flatMap((p) => ['-p', p]), '-m', msg);
  const push = (...refspecs) => g('push', '-q', 'origin', ...refspecs);
  const remote = (ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: origin, encoding: 'utf8' }).stdout.trim();
  const bin = tmp('promote-bin-');
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  chmodSync(join(bin, 'gh'), 0o755);
  const run = (args = [], env = {}) => {
    const log = join(bin, `log-${Math.random().toString(36).slice(2)}`);
    const r = spawnSync('bash', [SCRIPT, ...args], {
      cwd: work, encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: work, FAKE_LOG: log, GIT_CONFIG_NOSYSTEM: '1', ...env },
    });
    return {
      status: r.status, stdout: r.stdout, stderr: r.stderr,
      gh: existsSync(log) ? readFileSync(log, 'utf8').split('\n') : null,
      body: existsSync(`${log}.body`) ? readFileSync(`${log}.body`, 'utf8') : '',
    };
  };
  return { g, commit, tree, commitTree, push, remote, run };
}

describe('promote.sh', () => {
  let t, c0, c1, c2;
  beforeEach(() => {
    t = setup();
    c0 = t.commit('init', { 'a.txt': 'a0\n', 'server/s.ts': 's0\n', 'app/x.ts': 'x0\n' });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    // the server change is the older one, so "server first" is a real reordering of git log's newest-first
    c1 = t.commit('feat(server): one (#1)', { 'server/s.ts': 's1\n' });
    c2 = t.commit('feat(app): two (#2)', { 'app/x.ts': 'x1\n' });
    t.push('HEAD:refs/heads/main');
  });

  it('opens an ordinary promotion of main\'s head: branch at the main commit itself, PR into production', () => {
    const r = t.run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t.remote(`refs/heads/promote/${c2.slice(0, 7)}`), c2);
    assert.deepEqual(r.gh.slice(0, 11), ['pr', 'create', '--repo', 'derrickmehaffy/nokaru', '--base', 'production',
      '--head', `promote/${c2.slice(0, 7)}`, '--title', `chore(release): promote ${c2.slice(0, 7)} to production`, '--body-file']);
    assert.match(r.body, /ordinary promotion/);
    assert.match(r.body, /scripts\/promote-merge\.sh/);
    // server and site first, then the rest
    const items = r.body.split('\n').filter((l) => l.startsWith('- '));
    assert.deepEqual(items, ['- feat(server): one (#1) (server)', '- feat(app): two (#2) (app)']);
  });

  it('promotes an earlier main commit when asked', () => {
    const r = t.run([c1]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t.remote(`refs/heads/promote/${c1.slice(0, 7)}`), c1);
    assert.doesNotMatch(r.body, /two/);
  });

  it('refuses a commit that is not on main (exit 2), pushing nothing', () => {
    t.g('switch', '-q', '-c', 'side');
    const side = t.commit('sneak', { 'a.txt': 'evil\n' });
    t.push('HEAD:refs/heads/side');
    const r = t.run([side]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not on main/);
    assert.equal(r.gh, null);
    assert.equal(t.remote(`refs/heads/promote/${side.slice(0, 7)}`), '');
  });

  it('refuses what production already has (exit 2)', () => {
    const r = t.run([c0]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /already has/);
  });

  it('refuses something that is not a commit (exit 2)', () => {
    assert.equal(t.run(['no-such-ref']).status, 2);
    assert.equal(t.run(['--upload-pack=touch /tmp/x']).status, 2);
  });

  it('refuses when production does not exist yet (exit 2)', () => {
    t.push(':refs/heads/production');
    const r = t.run();
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no production branch/);
  });

  it('refuses when the branch already exists (exit 2)', () => {
    t.push(`${c2}:refs/heads/promote/${c2.slice(0, 7)}`);
    const r = t.run();
    assert.equal(r.status, 2);
    assert.match(r.stderr, /already exists/);
    assert.equal(r.gh, null);
  });

  it('DRY_RUN=1 pushes nothing and opens nothing', () => {
    const r = t.run([], { DRY_RUN: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would push/);
    assert.equal(r.gh, null);
    assert.equal(t.remote(`refs/heads/promote/${c2.slice(0, 7)}`), '');
  });

  describe('after a rollback', () => {
    let prod;
    beforeEach(() => {
      // production: promotion of c2, then a merged rollback to c0's tree
      const p1 = t.commitTree(t.tree(c2), [c0, c2], 'promote c2');
      const rb = t.commitTree(t.tree(c0), [p1], 'rollback');
      prod = t.commitTree(t.tree(rb), [p1, rb], 'merge rollback');
      t.push(`+${prod}:refs/heads/production`);
    });

    for (const [what, files] of [
      ['a fix elsewhere (the merge would keep the revert)', { 'a.txt': 'a3\n' }],
      ['a fix to the reverted lines (the merge would conflict)', { 'app/x.ts': 'x3\n' }],
    ]) {
      it(`opens a sync promotion after ${what}`, () => {
        const c3 = t.commit('fix: forward (#3)', files);
        t.push('HEAD:refs/heads/main');
        const r = t.run();
        assert.equal(r.status, 0, r.stderr);
        const head = t.remote(`refs/heads/promote/${c3.slice(0, 7)}-sync`);
        assert.ok(head, 'sync branch pushed');
        assert.equal(t.g('rev-parse', `${head}^{tree}`), t.tree(c3), 'tree is the main commit\'s');
        assert.deepEqual(t.g('rev-list', '--parents', '-n', '1', head).split(' ').slice(1), [c3, prod], 'parents: main commit, production');
        const merged = t.g('merge-tree', '--write-tree', prod, head).split('\n')[0];
        assert.equal(merged, t.tree(c3), 'merging it leaves production equal to main');
        assert.match(r.body, /sync promotion/);
        assert.ok(r.gh.includes(`promote/${c3.slice(0, 7)}-sync`));
      });
    }
  });

  it('NOKARU_REPO overrides the repository', () => {
    const r = t.run([], { NOKARU_REPO: 'nokaru-app/nokaru' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.gh.includes('nokaru-app/nokaru'));
  });
});
