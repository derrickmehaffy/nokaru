// Run with: node --test scripts/release/production.test.mjs
// Real git repositories (origin/main and origin/production as remote-tracking refs), a stand-in
// server/scripts/source-fingerprint.mjs, a fake `gh api` and a fake HTTP GET.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  gitTools, knownTree, look, isLive, waitLive, shown, diagnose, verifyTimeout, acceptRun, findVerifyRun, fingerprintAt, gate, productionOnGitHub,
  VERIFY_WORKFLOW, POLL_MS, TIMEOUT_MS, MAIN_DEPTH, PROD_DEPTH,
} from './production.mjs';

const SCRIPT = fileURLToPath(new URL('./production.mjs', import.meta.url));
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };

// Stand-in for #597's script: sha256 over server/src/app.ts, printed as one line.
const FINGERPRINT_SCRIPT = `import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const root = process.argv[2];
process.stdout.write('sha256:' + createHash('sha256').update(readFileSync(path.join(root, 'src/app.ts'))).digest('hex') + '\\n');
`;
const fp = (body) => `sha256:${createHash('sha256').update(body).digest('hex')}`;

function setup() {
  const work = tmp('prod-work-');
  const g = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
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
  const set = (ref, sha) => g('update-ref', `refs/remotes/origin/${ref}`, sha);
  return { work, g, commit, tree, commitTree, set, git: gitTools(work) };
}

const RUN = (over = {}) => ({
  path: VERIFY_WORKFLOW,
  repository: { full_name: 'o/r' },
  head_repository: { full_name: 'o/r' },
  head_branch: 'production',
  event: 'push',
  conclusion: 'success',
  ...over,
});

/** A server that answers health with `source` and app-config with `appConfig`. */
const server = ({ source, appConfig = 200, health = 200 } = {}) => {
  const calls = [];
  const get = async (url) => {
    calls.push(url);
    if (url.endsWith('/api/health')) return { status: health, json: source === undefined ? { ok: true } : { ok: true, source } };
    if (url.endsWith('/api/app-config')) return { status: appConfig, json: {} };
    return { status: 404 };
  };
  return { get, calls };
};

describe('knownTree (Security condition (b))', () => {
  it('reaches back 500 main and 50 production first-parent commits (Security\'s numbers)', () => {
    assert.deepEqual([MAIN_DEPTH, PROD_DEPTH], [500, 50]);
  });

  let t, m1, m2;
  beforeEach(() => {
    t = setup();
    m1 = t.commit('one', { 'server/src/app.ts': 'v1\n' });
    m2 = t.commit('two', { 'server/src/app.ts': 'v2\n' });
    t.set('main', m2);
  });

  it('accepts production equal to a main commit (an ordinary promotion merge)', () => {
    const p = t.commitTree(t.tree(m2), [m1, m2], 'promote');
    t.set('production', p);
    assert.equal(knownTree(t.git), true);
  });

  it('accepts an earlier main commit', () => {
    t.set('production', t.commitTree(t.tree(m1), [m1], 'p'));
    assert.equal(knownTree(t.git), true);
  });

  it('accepts a rollback to an earlier production tree that main no longer has', () => {
    const p0 = t.commitTree(t.tree(m1), [], 'prod start');
    const odd = t.commitTree(t.tree(m2), [p0], 'promote');
    // main no longer has p0's tree anywhere on its first-parent line
    t.g('update-ref', 'refs/remotes/origin/main', t.commitTree(t.tree(m2), [], 'main root'));
    const rb = t.commitTree(t.tree(p0), [odd], 'rollback');
    const merged = t.commitTree(t.tree(rb), [odd, rb], 'merge rollback');
    t.set('production', merged);
    assert.equal(knownTree(t.git), true);
  });

  it('refuses a tree that is neither (something pushed around a promotion)', () => {
    const evil = t.commitTree(t.g('mktree', '--missing', ''), [m2], 'evil'); // empty tree
    t.set('production', evil);
    assert.equal(knownTree(t.git), false);
  });

  it('refuses a tree only on main\'s side branches (first parent only)', () => {
    t.g('switch', '-q', '-c', 'side', m1);
    const side = t.commit('side', { 'server/src/app.ts': 'side\n' });
    t.g('switch', '-q', 'main');
    const mergeMain = t.commitTree(t.tree(m2), [m2, side], 'merge side');
    t.set('main', mergeMain);
    t.set('production', t.commitTree(t.tree(side), [m2], 'p'));
    assert.equal(knownTree(t.git), false);
  });

  it('accepts a tree that is only on production\'s first-parent history, at depth PROD_DEPTH', () => {
    const odd = t.commitTree(t.g('mktree', '--missing', ''), [m1], 'odd');
    let p = odd;
    for (let i = 1; i < PROD_DEPTH; i++) p = t.commitTree(t.tree(m2), [p], `p${i}`);
    const back = t.commitTree(t.tree(odd), [p], 'back');
    t.set('production', back);
    assert.equal(knownTree(t.git), true, 'the PROD_DEPTH-th earlier commit counts');
    const back2 = t.commitTree(t.tree(odd), [t.commitTree(t.tree(m2), [p], 'one more')], 'back');
    t.set('production', back2);
    assert.equal(knownTree(t.git), false, 'one further back does not');
  });

  it('looks MAIN_DEPTH main commits back, not further', () => {
    t.set('production', t.commitTree(t.tree(m1), [], 'p'));
    let c = m2;
    for (let i = 0; i < MAIN_DEPTH - 2; i++) c = t.commitTree(t.tree(m2), [c], `m${i}`);
    t.set('main', c); // m1 is the MAIN_DEPTH-th
    assert.equal(knownTree(t.git), true);
    t.set('main', t.commitTree(t.tree(m2), [c], 'one more'));
    assert.equal(knownTree(t.git), false);
  });
});

