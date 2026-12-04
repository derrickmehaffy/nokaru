// Run with: node --test scripts/promote-merge.test.mjs
// A real clone of a throwaway bare "origin" (main, production, refs/pull/N/head); the GitHub API
// is faked, and so is `gh` for the end-to-end runs.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { check, gitTools, Refused, WORKFLOW } from './promote-merge.mjs';

const SH = fileURLToPath(new URL('./promote-merge.sh', import.meta.url));
const REPO = 'owner/nokaru';
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };

function setup() {
  const origin = tmp('pm-origin-');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const work = tmp('pm-work-');
  const g = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8' }).trim();
  execFileSync('git', ['clone', '-q', origin, work]);
  g('config', 'user.email', 'ci@example.invalid');
  g('config', 'user.name', 'CI test');
  g('config', 'commit.gpgsign', 'false');
  const commit = (msg, files) => {
    for (const [f, body] of Object.entries(files)) writeFileSync(join(work, f), body);
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const tree = (sha) => g('rev-parse', `${sha}^{tree}`);
  const commitTree = (t, parents) => g('commit-tree', t, ...parents.flatMap((p) => ['-p', p]), '-m', 'x');
  const push = (...refspecs) => g('push', '-q', 'origin', ...refspecs);
  return { work, g, commit, tree, commitTree, push };
}

describe('promote-merge check', () => {
  let t, c0, c1, c2, routes, pull, status, run;
  const api = (path) => {
    if (!routes.has(path)) throw new Error(`unexpected API call ${path}`);
    return structuredClone(routes.get(path));
  };
  const serve = () => {
    routes = new Map([
      [`repos/${REPO}/pulls/9`, pull],
      [`repos/${REPO}/commits/${pull.head.sha}/status`, { statuses: [status] }],
      [`repos/${REPO}/actions/runs/555`, run],
    ]);
  };
  const go = () => { serve(); return check({ api, git: gitTools(t.work), repo: REPO, pr: '9' }); };
  const refused = (re) => assert.throws(go, (e) => e instanceof Refused && re.test(e.message));

  beforeEach(() => {
    t = setup();
    c0 = t.commit('init', { 'a.txt': 'a0\n' });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c1 = t.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    c2 = t.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    pull = { state: 'open', base: { ref: 'production' }, head: { ref: `promote/${c2.slice(0, 7)}`, sha: c2, repo: { full_name: REPO } } };
    status = { context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` };
    run = {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'production', head_sha: c0, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    };
  });

  it('passes a genuine promotion status on a main commit, and returns the head to pin', () => {
    assert.equal(go(), c2);
  });

  for (const event of ['push', 'workflow_dispatch']) {
    it(`accepts a ${event} run of production's promotion.yml`, () => {
      run.event = event;
      assert.equal(go(), c2);
    });
  }

  it('accepts a run of an earlier production commit (production only grows by promotions)', () => {
    const p1 = t.commitTree(t.tree(c1), [c0, c1]);
    t.push(`${p1}:refs/heads/production`);
    pull.head.sha = c2;
    assert.equal(go(), c2);
  });

  for (const [what, change, re] of [
    ['the status is pending', () => { status.state = 'pending'; }, /is pending, not success/],
    ['the status is missing', () => { status.context = 'qa-gate'; }, /is missing, not success/],
    ['the status links another host', () => { status.target_url = `https://evil.example/${REPO}/actions/runs/555`; }, /does not link a workflow run/],
    ['the status link has more after the run id', () => { status.target_url += '/../../../x'; }, /does not link a workflow run/],
    ['the status links another repo\'s run', () => { status.target_url = 'https://github.com/someone/fork/actions/runs/555'; }, /does not link a workflow run/],
    ['the run is in another repository', () => { run.repository.full_name = 'someone/fork'; }, /not in this repository/],
    ['the run came from a fork', () => { run.head_repository.full_name = 'someone/fork'; }, /came from a fork/],
    ['the run is a copy of the workflow under another name', () => { run.path = '.github/workflows/promotion-copy.yml'; }, /promotion-copy\.yml, not/],
    ['the run is a promotion.yml copy run on push from another branch', () => { run.event = 'push'; run.head_branch = 'sneaky'; }, /used sneaky's workflow, not production's/],
    ['the run is a pull_request run (the PR\'s own workflow)', () => { run.event = 'pull_request'; }, /was a pull_request event/],
    ['the run failed', () => { run.conclusion = 'failure'; }, /conclusion is failure/],
    ['the run says production, but its commit is not on production', () => { run.head_sha = c1; }, /workflow commit is not on production/],
    ['the run\'s commit is unknown', () => { run.head_sha = 'f'.repeat(40); }, /workflow commit is not on production/],
    ['the PR is into main', () => { pull.base.ref = 'main'; }, /is not into production/],
    ['the PR is closed', () => { pull.state = 'closed'; }, /is not open/],
    ['the PR comes from a fork', () => { pull.head.repo.full_name = 'someone/fork'; }, /comes from a fork/],
  ]) {
    it(`refuses when ${what}`, () => {
      change();
      refused(re);
    });
  }

  it('refuses a non-digit PR number without any API call', () => {
    assert.throws(() => check({ api: () => { throw new Error('no call'); }, git: gitTools(t.work), repo: REPO, pr: '9; rm -rf /' }), Refused);
  });

  it('refuses a head that is not on main and not a sync', () => {
    t.g('switch', '-q', '-c', 'side');
    const side = t.commit('sneak', { 'a.txt': 'evil\n' });
    t.push(`+${side}:refs/pull/9/head`);
    pull.head.sha = side;
    refused(/not on main, and not a sync/);
  });

  it('accepts a sync (main tree, parents main commit and production head), refuses a sync with another tree', () => {
    const sync = t.commitTree(t.tree(c2), [c2, c0]);
    t.push(`+${sync}:refs/pull/9/head`);
    pull.head.sha = sync;
    assert.equal(go(), sync);
    const notOnProd = t.commitTree(t.tree(c2), [c2, c1]); // second parent isn't production's head
    t.push(`+${notOnProd}:refs/pull/9/head`);
    pull.head.sha = notOnProd;
    refused(/not a sync/);
    const bad = t.commitTree(t.tree(c1), [c2, c0]);
    t.push(`+${bad}:refs/pull/9/head`);
    pull.head.sha = bad;
    refused(/not a sync/);
  });

  it('accepts a rollback branch with one commit on production\'s head, refuses one elsewhere', () => {
    const p1 = t.commitTree(t.tree(c2), [c0, c2]);
    t.push(`${p1}:refs/heads/production`);
    const rb = t.commitTree(t.tree(c0), [p1]);
    t.push(`+${rb}:refs/pull/9/head`);
    Object.assign(pull.head, { ref: 'rollback/c0', sha: rb });
    assert.equal(go(), rb);
    const off = t.commitTree(t.tree(c0), [c1]);
    t.push(`+${off}:refs/pull/9/head`);
    pull.head.sha = off;
    refused(/rollback must be one commit on production's head/);
  });
});

describe('promote-merge.sh end to end (fake gh)', () => {
  // Fake gh: `api <path>` prints $FAKE_API/<path with / ? = & as _>.json; `pr merge` is logged
  const FAKE_GH = `#!/usr/bin/env bash
if [ "$1" = api ]; then f="$FAKE_API/$(printf '%s' "$2" | tr '/?=&' '____').json"; [ -f "$f" ] && cat "$f" && exit 0; echo "fake gh: no $2" >&2; exit 1; fi
printf '%s\\n' "$@" > "$FAKE_API/merge.log"
`;
  let t, c0, c2, fake, bin;
  const put = (path, body) => writeFileSync(join(fake, `${path.replace(/[/?=&]/g, '_')}.json`), JSON.stringify(body));
  const runSh = (args, env = {}) => spawnSync('bash', [SH, ...args], {
    cwd: t.work, encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, FAKE_API: fake, NOKARU_REPO: REPO, ...env },
  });

  beforeEach(() => {
    t = setup();
    c0 = t.commit('init', { 'a.txt': 'a0\n' });
    t.push('HEAD:refs/heads/main', 'HEAD:refs/heads/production');
    c2 = t.commit('feat: two (#2)', { 'a.txt': 'a2\n' });
    t.push('HEAD:refs/heads/main', `${c2}:refs/pull/9/head`);
    fake = tmp('pm-fake-');
    bin = tmp('pm-bin-');
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    put(`repos/${REPO}/pulls/9`, { state: 'open', base: { ref: 'production' }, head: { ref: 'promote/x', sha: c2, repo: { full_name: REPO } } });
    put(`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'success', target_url: `https://github.com/${REPO}/actions/runs/555` }] });
    put(`repos/${REPO}/actions/runs/555`, {
      path: WORKFLOW, event: 'pull_request_target', head_branch: 'production', head_sha: c0, conclusion: 'success',
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
    });
  });

  it('merges with a merge commit pinned to the checked head', () => {
    const r = runSh(['9']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readFileSync(join(fake, 'merge.log'), 'utf8').trim().split('\n'),
      ['pr', 'merge', '9', '--repo', REPO, '--merge', '--match-head-commit', c2]);
  });

  it('refuses with exit 2 and never merges', () => {
    put(`repos/${REPO}/commits/${c2}/status`, { statuses: [{ context: 'promotion', state: 'failure', target_url: `https://github.com/${REPO}/actions/runs/555` }] });
    const r = runSh(['9']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^REFUSED: the promotion status on .* is failure/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });

  it('DRY_RUN=1 checks without merging', () => {
    const r = runSh(['9'], { DRY_RUN: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would merge #9/);
    assert.equal(existsSync(join(fake, 'merge.log')), false);
  });
});
