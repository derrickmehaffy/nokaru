// Run with: node --test .github/scripts/*.test.mjs
// Real throwaway git repositories, so ancestry, first-parent ranges, trees and test merges are
// git's own answers; only the GitHub API is faked.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, judge, confirm, gitTools, QA_GATE_WORKFLOW, MAX_RANGE } from './promotion.mjs';
import { TRUSTED_ID } from './qa-gate.mjs';

const REPO = 'owner/nokaru';
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'promotion-test-'));
  dirs.push(dir);
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'ci@example.invalid');
  g('config', 'user.name', 'CI test');
  g('config', 'commit.gpgsign', 'false');
  const commit = (msg, files) => {
    for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
    g('add', '-A');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const tree = (sha) => g('rev-parse', `${sha}^{tree}`);
  // A commit with a given tree and parents, like GitHub's merges and the sync/rollback heads
  const commitTree = (treeSha, parents, msg = 'synthetic') => g('commit-tree', treeSha, ...parents.flatMap((p) => ['-p', p]), '-m', msg);
  // GitHub's test merge of `head` into `base`
  const testMerge = (base, head) => {
    const out = execFileSync('git', ['merge-tree', '--write-tree', base, head], { cwd: dir, encoding: 'utf8' }).split('\n')[0].trim();
    const sha = commitTree(out, [base, head], 'test merge');
    return { sha, tree: { sha: out }, parents: [{ sha: base }, { sha: head }] };
  };
  const setRef = (name, sha) => g('update-ref', `refs/remotes/origin/${name}`, sha);
  return { dir, g, commit, tree, commitTree, testMerge, setRef };
}

/** A fake GitHub API: every main commit gets a merged PR whose head has qa-gate success from qa-gate.yml. */
function fakeApi() {
  const routes = new Map();
  let n = 0;
  const api = (path) => {
    if (!routes.has(path)) throw new Error(`unexpected API call ${path}`);
    return structuredClone(routes.get(path));
  };
  const verdict = (id, body, userId = TRUSTED_ID) =>
    ({ id, body, created_at: `2026-12-04T00:00:0${id % 10}Z`, updated_at: `2026-12-04T00:00:0${id % 10}Z`, user: { id: userId, type: 'User' } });
  const stamp = (sha, { state = 'success', runPath = QA_GATE_WORKFLOW, runRepo = REPO, url, comments } = {}) => {
    n += 1;
    const head = String(n).padStart(40, 'a');
    const run = 1000 + n;
    routes.set(`repos/${REPO}/commits/${sha}/pulls`, [
      { number: n, merged_at: '2026-12-04T00:00:00Z', base: { ref: 'main' }, merge_commit_sha: sha, head: { sha: head } },
    ]);
    routes.set(`repos/${REPO}/commits/${head}/status`, {
      statuses: [{ context: 'qa-gate', state, target_url: url ?? `https://github.com/${REPO}/actions/runs/${run}` }],
    });
    routes.set(`repos/${REPO}/actions/runs/${run}`, { path: runPath, repository: { full_name: runRepo } });
    routes.set(`repos/${REPO}/issues/${n}/comments?per_page=100`,
      comments ? comments(head, verdict) : [verdict(1, `QA: APPROVED ${head}`), verdict(2, `SECURITY: GO ${head}`)]);
    return head;
  };
  return { api, routes, stamp };
}

const pullFor = (head, merge, { ref = 'promote/x', mergeable = true, base = 'production', repo = REPO, state = 'open' } = {}) => ({
  state, mergeable, merge_commit_sha: merge?.sha ?? null,
  base: { ref: base }, head: { ref, sha: head, repo: { full_name: repo } },
});