describe('look / isLive', () => {
  const F = fp('x');
  it('reads source and app-config', async () => {
    const s = server({ source: F });
    assert.deepEqual(await look({ get: s.get, base: 'https://h' }), { source: F, appConfig: 200 });
    assert.deepEqual(s.calls, ['https://h/api/health', 'https://h/api/app-config']);
  });
  it('a health without source, a non-200 health, or a non-string source is no source', async () => {
    assert.equal((await look({ get: server().get, base: '' })).source, undefined);
    assert.equal((await look({ get: server({ source: F, health: 503 }).get, base: '' })).source, undefined);
    assert.equal((await look({ get: server({ source: 7 }).get, base: '' })).source, undefined);
  });
  it('live only on the exact fingerprint and app-config 200', () => {
    assert.equal(isLive({ source: F, appConfig: 200 }, F), true);
    assert.equal(isLive({ source: F, appConfig: 500 }, F), false);
    assert.equal(isLive({ source: fp('y'), appConfig: 200 }, F), false);
    assert.equal(isLive({ source: 'unknown', appConfig: 200 }, 'unknown'), false, '"unknown" never matches');
    assert.equal(isLive({ source: undefined, appConfig: 200 }, undefined), false);
  });
});

describe('waitLive', () => {
  const F = fp('x');
  const clock = () => {
    let t = 0;
    const sleeps = [];
    return { now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, sleeps };
  };

  it('returns at once when live', async () => {
    const c = clock();
    const r = await waitLive({ get: server({ source: F }).get, base: '', expected: F, ...c });
    assert.deepEqual([r.ok, r.polls, c.sleeps.length], [true, 1, 0]);
  });

  it('keeps polling through unknown, missing, stale and errors, then passes', async () => {
    const c = clock();
    const answers = [{ source: 'unknown' }, {}, { source: fp('old') }, 'throw', { source: F }];
    let i = 0;
    let a;
    const get = async (url) => {
      if (url.endsWith('/api/app-config')) return { status: 200 };
      a = answers[Math.min(i++, answers.length - 1)];
      if (a === 'throw') throw new Error('ECONNRESET');
      return { status: 200, json: a };
    };
    const r = await waitLive({ get, base: '', expected: F, ...c });
    assert.equal(r.ok, true);
    assert.equal(r.polls, 5);
    assert.deepEqual(c.sleeps, [POLL_MS, POLL_MS, POLL_MS, POLL_MS]);
  });

  it('never polls faster than 30 s, even if asked', async () => {
    const c = clock();
    await waitLive({ get: server({ source: 'unknown' }).get, base: '', expected: F, pollMs: 1000, timeoutMs: 5 * 60_000, ...c });
    assert.ok(c.sleeps.every((ms) => ms === POLL_MS));
  });

  it('fails at the timeout (30 min by default), never sleeping past it', async () => {
    const c = clock();
    const r = await waitLive({ get: server({ source: fp('old') }).get, base: '', expected: F, ...c });
    assert.equal(r.ok, false);
    assert.equal(r.seen.source, fp('old'));
    assert.ok(c.now() <= TIMEOUT_MS, `slept ${c.now()} ms`);
    assert.equal(r.polls, TIMEOUT_MS / POLL_MS + 1, 'one at 0 s, then every 30 s through 30 min');
  });

  it('never logs a line break or bare % from the live server (no workflow-command injection)', async () => {
    const lines = [];
    const c = clock();
    const evil = 'x\n::add-mask::y\r%0A';
    await waitLive({ get: server({ source: evil }).get, base: '', expected: F, timeoutMs: POLL_MS, log: (l) => lines.push(l), ...c });
    assert.ok(lines.length > 0);
    for (const l of lines) {
      assert.doesNotMatch(l, /[\r\n]/);
      assert.match(l, /x%0A::add-mask::y%0D%250A/);
    }
    assert.equal(shown('a'.repeat(500)).length, 100);
  });

  it('refuses an expected value that is not a fingerprint', async () => {
    for (const bad of ['unknown', '', undefined, `${F}\n`, F.toUpperCase()]) {
      await assert.rejects(waitLive({ get: server({ source: bad }).get, base: '', expected: bad, ...clock() }));
    }
  });
});

