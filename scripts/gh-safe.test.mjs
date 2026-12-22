// Run with: node --test scripts/gh-safe.test.mjs
// scripts/lib/gh-safe.mjs (pure rules and runSafe with fake deps) and scripts/gh-safe.sh (the shared
// lock, with a fake `gh` on PATH, so nothing reaches GitHub). Needs flock.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  BULK_PER_RUN,
  EXIT_GAVE_UP,
  EXIT_YIELD,
  HOUR_MS,
  classifyFailure,
  nextBackoff,
  parseHeaders,
  parseLog,
  planWrite,
  runSafe,
} from './lib/gh-safe.mjs';

const SCRIPT = fileURLToPath(new URL('./gh-safe.sh', import.meta.url));
const NOW = 1_800_000_000_000;
const at = (ago, lane = 'normal') => ({ t: NOW - ago, lane });
const many = (n, lane, spreadMs = HOUR_MS - 60_000, newestAgo = 60_000) =>
  Array.from({ length: n }, (_, i) => at(newestAgo + Math.floor((spreadMs * i) / Math.max(1, n)), lane)).sort((a, b) => a.t - b.t);

describe('planWrite', () => {
  it('a normal write 1 s after the last waits 2 s; a bulk one 9 s', () => {
    assert.deepEqual(planWrite({ lane: 'normal', now: NOW, log: [at(1000)] }), { waitMs: 2000, reason: 'gap' });
    assert.deepEqual(planWrite({ lane: 'bulk', now: NOW, log: [at(1000)] }), { waitMs: 9000, reason: 'gap' });
  });

  it('goes at once with an empty log, or after the gap', () => {
    assert.deepEqual(planWrite({ lane: 'normal', now: NOW, log: [] }), { waitMs: 0, reason: 'ok' });
    assert.deepEqual(planWrite({ lane: 'release', now: NOW, log: [at(3000)] }), { waitMs: 0, reason: 'ok' });
  });

  it('120 normal writes in the hour: waits until the oldest ages out', () => {
    const log = many(120, 'normal');
    const { waitMs, reason } = planWrite({ lane: 'normal', now: NOW, log });
    assert.equal(reason, 'normal-cap');
    assert.equal(waitMs, log[0].t + HOUR_MS - NOW);
  });

  it('119 normal writes: no cap wait', () => {
    assert.equal(planWrite({ lane: 'normal', now: NOW, log: many(119, 'normal') }).reason, 'ok');
  });

  it('399 writes in all lanes: normal waits, release does not', () => {
    const log = many(399, 'bulk');
    assert.equal(planWrite({ lane: 'normal', now: NOW, log }).reason, 'total-cap');
    assert.equal(planWrite({ lane: 'bulk', now: NOW, log }).reason, 'total-cap');
    assert.deepEqual(planWrite({ lane: 'release', now: NOW, log }), { waitMs: 0, reason: 'ok' });
  });

  it('398 writes: a normal write may still go', () => {
    assert.equal(planWrite({ lane: 'normal', now: NOW, log: many(398, 'bulk') }).reason, 'ok');
  });

  it('release with 500 normal writes logged: only the 3 s gap', () => {
    assert.deepEqual(planWrite({ lane: 'release', now: NOW, log: [...many(499, 'normal'), at(1000)] }), { waitMs: 2000, reason: 'gap' });
  });

  it('bulk yields to a waiting release write and to release-publish, and stops at 100', () => {
    assert.equal(planWrite({ lane: 'bulk', now: NOW, log: [], releaseWaiting: true }).reason, 'release-waiting');
    assert.ok(planWrite({ lane: 'bulk', now: NOW, log: [], releaseWaiting: true }).waitMs > 0);
    assert.equal(planWrite({ lane: 'bulk', now: NOW, log: [], publishRunning: true }).reason, 'release-publish');
    assert.deepEqual(planWrite({ lane: 'bulk', now: NOW, log: [], bulkCount: BULK_PER_RUN }), { waitMs: Infinity, reason: 'bulk-cap' });
    assert.equal(planWrite({ lane: 'bulk', now: NOW, log: [], bulkCount: BULK_PER_RUN - 1 }).reason, 'ok');
  });

  it('normal and release ignore releaseWaiting and publishRunning', () => {
    for (const lane of ['normal', 'release']) {
      assert.equal(planWrite({ lane, now: NOW, log: [], releaseWaiting: true, publishRunning: true, bulkCount: 500 }).reason, 'ok');
    }
  });

  it('refuses an unknown lane', () => assert.throws(() => planWrite({ lane: 'fast', now: NOW, log: [] }), /Unknown lane/));
});