describe('promotion: an ordinary promotion of a main commit', () => {
  let r, f, c0, c1, c2;
  beforeEach(() => {
    r = makeRepo();
    f = fakeApi();
    c0 = r.commit('init', { 'a.txt': 'a0\n', 'b.txt': 'b0\n', 'c.txt': 'c0\n' });
    r.setRef('production', c0);
    c1 = r.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    c2 = r.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    r.setRef('main', c2);
    f.stamp(c1);
    f.stamp(c2);
  });
  const run = (pull, merge) => evaluate({ git: gitTools(r.dir), api: f.api, repo: REPO, pull, prodHeadApi: c0, mergeCommit: merge });

  it('passes when every commit came through main with stamps and the test merge equals the head', () => {
    const m = r.testMerge(c0, c2);
    assert.deepEqual(run(pullFor(c2, m), m), { state: 'success', description: 'Every commit came through main with QA and security stamps' });
  });

  it('passes for a main commit behind main\'s head (promote an earlier commit)', () => {
    const m = r.testMerge(c0, c1);
    assert.equal(run(pullFor(c1, m), m).state, 'success');
  });

  it('fails (a) when the head has a commit that is not on main', () => {
    r.g('switch', '-q', '-c', 'promote/x', c2);
    const extra = r.commit('sneak', { 'c.txt': 'evil\n' });
    const m = r.testMerge(c0, extra);
    assert.deepEqual(run(pullFor(extra, m), m), { state: 'failure', description: 'The head is not on main (promote a main commit, or a sync or rollback)' });
  });

  it('fails (b) when a main commit has no merged PR into main', () => {
    f.routes.set(`repos/${REPO}/commits/${c1}/pulls`, []);
    const m = r.testMerge(c0, c2);
    assert.deepEqual(run(pullFor(c2, m), m), { state: 'failure', description: 'A main commit in this promotion has no merged PR into main' });
  });

  it('fails (b) when the PR found was merged elsewhere or is a different commit', () => {
    f.routes.set(`repos/${REPO}/commits/${c1}/pulls`, [
      { merged_at: 'x', base: { ref: 'release/v9.9.9' }, merge_commit_sha: c1, head: { sha: 'b'.repeat(40) } },
      { merged_at: 'x', base: { ref: 'main' }, merge_commit_sha: c2, head: { sha: 'b'.repeat(40) } },
      { merged_at: null, base: { ref: 'main' }, merge_commit_sha: c1, head: { sha: 'b'.repeat(40) } },
    ]);
    const m = r.testMerge(c0, c2);
    assert.equal(run(pullFor(c2, m), m).description, 'A main commit in this promotion has no merged PR into main');
  });

  for (const [what, opts, description] of [
    ['qa-gate was pending', { state: 'pending' }, 'A PR in this promotion was merged without qa-gate success'],
    ['the status came from another workflow', { runPath: '.github/workflows/evil.yml' }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
    ['the run belongs to another repository', { runRepo: 'someone/fork' }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
    ['the status links somewhere else', { url: 'https://example.com/actions/runs/1' }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
    ['the status links another repository\'s run', { url: 'https://github.com/someone/fork/actions/runs/1' }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
    ['the status links this repo\'s path on another host', { url: `https://evil.example/${REPO}/actions/runs/1001` }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
    ['the status link has a good run id with more after it', { url: `https://github.com/${REPO}/actions/runs/1001/../../../../someone/fork/actions/runs/9` }, 'A qa-gate status in this promotion did not come from qa-gate.yml'],
  ]) {
    it(`fails (b) when ${what}`, () => {
      f.stamp(c1, opts);
      const m = r.testMerge(c0, c2);
      assert.deepEqual(run(pullFor(c2, m), m), { state: 'failure', description });
    });
  }

  for (const [what, comments] of [
    ['security never said GO', (h, v) => [v(1, `QA: APPROVED ${h}`)]],
    ['the verdicts name another head', (h, v) => [v(1, `QA: APPROVED ${'c'.repeat(40)}`), v(2, `SECURITY: GO ${'c'.repeat(40)}`)]],
    ['the verdicts came from another account', (h, v) => [v(1, `QA: APPROVED ${h}`, 1), v(2, `SECURITY: GO ${h}`, 1)]],
    ['the comments are gone (deleted verdicts count as missing)', () => []],
    ['the QA verdict was edited after posting', (h, v) => [{ ...v(1, `QA: APPROVED ${h}`), updated_at: '2026-12-04T01:00:00Z' }, v(2, `SECURITY: GO ${h}`)]],
    ['the head was stamped, then more was pushed before merging (verdicts name the earlier head)', (h, v) => [v(1, `QA: APPROVED ${'e'.repeat(40)}`), v(2, `SECURITY: GO ${'e'.repeat(40)}`)]],
  ]) {
    it(`fails (b) when ${what}, even with a qa-gate: success status (the status alone isn't bound to the head)`, () => {
      f.stamp(c1, { comments });
      const m = r.testMerge(c0, c2);
      assert.deepEqual(run(pullFor(c2, m), m), { state: 'failure', description: 'A PR in this promotion lacks QA and security verdicts on its head' });
    });
  }

  it('fails (b) when the qa-gate status is missing', () => {
    const head = f.routes.get(`repos/${REPO}/commits/${c2}/pulls`)[0].head.sha;
    f.routes.set(`repos/${REPO}/commits/${head}/status`, { statuses: [{ context: 'other', state: 'success' }] });
    const m = r.testMerge(c0, c2);
    assert.equal(run(pullFor(c2, m), m).description, 'A PR in this promotion was merged without qa-gate success');
  });

  it('checks only first-parent main commits (a release merge-back\'s branch commits are covered by its PR)', () => {
    r.g('switch', '-q', '-c', 'release/v1', c2);
    const bump = r.commit('release: v1', { 'c.txt': 'v1\n' });
    r.g('switch', '-q', 'main');
    const c3 = r.commit('feat: three (#3)', { 'a.txt': 'a3\n' });
    r.g('merge', '-q', '--no-ff', '--no-edit', 'release/v1');
    const back = r.g('rev-parse', 'HEAD');
    r.setRef('main', back);
    f.stamp(c3);
    f.stamp(back); // the release PR's merge commit; `bump` has no PR of its own and isn't asked about
    const m = r.testMerge(c0, back);
    assert.equal(run(pullFor(back, m), m).state, 'success');
    assert.equal(f.routes.has(`repos/${REPO}/commits/${bump}/pulls`), false);
  });

  it(`fails when the range has more than ${MAX_RANGE} first-parent commits`, () => {
    let tip = c2;
    for (let i = 0; i < MAX_RANGE; i++) tip = r.commitTree(r.tree(tip), [tip], `empty ${i}`);
    r.setRef('main', tip);
    const m = r.testMerge(c0, tip);
    assert.match(run(pullFor(tip, m), m).description, /^More than 250 main commits/);
  });

  it('fails (c) when production already has the head', () => {
    const p1 = r.commitTree(r.tree(c2), [c0, c2], 'promotion');
    r.setRef('production', p1);
    const m = r.testMerge(p1, c1);
    assert.deepEqual(evaluate({ git: gitTools(r.dir), api: f.api, repo: REPO, pull: pullFor(c1, m), prodHeadApi: p1, mergeCommit: m }),
      { state: 'failure', description: 'Nothing to promote: production already has this' });
  });

  it('is pending while GitHub has not computed the test merge (fails closed, never success)', () => {
    assert.deepEqual(run(pullFor(c2, null, { mergeable: null }), undefined),
      { state: 'pending', description: 'GitHub is still computing the test merge: re-evaluating' });
    // mergeable null with a merge sha still present (GitHub keeps the old one while recomputing)
    const m = r.testMerge(c0, c2);
    assert.deepEqual(run(pullFor(c2, m, { mergeable: null }), m),
      { state: 'pending', description: 'GitHub is still computing the test merge: re-evaluating' });
  });

  it('fails when the PR conflicts', () => {
    assert.equal(run(pullFor(c2, null, { mergeable: false }), undefined).description, 'This PR conflicts with production');
  });

  it('is pending when the test merge is stale (its parents are not production and the head)', () => {
    const stale = r.testMerge(c0, c1); // computed for an older head
    assert.deepEqual(run({ ...pullFor(c2, stale) }, stale), { state: 'pending', description: 'The test merge is out of date: re-evaluating' });
    const m = r.testMerge(c0, c2);
    assert.equal(run(pullFor(c2, m), { ...m, sha: 'f'.repeat(40) }).state, 'pending');
    assert.equal(run(pullFor(c2, m), { ...m, parents: [{ sha: c2 }, { sha: c0 }] }).state, 'pending');
    assert.equal(run(pullFor(c2, m), { ...m, parents: [{ sha: c1 }, { sha: c2 }] }).state, 'pending', 'merged into an old production');
    assert.equal(run(pullFor(c2, m), { ...m, parents: [{ sha: c0 }, { sha: c2 }, { sha: c1 }] }).state, 'pending');
  });

  it('is pending when production moved between the API read and the git fetch', () => {
    const m = r.testMerge(c0, c2);
    assert.deepEqual(evaluate({ git: gitTools(r.dir), api: f.api, repo: REPO, pull: pullFor(c2, m), prodHeadApi: c1, mergeCommit: m }),
      { state: 'pending', description: 'Production moved while checking: re-evaluating' });
  });

  for (const [what, opts, description] of [
    ['closed', { state: 'closed' }, 'This PR is not open'],
    ['into main', { base: 'main' }, 'Only PRs into production are judged here'],
    ['from a fork', { repo: 'someone/fork' }, 'Promotions come from branches in this repository'],
  ]) {
    it(`fails a PR that is ${what}`, () => {
      const m = r.testMerge(c0, c2);
      assert.deepEqual(run(pullFor(c2, m, opts), m), { state: 'failure', description });
    });
  }
});

describe('promotion: rollback, then the sync promotion (QA 3 on #586)', () => {
  let r, f, c0, c1, c2, c3, p1, rb, p2;
  beforeEach(() => {
    r = makeRepo();
    f = fakeApi();
    c0 = r.commit('init', { 'a.txt': 'a0\n', 'b.txt': 'b0\n', 'c.txt': 'c0\n' });
    c1 = r.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    c2 = r.commit('feat: two (#2)', { 'b.txt': 'b1\n' });
    p1 = r.commitTree(r.tree(c2), [c0, c2], 'promote c2'); // production after the first promotion
    rb = r.commitTree(r.tree(c0), [p1], 'rollback to c0'); // the rollback PR's head
    p2 = r.commitTree(r.tree(rb), [p1, rb], 'merge rollback');
    c3 = r.commit('fix: forward, elsewhere (#3)', { 'c.txt': 'c3\n' });
    r.setRef('main', c3);
    [c1, c2, c3].forEach((c) => f.stamp(c));
  });
  const run = (prod, pull, merge) => {
    r.setRef('production', prod);
    return evaluate({ git: gitTools(r.dir), api: f.api, repo: REPO, pull, prodHeadApi: prod, mergeCommit: merge });
  };

  it('accepts a rollback that restores an earlier production tree', () => {
    const m = r.testMerge(p1, rb);
    assert.deepEqual(run(p1, pullFor(rb, m, { ref: 'rollback/c0' }), m), { state: 'success', description: "Rollback to one of production's earlier trees" });
  });

  it('refuses a rollback to a tree production never had', () => {
    const bad = r.commitTree(r.tree(c1), [p1]);
    const m = r.testMerge(p1, bad);
    assert.equal(run(p1, pullFor(bad, m, { ref: 'rollback/x' }), m).description, "A rollback must restore one of production's earlier trees");
  });

  it('refuses a rollback that is not one commit on production\'s head', () => {
    const two = r.commitTree(r.tree(c0), [p1, c3]);
    let m = r.testMerge(p1, two);
    assert.equal(run(p1, pullFor(two, m, { ref: 'rollback/x' }), m).description, 'A rollback is one commit on top of production');
    const old = r.commitTree(r.tree(c0), [c2]);
    m = r.testMerge(p1, old);
    assert.equal(run(p1, pullFor(old, m, { ref: 'rollback/x' }), m).description, 'A rollback is one commit on top of production');
  });

  it('refuses a rollback that changes nothing', () => {
    const same = r.commitTree(r.tree(p1), [p1]);
    const m = r.testMerge(p1, same);
    assert.equal(run(p1, pullFor(same, m, { ref: 'rollback/x' }), m).description, 'This rollback changes nothing');
  });

  it('(d) refuses an ordinary promotion after a rollback: the merge would keep part of the revert', () => {
    const m = r.testMerge(p2, c3);
    assert.notEqual(m.tree.sha, r.tree(c3), 'precondition: git keeps the reverted a.txt and b.txt');
    assert.deepEqual(run(p2, pullFor(c3, m), m),
      { state: 'failure', description: 'Merging would not leave production equal to the head: use a sync promotion' });
  });

  it('accepts the sync promotion, and the merge leaves production equal to main', () => {
    const sync = r.commitTree(r.tree(c3), [c3, p2], 'sync');
    const m = r.testMerge(p2, sync);
    assert.equal(m.tree.sha, r.tree(c3));
    assert.deepEqual(run(p2, pullFor(sync, m), m), { state: 'success', description: 'Sync promotion: production becomes this main commit' });
  });

  it('after a sync, the next ordinary promotion merges cleanly (the merge base moved)', () => {
    const sync = r.commitTree(r.tree(c3), [c3, p2], 'sync');
    const p3 = r.commitTree(r.tree(sync), [p2, sync], 'merge sync');
    r.g('switch', '-q', 'main');
    r.g('reset', '-q', '--hard', c3);
    const c4 = r.commit('feat: four (#4)', { 'a.txt': 'a4\n' });
    r.setRef('main', c4);
    f.stamp(c4);
    const m = r.testMerge(p3, c4);
    assert.equal(run(p3, pullFor(c4, m), m).state, 'success');
  });

  it('refuses a sync that changes nothing (its tree is already production\'s)', () => {
    const sync = r.commitTree(r.tree(c0), [c0, p2]);
    const m = r.testMerge(p2, sync);
    assert.equal(run(p2, pullFor(sync, m), m).description, 'Nothing to promote: production already has this');
  });

  it('refuses a sync whose tree is not its main commit\'s', () => {
    const sync = r.commitTree(r.tree(c2), [c3, p2]);
    const m = r.testMerge(p2, sync);
    assert.equal(run(p2, pullFor(sync, m), m).description, "A sync promotion's tree must equal its main commit's");
  });

  it('refuses a sync whose first parent is not on main', () => {
    r.g('switch', '-q', '-c', 'side', c3);
    const side = r.commit('not merged', { 'c.txt': 'side\n' });
    const sync = r.commitTree(r.tree(side), [side, p2]);
    const m = r.testMerge(p2, sync);
    assert.equal(run(p2, pullFor(sync, m), m).description, "A sync promotion's first parent must be on main");
  });

  it('refuses a sync on an old production head (second parent must be production\'s head)', () => {
    const sync = r.commitTree(r.tree(c3), [c3, p1]);
    const m = r.testMerge(p2, sync);
    assert.equal(run(p2, pullFor(sync, m), m).description, 'The head is not on main (promote a main commit, or a sync or rollback)');
  });

  it('checks the sync\'s main commits for stamps', () => {
    f.stamp(c3, { state: 'failure' });
    const sync = r.commitTree(r.tree(c3), [c3, p2], 'sync');
    const m = r.testMerge(p2, sync);
    assert.equal(run(p2, pullFor(sync, m), m).description, 'A PR in this promotion was merged without qa-gate success');
  });

  it('a rollback/ branch name never skips the main checks for a non-rollback shape', () => {
    const m = r.testMerge(p2, c3);
    assert.equal(run(p2, pullFor(c3, m, { ref: 'rollback/sneaky' }), m).description, 'A rollback is one commit on top of production');
  });
});

describe('promotion: judge fetches the PR head from origin', () => {
  it('reads the PR, fetches refs/pull/N/head, and judges it', () => {
    const r = makeRepo();
    const f = fakeApi();
    const c0 = r.commit('init', { 'a.txt': 'a0\n' });
    const c1 = r.commit('feat: one (#1)', { 'a.txt': 'a1\n' });
    f.stamp(c1);
    const origin = mkdtempSync(join(tmpdir(), 'promotion-origin-'));
    dirs.push(origin);
    execFileSync('git', ['init', '-q', '--bare', origin]);
    r.g('push', '-q', origin, `${c1}:refs/heads/main`, `${c0}:refs/heads/production`, `${c1}:refs/pull/7/head`);
    const clone = mkdtempSync(join(tmpdir(), 'promotion-clone-'));
    dirs.push(clone);
    execFileSync('git', ['clone', '-q', '--no-checkout', origin, clone]);
    const m = r.testMerge(c0, c1);
    r.g('push', '-q', origin, `${m.sha}:refs/pull/7/merge`);
    f.routes.set(`repos/${REPO}/pulls/7`, pullFor(c1, m));
    f.routes.set(`repos/${REPO}/git/ref/heads/production`, { object: { sha: c0 } });
    f.routes.set(`repos/${REPO}/git/commits/${m.sha}`, m);
    const out = judge({ git: gitTools(clone), api: f.api, repo: REPO, pr: '7' });
    assert.equal(out.state, 'success');
    assert.equal(execFileSync('git', ['rev-parse', 'refs/remotes/origin/pr/7'], { cwd: clone, encoding: 'utf8' }).trim(), c1);
  });
});

describe('promotion: confirm re-reads both heads before a success is posted', () => {
  const P = 'p'.repeat(40), H = 'h'.repeat(40), X = 'x'.repeat(40);
  const api = (prod, head) => (path) =>
    path.endsWith('/git/ref/heads/production') ? { object: { sha: prod } } : path.endsWith('/pulls/7') ? { head: { sha: head } } : undefined;
  const ok = { state: 'success', description: 'Every commit came through main with QA and security stamps', prodHeadApi: P, pull: { head: { sha: H } } };
  const moved = { state: 'pending', description: 'Production or the PR moved while checking: re-evaluating' };

  it('keeps a success when nothing moved', () => {
    assert.deepEqual(confirm({ api: api(P, H), repo: REPO, pr: '7', out: ok }), { state: 'success', description: ok.description });
  });
  it('turns a success into pending when production moved', () => {
    assert.deepEqual(confirm({ api: api(X, H), repo: REPO, pr: '7', out: ok }), moved);
  });
  it('turns a success into pending when the PR head moved', () => {
    assert.deepEqual(confirm({ api: api(P, X), repo: REPO, pr: '7', out: ok }), moved);
  });
  it('never turns a missing production read into success', () => {
    assert.deepEqual(confirm({ api: api(undefined, H), repo: REPO, pr: '7', out: { ...ok, prodHeadApi: undefined } }), moved);
  });
  it('passes failures and pendings through without API calls', () => {
    const boom = () => { throw new Error('no API call expected'); };
    assert.deepEqual(confirm({ api: boom, repo: REPO, pr: '7', out: { state: 'failure', description: 'x' } }), { state: 'failure', description: 'x' });
  });
});