it('verifyTimeout: an override only shortens the 30 min wait', () => {
  assert.equal(verifyTimeout(undefined), TIMEOUT_MS);
  assert.equal(verifyTimeout('1'), 1);
  assert.equal(verifyTimeout(String(TIMEOUT_MS * 10)), TIMEOUT_MS);
  assert.equal(verifyTimeout('nope'), TIMEOUT_MS);
});

describe('diagnose (why production-verify timed out)', () => {
  const E = fp('expected'), P = fp('previous');
  const d = (seen, previous = P) => diagnose({ seen, expected: E, previous, polls: 61 });
  it('no fingerprint at all', () => {
    assert.match(d({ appConfig: 200 }), /reports no fingerprint/);
    assert.match(d({ source: 'unknown', appConfig: 200 }), /reports no fingerprint/);
    assert.match(d({ error: 'ECONNRESET' }), /source ECONNRESET.*reports no fingerprint/);
  });
  it('the previous head: Cloud did not deploy', () => {
    assert.match(d({ source: P, appConfig: 200 }), /production's previous head: Cloud hasn't deployed/);
  });
  it('any other fingerprint: the build changed a fingerprinted file, naming package-lock.json', () => {
    assert.match(d({ source: fp('other'), appConfig: 200 }), /npm install rewriting package-lock\.json/);
    assert.match(d({ source: P, appConfig: 200 }, null), /npm install rewriting package-lock\.json/, 'previous unknown');
  });
  it('the right source but app-config failing', () => {
    assert.match(d({ source: E, appConfig: 503 }), /doesn't answer 200/);
  });
  it('escapes what the server said', () => {
    assert.doesNotMatch(d({ source: 'x\n::add-mask::y', appConfig: 200 }), /\n/);
  });
});

describe('productionOnGitHub', () => {
  const S = 'a'.repeat(40);
  const ask = (answer) => productionOnGitHub({ api: (p) => { assert.equal(p, 'repos/o/r/git/matching-refs/heads/production'); return answer; }, repo: 'o/r' });
  it('reads the exact ref, ignoring longer names matching-refs also returns', () => {
    assert.equal(ask([{ ref: 'refs/heads/production', object: { sha: S } }]), S);
    assert.equal(ask([{ ref: 'refs/heads/production-old', object: { sha: S } }]), undefined);
    assert.equal(ask([]), undefined);
  });
  it('throws on an answer that is not a list, or an odd sha', () => {
    assert.throws(() => ask({ message: 'Not Found' }), /not answer a list/);
    assert.throws(() => ask(undefined), /not answer a list/);
    assert.throws(() => ask([{ ref: 'refs/heads/production', object: { sha: 'x\n::add-mask::y' } }]), /odd sha: x%0A::add-mask::y/);
  });
});

describe('acceptRun / findVerifyRun', () => {
  const head = 'a'.repeat(40);
  it('accepts a successful push or dispatch run of exactly production-verify.yml at production\'s head', () => {
    assert.equal(acceptRun(RUN({ head_sha: head }), { repo: 'o/r', prodHead: head }), true);
    assert.equal(acceptRun(RUN({ head_sha: head, event: 'workflow_dispatch' }), { repo: 'o/r', prodHead: head }), true);
  });
  for (const [what, over] of [
    ['another workflow file', { path: '.github/workflows/production-verify.yml.bak' }],
    ['a workflow under another folder', { path: `x/${VERIFY_WORKFLOW}` }],
    ['another repository', { repository: { full_name: 'o/fork' } }],
    ['a fork head', { head_repository: { full_name: 'x/r' } }],
    ['another branch', { head_branch: 'main' }],
    ['another commit', { head_sha: 'b'.repeat(40) }],
    ['a pull_request run', { event: 'pull_request' }],
    ['a failed run', { conclusion: 'failure' }],
    ['a run still going', { conclusion: null }],
  ]) {
    it(`refuses ${what}`, () => {
      assert.equal(acceptRun(RUN({ head_sha: head, ...over }), { repo: 'o/r', prodHead: head }), false);
    });
  }
  it('finds the accepted run among others, asking for production\'s head only', () => {
    const asked = [];
    const api = (p) => { asked.push(p); return { workflow_runs: [RUN({ head_sha: head, conclusion: 'failure' }), RUN({ head_sha: head, id: 9 })] }; };
    assert.equal(findVerifyRun({ api, repo: 'o/r', prodHead: head }).id, 9);
    assert.deepEqual(asked, [`repos/o/r/actions/workflows/production-verify.yml/runs?branch=production&head_sha=${head}&per_page=100`]);
    assert.equal(findVerifyRun({ api: () => ({}), repo: 'o/r', prodHead: head }), undefined);
  });
});

describe('fingerprintAt', () => {
  it('fingerprints the committed server/ at that commit, by that commit\'s own script', () => {
    const t = setup();
    const c1 = t.commit('one', { 'server/scripts/source-fingerprint.mjs': FINGERPRINT_SCRIPT, 'server/src/app.ts': 'v1\n' });
    t.commit('two', { 'server/src/app.ts': 'v2\n' });
    writeFileSync(join(t.work, 'server/src/app.ts'), 'uncommitted\n');
    assert.equal(fingerprintAt(t.git, c1), fp('v1\n'));
    assert.equal(fingerprintAt(t.git, 'HEAD'), fp('v2\n'), 'the working tree does not count');
  });
  it('runs the script without the job\'s token in its environment', () => {
    const t = setup();
    const c = t.commit('leaky', { 'server/scripts/source-fingerprint.mjs': `process.stdout.write(process.env.GH_TOKEN ? 'leaked\\n' : 'sha256:' + 'a'.repeat(64) + '\\n')` });
    process.env.GH_TOKEN = 'test-token';
    try {
      assert.equal(fingerprintAt(t.git, c), `sha256:${'a'.repeat(64)}`);
    } finally {
      delete process.env.GH_TOKEN;
    }
  });
  it('refuses a commit without the script, and output that is not one fingerprint line', () => {
    const t = setup();
    const c1 = t.commit('one', { 'server/src/app.ts': 'v1\n' });
    assert.throws(() => fingerprintAt(t.git, c1));
    for (const bad of ["process.stdout.write('unknown\\n')", "process.stdout.write('sha256:' + 'a'.repeat(64))", "process.stdout.write('sha256:' + 'a'.repeat(64) + '\\nx\\n')"]) {
      const c = t.commit('bad', { 'server/scripts/source-fingerprint.mjs': bad });
      assert.throws(() => fingerprintAt(t.git, c), /not one sha256/);
    }
  });
});

describe('gate', () => {
  let t, cut, prod, F;
  const head = () => t.git.rev('origin/production');
  const okApi = () => ({ workflow_runs: [RUN({ head_sha: head() })] });
  // What GitHub says production is: undefined mirrors this clone, null means no branch, 'throw' fails
  let remote;
  const refs = () => {
    if (remote === 'throw') throw new Error('HTTP 502');
    const sha = remote === undefined ? (t.git.exists('origin/production') ? head() : null) : remote;
    return sha ? [{ ref: 'refs/heads/production', object: { sha } }] : [];
  };
  const withRefs = (api) => (p) => (p === 'repos/o/r/git/matching-refs/heads/production' ? refs() : api(p));
  const run = (over = {}) => gate({ git: t.git, get: server({ source: F }).get, repo: 'o/r', version: '1.8.0', base: 'https://h', ...over, api: withRefs(over.api ?? okApi) });

  beforeEach(() => {
    remote = undefined;
    t = setup();
    const c0 = t.commit('init', { 'server/scripts/source-fingerprint.mjs': FINGERPRINT_SCRIPT, 'server/src/app.ts': 'v1\n' });
    t.set('production', c0);
    cut = t.commit('feat: server change', { 'server/src/app.ts': 'v2\n' });
    t.set('main', cut);
    t.set('release/v1.8.0', t.commitTree(t.tree(cut), [cut], 'chore(release): 1.8.0'));
    prod = t.commitTree(t.tree(cut), [c0, cut], 'promote');
    t.set('production', prod);
    F = fp('v2\n');
  });

  it('is inactive, and passes, while there is no production branch', async () => {
    t.g('update-ref', '-d', 'refs/remotes/origin/production');
    const r = await run({ api: () => { throw new Error('no api'); }, get: async () => { throw new Error('no http'); } });
    assert.deepEqual([r.ok, r.active], [true, false]);
  });

  describe('whether production exists is GitHub\'s answer, not this clone\'s', () => {
    it('refuses when GitHub has production but this clone missed it (a shallow or partial fetch)', async () => {
      remote = prod;
      t.g('update-ref', '-d', 'refs/remotes/origin/production');
      const r = await run();
      assert.deepEqual([r.ok, r.active], [false, true]);
      assert.match(r.message, /origin\/production \(missing\) isn't GitHub's production/);
    });
    it('refuses when this clone\'s production is stale', async () => {
      remote = cut;
      assert.match((await run()).message, /isn't GitHub's production \(/);
    });
    it('refuses when this clone has production but GitHub does not', async () => {
      remote = null;
      const r = await run();
      assert.deepEqual([r.ok, r.active], [false, true]);
      assert.match(r.message, /GitHub has no production branch/);
    });
    it('fails, never inactive, when GitHub can\'t be asked', async () => {
      remote = 'throw';
      t.g('update-ref', '-d', 'refs/remotes/origin/production');
      await assert.rejects(run(), /HTTP 502/);
    });
    it('the recheck refuses when GitHub has production but the check saw none', async () => {
      remote = prod;
      t.g('update-ref', '-d', 'refs/remotes/origin/production');
      assert.equal((await run({ checked: { head: '', source: '' } })).ok, false);
    });
  });

  it('passes when the cut commit is promoted, verified and live', async () => {
    const r = await run();
    assert.deepEqual([r.ok, r.active], [true, true], r.message);
  });

  it('refuses when production lacks the release\'s cut commit', async () => {
    const later = t.commit('feat: later', { 'server/src/app.ts': 'v3\n' });
    t.set('main', later);
    t.set('release/v1.8.0', t.commitTree(t.tree(later), [later], 'chore(release): 1.8.0'));
    const r = await run();
    assert.equal(r.ok, false);
    assert.match(r.message, /isn't promoted/);
    assert.match(r.message, new RegExp(later.slice(0, 7)));
  });

  it('uses --branch when given', async () => {
    t.g('update-ref', '-d', 'refs/remotes/origin/release/v1.8.0');
    const r = await run({ branch: 'origin/main' });
    assert.equal(r.ok, true, r.message);
  });

  it('refuses without a passing production-verify run at production\'s head', async () => {
    const r = await run({ api: () => ({ workflow_runs: [RUN({ head_sha: cut })] }) });
    assert.equal(r.ok, false);
    assert.match(r.message, /production-verify hasn't passed/);
  });

  it('escapes the live source in its refusal', async () => {
    const r = await run({ get: server({ source: 'x\n::add-mask::y' }).get });
    assert.equal(r.ok, false);
    assert.match(r.message, /source x%0A::add-mask::y,/);
  });

  it('refuses when the live server is not production\'s head right now', async () => {
    for (const s of [server({ source: fp('v1\n') }), server({ source: 'unknown' }), server({}), server({ source: F, appConfig: 500 })]) {
      const r = await run({ get: s.get });
      assert.equal(r.ok, false);
      assert.match(r.message, /doesn't match production's head/);
    }
  });

  it('returns what it checked, for the tag job', async () => {
    const r = await run();
    assert.deepEqual([r.prodHead, r.source], [prod, F]);
  });

  describe('recheck in the tag job (checked head and source, no production code run)', () => {
    it('passes when production is still the checked head and the live server reports the checked source', async () => {
      const r = await run({ checked: { head: prod, source: F } });
      assert.equal(r.ok, true, r.message);
    });
    it('runs no fingerprint script: a broken one on production changes nothing', async () => {
      // Production's head now has a script that exits 1 if anything runs it
      t.g('checkout', '-q', '-b', 'brk', prod);
      const p2 = t.commit('broken script', { 'server/scripts/source-fingerprint.mjs': 'process.exit(1)\n' });
      t.set('production', p2);
      const api = () => ({ workflow_runs: [RUN({ head_sha: p2 })] });
      assert.equal((await run({ api, checked: { head: p2, source: F } })).ok, true, 'used the checked source');
      await assert.rejects(run({ api }), 'the check job would run it, and fail');
    });
    it('refuses when production moved since the check', async () => {
      const r = await run({ checked: { head: cut, source: F } });
      assert.equal(r.ok, false);
      assert.match(r.message, /not .* as when this run checked it/);
    });
    it('refuses when the live server no longer reports the checked source', async () => {
      const r = await run({ checked: { head: prod, source: fp('other') } });
      assert.equal(r.ok, false);
      assert.match(r.message, /doesn't match/);
    });
    it('still requires the cut commit and a production-verify run', async () => {
      assert.match((await run({ checked: { head: prod, source: F }, api: () => ({}) })).message, /production-verify hasn't passed/);
      t.set('release/v1.8.0', t.commit('later', { 'x.txt': 'x\n' }));
      t.set('main', t.git.rev('origin/release/v1.8.0'));
      assert.match((await run({ checked: { head: prod, source: F } })).message, /isn't promoted/);
    });
    it('was inactive at the check: passes while there is still no production, refuses once there is', async () => {
      assert.equal((await run({ checked: { head: '', source: '' } })).ok, false, 'production appeared');
      t.g('update-ref', '-d', 'refs/remotes/origin/production');
      assert.equal((await run({ checked: { head: '', source: '' } })).ok, true);
      assert.equal((await run({ checked: { head: prod, source: F } })).ok, false, 'production is gone');
    });
    it('throws on a malformed checked head or source', async () => {
      for (const checked of [{ head: prod, source: '' }, { head: '', source: F }, { head: 'x', source: F }, { head: prod, source: 'unknown' }]) {
        await assert.rejects(run({ checked }));
      }
    });
  });

  it('fingerprints production\'s head, not the checkout', async () => {
    writeFileSync(join(t.work, 'server/src/app.ts'), 'checkout\n'); // an uncommitted change in the checkout
    assert.equal((await run()).ok, true);
  });
});

/** PATH with a fake gh that answers matching-refs with FAKE_REFS (JSON) and anything else with {}. */
const fakeGh = (refs) => {
  const bin = tmp('prod-gh-');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash
case "$2" in */git/matching-refs/*) printf '%s' "$FAKE_REFS" ;; *) echo '{}' ;; esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_REFS: JSON.stringify(refs) };
};

describe('CLI', () => {
  it('gate is inactive without origin/production and needs a version', () => {
    const t = setup();
    t.commit('init', { 'a.txt': 'a\n' });
    const r = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8.0', '--repo', 'o/r'], { cwd: t.work, encoding: 'utf8', env: fakeGh([]) });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /not active/);
    assert.match(r.stdout, /^production_head=$/m, 'empty outputs while inactive');
    assert.match(r.stdout, /^production_source=$/m);
    const re = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8.0', '--repo', 'o/r', '--checked-head', '', '--checked-source', ''], { cwd: t.work, encoding: 'utf8', env: fakeGh([]) });
    assert.equal(re.status, 0, re.stderr);
    assert.doesNotMatch(re.stdout, /production_head=/, 'the recheck prints no outputs');
    const bad = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8', '--repo', 'o/r'], { cwd: t.work, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    const badRepo = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8.0', '--repo', 'o/r;x'], { cwd: t.work, encoding: 'utf8' });
    assert.equal(badRepo.status, 1);
  });

  it('gate fails, not inactive, when gh can\'t reach GitHub', () => {
    const t = setup();
    t.commit('init', { 'a.txt': 'a\n' });
    const env = fakeGh([]);
    env.FAKE_REFS = 'not json';
    const r = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8.0', '--repo', 'o/r'], { cwd: t.work, encoding: 'utf8', env });
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stdout, /not active/);
  });

  it('gate exits 1 when it refuses', () => {
    const t = setup();
    const c0 = t.commit('init', { 'server/scripts/source-fingerprint.mjs': FINGERPRINT_SCRIPT, 'server/src/app.ts': 'v1\n' });
    t.set('production', c0);
    const cut = t.commit('feat: not promoted', { 'server/src/app.ts': 'v2\n' });
    t.set('main', cut);
    t.set('release/v1.8.0', cut);
    const r = spawnSync(process.execPath, [SCRIPT, 'gate', '--version', '1.8.0', '--repo', 'o/r'],
      { cwd: t.work, encoding: 'utf8', env: fakeGh([{ ref: 'refs/heads/production', object: { sha: c0 } }]) });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /::error::The server for v1\.8\.0 isn't promoted/);
  });

  it('verify refuses an unknown production tree before polling anything', () => {
    const t = setup();
    const m = t.commit('init', { 'server/scripts/source-fingerprint.mjs': FINGERPRINT_SCRIPT, 'server/src/app.ts': 'v1\n' });
    t.set('main', m);
    t.commit('pushed around a promotion', { 'server/src/app.ts': 'evil\n' });
    const r = spawnSync(process.execPath, [SCRIPT, 'verify'], { cwd: t.work, encoding: 'utf8', env: { ...process.env, NOKARU_API_URL: 'http://127.0.0.1:9' }, timeout: 20_000 }); // fails, never polls 30 min
    assert.equal(r.status, 1);
    assert.match(r.stderr, /neither a recent main commit's tree/);
    assert.doesNotMatch(r.stdout, /Expecting source/);
  });

  it('verify times out with the reason: here Cloud still runs the previous head', async () => {
    const t = setup();
    t.commit('one', { 'server/scripts/source-fingerprint.mjs': FINGERPRINT_SCRIPT, 'server/src/app.ts': 'v1\n' });
    const m2 = t.commit('two', { 'server/src/app.ts': 'v2\n' });
    t.set('main', m2);
    const { createServer } = await import('node:http');
    const srv = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(req.url === '/api/health' ? JSON.stringify({ ok: true, source: fp('v1\n') }) : '{}');
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
      const { spawn } = await import('node:child_process');
      const child = spawn(process.execPath, [SCRIPT, 'verify'], {
        cwd: t.work, env: { ...process.env, NOKARU_API_URL: `http://127.0.0.1:${srv.address().port}`, NOKARU_VERIFY_TIMEOUT_MS: '1' },
      });
      let out = '', err = '';
      child.stdout.on('data', (b) => { out += b; });
      child.stderr.on('data', (b) => { err += b; });
      const code = await new Promise((r) => child.on('close', r));
      assert.equal(code, 1, out + err);
      assert.match(out, new RegExp(`Expecting source ${fp('v2\n')}`));
      assert.match(err, /::error::After 1 polls .*production's previous head: Cloud hasn't deployed/);
    } finally {
      srv.close();
    }
  });

  it('refuses an unknown subcommand', () => {
    const r = spawnSync(process.execPath, [SCRIPT, 'nope'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /usage/);
  });
});