describe('classifyFailure', () => {
  it('secondary rate limit text with exit 1 and no HTTP code', () => {
    assert.deepEqual(classifyFailure({ stderr: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }), { rateLimited: true, retryAfterMs: null });
  });
  it('HTTP 403 with retry-after: 30', () => {
    assert.deepEqual(classifyFailure({ code: 403, headers: { 'Retry-After': '30' } }), { rateLimited: true, retryAfterMs: 30000 });
  });
  it('429, from the code or from gh\'s "HTTP 429" text', () => {
    assert.equal(classifyFailure({ code: 429 }).rateLimited, true);
    assert.equal(classifyFailure({ stderr: 'HTTP 429: Too Many Requests (https://api.github.com/graphql)' }).rateLimited, true);
  });
  it('403 from gh text naming a rate limit, or abuse detection', () => {
    assert.equal(classifyFailure({ stderr: 'HTTP 403: API rate limit exceeded for user ID 1.' }).rateLimited, true);
    assert.equal(classifyFailure({ stderr: 'You have triggered an abuse detection mechanism.' }).rateLimited, true);
  });
  it('a plain 403 (no permission) and a 404 are not rate limits', () => {
    assert.deepEqual(classifyFailure({ stderr: 'HTTP 403: Resource not accessible by integration' }), { rateLimited: false, retryAfterMs: null });
    assert.deepEqual(classifyFailure({ code: 404 }), { rateLimited: false, retryAfterMs: null });
  });
});

describe('nextBackoff', () => {
  it('60 s, doubling, to 15 min, then null', () => {
    const seen = [];
    for (let b = nextBackoff(null); b !== null; b = nextBackoff(b)) seen.push(b);
    assert.deepEqual(seen, [60000, 120000, 240000, 480000, 900000]);
  });
});

describe('parseHeaders', () => {
  it('reads `gh api -i` headers, case-folded', () => {
    assert.deepEqual(parseHeaders('HTTP/2.0 403 Forbidden\r\nRetry-After: 30\r\nX-Thing: a: b\r\n\r\n{"message":"x"}'), { 'retry-after': '30', 'x-thing': 'a: b' });
  });
  it('ignores output that is not headers', () => assert.deepEqual(parseHeaders('{"Retry-After": 5}'), {}));
});

describe('parseLog', () => {
  it('keeps the last hour, skips old, future and malformed lines', () => {
    const text = [`${NOW - HOUR_MS - 1} normal`, `${NOW - 5000} release`, 'garbage', `${NOW - 10} bulk extra`, `${NOW + 3_600_000} normal`, '', `${NOW - 1000} bulk`, `x${NOW} normal`].join('\n');
    assert.deepEqual(parseLog(text, NOW), [{ t: NOW - 5000, lane: 'release' }, { t: NOW - 1000, lane: 'bulk' }]);
  });
  it('an empty or missing log is empty', () => {
    assert.deepEqual(parseLog('', NOW), []);
    assert.deepEqual(parseLog(undefined, NOW), []);
  });
});

/** Fake deps for runSafe; `results` are exec's answers in order (the last repeats). */
function fakeDeps({ results = [{ code: 0 }], log = '', releaseWaiting = false, publishRunning = false, budget = null, bulkCount = 0 } = {}) {
  const calls = { exec: 0, sleeps: [], yieldMs: null, appended: [], notes: [], bumps: 0 };
  let t = NOW;
  return {
    calls,
    deps: {
      exec: () => results[Math.min(calls.exec++, results.length - 1)],
      sleep: async (ms) => {
        calls.sleeps.push(ms);
        t += ms;
      },
      now: () => t,
      readLog: () => log,
      appendLog: (line) => calls.appended.push(line),
      releaseWaiting: () => releaseWaiting,
      publishRunning: () => publishRunning,
      budget: () => budget,
      bulkCount: () => bulkCount,
      bumpBulk: () => calls.bumps++,
      setYield: (ms) => (calls.yieldMs = ms),
      note: (s) => calls.notes.push(s),
    },
  };
}

describe('runSafe', () => {
  const limited = { code: 1, stdout: '', stderr: 'You have exceeded a secondary rate limit' };
  it('rate-limited once, then ok: sleeps 60 s once and returns 0', async () => {
    const { deps, calls } = fakeDeps({ results: [limited, { code: 0 }] });
    assert.equal(await runSafe({ lane: 'normal', args: ['issue', 'create'], deps }), 0);
    assert.deepEqual(calls.sleeps, [60000]);
    assert.equal(calls.exec, 2);
    assert.equal(calls.appended.length, 2, 'every attempt is logged');
  });

  it('always rate-limited: gives up with 75 after the 15 min step', async () => {
    const { deps, calls } = fakeDeps({ results: [limited] });
    assert.equal(await runSafe({ lane: 'release', args: ['pr', 'merge'], deps }), EXIT_GAVE_UP);
    assert.deepEqual(calls.sleeps, [60000, 120000, 240000, 480000, 900000]);
    assert.match(calls.notes.at(-1), /giving up/);
  });

  it('honours Retry-After from `gh api -i` output', async () => {
    const { deps, calls } = fakeDeps({ results: [{ code: 1, stdout: 'HTTP/2.0 403 Forbidden\nRetry-After: 7\n\n{}', stderr: 'gh: HTTP 403' }, { code: 0 }] });
    assert.equal(await runSafe({ lane: 'normal', args: ['api', '-i', 'x'], deps }), 0);
    assert.deepEqual(calls.sleeps, [7000]);
  });

  it('a plain failure returns gh\'s code at once, no retry', async () => {
    const { deps, calls } = fakeDeps({ results: [{ code: 4, stdout: '', stderr: 'HTTP 404: Not Found' }] });
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), 4);
    assert.equal(calls.exec, 1);
    assert.deepEqual(calls.sleeps, []);
  });

  it('logs a write when gh finishes, so the next gap counts from the end of the call (#1070)', async () => {
    const { deps, calls } = fakeDeps();
    let t = NOW;
    deps.now = () => t;
    deps.exec = () => {
      t += 5000; // a slow gh: spawn plus the request
      return { code: 0 };
    };
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), 0);
    assert.deepEqual(calls.appended, [`${NOW + 5000} normal`]);
  });

  it('a gh call that throws is still logged, and the error goes on', async () => {
    const { deps, calls } = fakeDeps();
    deps.exec = () => {
      throw new Error('spawn failed');
    };
    await assert.rejects(runSafe({ lane: 'bulk', args: ['x'], deps }), /spawn failed/);
    assert.equal(calls.appended.length, 1);
    assert.equal(calls.bumps, 1, 'a bulk write counts against the run before it goes');
  });

  it('sleeps a normal gap under the lock', async () => {
    const { deps, calls } = fakeDeps({ log: `${NOW - 1000} normal` });
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), 0);
    assert.deepEqual(calls.sleeps, [2000]);
  });

  it('a bulk gap yields the lock instead of sleeping under it', async () => {
    const { deps, calls } = fakeDeps({ log: `${NOW - 1000} bulk` });
    assert.equal(await runSafe({ lane: 'bulk', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.yieldMs, 9000);
    assert.equal(calls.exec, 0);
  });

  it('even a short bulk gap (2 s) is waited outside the lock', async () => {
    const { deps, calls } = fakeDeps({ log: `${NOW - 8000} bulk` });
    assert.equal(await runSafe({ lane: 'bulk', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.yieldMs, 2000);
    assert.deepEqual(calls.sleeps, []);
  });

  it('bulk yields to a waiting release write, writing nothing', async () => {
    const { deps, calls } = fakeDeps({ releaseWaiting: true });
    assert.equal(await runSafe({ lane: 'bulk', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.exec, 0);
    assert.deepEqual(calls.appended, []);
  });

  it('a capped normal write yields', async () => {
    const log = many(120, 'normal');
    const { deps, calls } = fakeDeps({ log: log.map((e) => `${e.t} ${e.lane}`).join('\n') });
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.yieldMs, log[0].t + HOUR_MS - NOW);
    assert.equal(calls.exec, 0);
  });

  it('a normal gap longer than 3 s (a log line from a clock running ahead) yields the lock', async () => {
    const { deps, calls } = fakeDeps({ log: `${NOW + 10_000} normal` });
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.yieldMs, 13_000);
    assert.deepEqual(calls.sleeps, []);
  });

  it('a low GraphQL budget alone also holds a normal write', async () => {
    const { deps, calls } = fakeDeps({ budget: { rest: 4000, graphql: 499, resetMs: NOW + 30_000 } });
    assert.equal(await runSafe({ lane: 'normal', args: ['x'], deps }), EXIT_YIELD);
    assert.equal(calls.yieldMs, 30_000);
    assert.equal(calls.exec, 0);
  });

  it('a low budget holds normal and bulk until the reset, never release', async () => {
    const budget = { rest: 499, graphql: 4000, resetMs: NOW + 120_000 };
    for (const lane of ['normal', 'bulk']) {
      const { deps, calls } = fakeDeps({ budget });
      assert.equal(await runSafe({ lane, args: ['x'], deps }), EXIT_YIELD, lane);
      assert.equal(calls.yieldMs, 120_000);
    }
    const { deps, calls } = fakeDeps({ budget });
    assert.equal(await runSafe({ lane: 'release', args: ['x'], deps }), 0);
    assert.equal(calls.exec, 1);
  });

  it('a bulk run that has made 100 writes stops with 75, and each bulk write is counted', async () => {
    const done = fakeDeps({ bulkCount: BULK_PER_RUN });
    assert.equal(await runSafe({ lane: 'bulk', args: ['x'], deps: done.deps }), EXIT_GAVE_UP);
    assert.equal(done.calls.exec, 0);
    const one = fakeDeps({ bulkCount: 3 });
    assert.equal(await runSafe({ lane: 'bulk', args: ['x'], deps: one.deps }), 0);
    assert.equal(one.calls.bumps, 1);
  });
});

// ── gh-safe.sh, with a fake gh that records each call's time and arguments ──

let base;
let bin;
before(() => {
  base = mkdtempSync(join(tmpdir(), 'gh-safe-test-'));
  bin = join(base, 'bin');
  mkdirSync(bin);
  // Records "<monotonic ms> <args>" (process.hrtime: a wall-clock step can't skew a gap, #1070);
  // `slow` sleeps 2 s first; `limited` fails like a secondary limit
  // once per $FAKE_GH_DIR, then succeeds; rate_limit and run list answer for the budget and
  // release-publish checks.
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
case "$1 $2" in
  "api rate_limit") echo '{"resources":{"core":{"remaining":4000,"reset":1},"graphql":{"remaining":4000,"reset":1}}}'; exit 0 ;;
  "run list") echo '[]'; exit 0 ;;
esac
[ "$1" = slow ] && sleep 2
if [ "$1" = limited ] && [ ! -e "$FAKE_GH_DIR/limited-once" ]; then
  : > "$FAKE_GH_DIR/limited-once"
  echo "You have exceeded a secondary rate limit" >&2
  exit 1
fi
echo "$(node -e 'process.stdout.write(String(process.hrtime.bigint() / 1000000n))') $*" >> "$FAKE_GH_DIR/calls"
echo "out: $*"
`
  );
  chmodSync(join(bin, 'gh'), 0o755);
});
after(() => rmSync(base, { recursive: true, force: true }));

const fresh = () => {
  const dir = mkdtempSync(join(base, 'run-'));
  return { dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GH_SAFE_DIR: join(dir, 'scratch'), FAKE_GH_DIR: dir } };
};
const calls = (dir) =>
  existsSync(join(dir, 'calls'))
    ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').map((l) => ({ t: Number(l.split(' ')[0]), args: l.split(' ').slice(1).join(' ') }))
    : [];
const runSh = (env, args) => spawnSync('bash', [SCRIPT, ...args], { env, encoding: 'utf8' });
const startSh = (env, args) =>
  new Promise((resolve) => {
    const p = spawn('bash', [SCRIPT, ...args], { env });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
/** The fake gh's clock: monotonic ms, comparable across processes. */
const monoMs = () => Number(process.hrtime.bigint() / 1000000n);

describe('gh-safe.sh', () => {
  it('passes gh\'s output and exit code through, and logs the write', () => {
    const { dir, env } = fresh();
    const r = runSh(env, ['--lane', 'release', '--', 'pr', 'merge', '12']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'out: pr merge 12\n');
    assert.match(readFileSync(join(dir, 'scratch', 'gh-write.log'), 'utf8'), /^\d+ release\n$/);
  });

  it('two writers from different worktrees: the second waits for the lock, and the gap holds', async () => {
    const { dir, env } = fresh();
    // The wall clock steps back 1 s after the first call, as a CI runner's clock sync did at boot
    // (#1070): the gap is measured on the monotonic clock, so a step can't fake a short one
    const shim = join(dir, 'shim');
    mkdirSync(shim);
    const realDate = spawnSync('bash', ['-c', 'command -v date'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      join(shim, 'date'),
      `#!/usr/bin/env bash\nt="$(${realDate} "$@")"\nif [ -e ${JSON.stringify(join(dir, 'stepped'))} ]; then echo $((t - 1000)); else : > ${JSON.stringify(join(dir, 'stepped'))}; echo "$t"; fi\n`
    );
    chmodSync(join(shim, 'date'), 0o755);
    const stepped = { ...env, PATH: `${shim}:${env.PATH}` };
    const [a, b] = await Promise.all([startSh(stepped, ['--', 'issue', 'create', 'a']), startSh(stepped, ['--', 'issue', 'create', 'b'])]);
    assert.equal(a.code, 0, a.out);
    assert.equal(b.code, 0, b.out);
    const c = calls(dir);
    assert.equal(c.length, 2);
    assert.ok(c[1].t - c[0].t >= 3000, `gap was ${c[1].t - c[0].t} ms`);
  });

  it('a release write queued behind a slow write goes before a bulk run', async () => {
    const { dir, env } = fresh();
    const slow = startSh(env, ['--', 'slow']); // holds the lock about 2 s
    await delay(500);
    const bulk = startSh({ ...env, GH_SAFE_RUN: 'test' }, ['--lane', 'bulk', '--', 'bulk-write']);
    await delay(300);
    const release = startSh(env, ['--lane', 'release', '--', 'release-write']);
    const results = await Promise.all([slow, bulk, release]);
    for (const r of results) assert.equal(r.code, 0, r.out);
    assert.deepEqual(calls(dir).map((c) => c.args), ['slow', 'release-write', 'bulk-write']);
  });

  it('waits for the lock: nothing is written while another process holds it', async () => {
    const { dir, env } = fresh();
    mkdirSync(env.GH_SAFE_DIR, { recursive: true });
    const holder = spawn('flock', [join(env.GH_SAFE_DIR, 'gh-write.lock'), 'sleep', '2']);
    await delay(300);
    const started = monoMs();
    const r = await startSh(env, ['--', 'issue', 'create', 'x']);
    await new Promise((res) => (holder.exitCode !== null ? res() : holder.on('close', res)));
    assert.equal(r.code, 0, r.out);
    assert.ok(calls(dir)[0].t - started >= 1500, `wrote ${calls(dir)[0].t - started} ms after starting, while the lock was held`);
  });

  it('a release write marks itself waiting while it queues for the lock, and clears it after', async () => {
    const { env } = fresh();
    mkdirSync(env.GH_SAFE_DIR, { recursive: true });
    const holder = spawn('flock', [join(env.GH_SAFE_DIR, 'gh-write.lock'), 'sleep', '2']);
    await delay(300);
    const release = startSh(env, ['--lane', 'release', '--', 'release-write']);
    await delay(800);
    const marks = () => readdirSync(env.GH_SAFE_DIR).filter((f) => f.startsWith('gh-release-waiting.'));
    assert.equal(marks().length, 1, 'marked while waiting');
    assert.equal((await release).code, 0);
    assert.deepEqual(marks(), [], 'cleared once it had the lock');
    await new Promise((res) => (holder.exitCode !== null ? res() : holder.on('close', res)));
  });

  it('a bulk write holds back while a live release write is marked waiting', { timeout: 60_000 }, async () => {
    const { dir, env } = fresh();
    mkdirSync(env.GH_SAFE_DIR, { recursive: true });
    const mark = join(env.GH_SAFE_DIR, `gh-release-waiting.${process.pid}`); // a live pid: this test
    writeFileSync(mark, '');
    const bulk = startSh({ ...env, GH_SAFE_RUN: 'test' }, ['--lane', 'bulk', '--', 'bulk-write']);
    await delay(3000);
    assert.deepEqual(calls(dir), [], 'nothing written while the release write waits');
    rmSync(mark);
    assert.equal((await bulk).code, 0);
    assert.deepEqual(calls(dir).map((c) => c.args), ['bulk-write']);
  });

  it('a stale release mark (dead pid) is ignored', { timeout: 30_000 }, async () => {
    const { dir, env } = fresh();
    mkdirSync(env.GH_SAFE_DIR, { recursive: true });
    // A pid that has exited: a child run to completion
    const dead = spawnSync('true').pid;
    writeFileSync(join(env.GH_SAFE_DIR, `gh-release-waiting.${dead}`), '');
    const started = monoMs();
    const r = await startSh({ ...env, GH_SAFE_RUN: 'test' }, ['--lane', 'bulk', '--', 'bulk-write']);
    assert.equal(r.code, 0, r.out);
    assert.equal(calls(dir).length, 1);
    assert.ok(monoMs() - started < 4000, `took ${monoMs() - started} ms: it waited on a dead mark`);
    assert.doesNotMatch(r.out, /release-waiting/);
  });

  it('a long wait is slept a minute at a time, with the lock released', { timeout: 30_000 }, () => {
    const { dir, env } = fresh();
    mkdirSync(env.GH_SAFE_DIR, { recursive: true });
    // 120 normal writes in the last hour: the next normal write waits about 59 min. A fake sleep
    // records how long it was asked to wait, then empties the log so the retry can go.
    const log = join(env.GH_SAFE_DIR, 'gh-write.log');
    const now = Date.now();
    writeFileSync(log, Array.from({ length: 120 }, (_, i) => `${now - 60_000 - i * 1000} normal`).join('\n') + '\n');
    const sbin = mkdtempSync(join(base, 'sleep-'));
    writeFileSync(join(sbin, 'sleep'), `#!/usr/bin/env bash\necho "$1" >> ${JSON.stringify(join(dir, 'slept'))}\n: > ${JSON.stringify(log)}\n`);
    chmodSync(join(sbin, 'sleep'), 0o755);
    const r = runSh({ ...env, PATH: `${sbin}:${env.PATH}` }, ['--', 'issue', 'create', 'x']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(dir, 'slept'), 'utf8'), '60\n');
    assert.equal(calls(dir).length, 1);
  });

  it('backs off on a secondary rate limit and tries again', { timeout: 120_000 }, async () => {
    const { dir, env } = fresh();
    // The 60 s backoff is real here: skip unless asked, the unit test covers the timing
    if (!process.env.GH_SAFE_SLOW_TESTS) return;
    const r = await startSh(env, ['--', 'limited']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /rate-limited; waiting 60 s/);
    assert.equal(calls(dir).length, 1);
  });

  it('the bulk lane needs GH_SAFE_RUN', () => {
    const { env } = fresh();
    const r = runSh(env, ['--lane', 'bulk', '--', 'x']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /GH_SAFE_RUN/);
  });

  it('refuses a bad lane, missing --, and a symlinked directory', () => {
    const { dir, env } = fresh();
    assert.equal(runSh(env, ['--lane', 'fast', '--', 'x']).status, 2);
    assert.equal(runSh(env, ['pr', 'merge']).status, 2);
    const link = join(dir, 'link');
    spawnSync('ln', ['-s', join(dir), link]);
    const r = runSh({ ...env, GH_SAFE_DIR: link }, ['--', 'x']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /symlink/);
  });

  it('budget prints both numbers', () => {
    const { env } = fresh();
    const r = runSh(env, ['budget']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'rest=4000 graphql=4000\n');
  });

  it('shellcheck is clean', () => {
    const r = spawnSync('shellcheck', ['-S', 'warning', SCRIPT], { encoding: 'utf8' });
    if (r.error) return; // no shellcheck here; CI's ready-for-qa runs it
    assert.equal(r.status, 0, r.stdout);
  });
});
