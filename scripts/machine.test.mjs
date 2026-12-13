// Run with: node --test scripts/machine.test.mjs
// scripts/lib/machine.sh, which ready-for-qa.sh and app/scripts/build-qa.sh source: the heavy-job
// lock (waiting, re-entry under a caller's flock, nothing outliving the script keeps it), the
// in-memory path check and the SWC cache default. Needs bash, flock and /proc (Linux).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const LIB = fileURLToPath(new URL('./lib/machine.sh', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));

let base;
before(() => { base = mkdtempSync(join(tmpdir(), 'machine-test-')); });
after(() => rmSync(base, { recursive: true, force: true }));

/** Runs a bash snippet with the library sourced. */
function sh(code, { env = {}, timeout = 20_000 } = {}) {
  const r = spawnSync('bash', ['-c', `set -euo pipefail\n. ${JSON.stringify(LIB)}\n${code}`], {
    encoding: 'utf8', timeout, env: { ...process.env, NOKARU_HEAVY_LOCK_WAIT: '', ...env },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** A lock file of its own for each test. */
let n = 0;
const lockPath = () => join(base, `heavy-${++n}.lock`);

/** Holds `lock` from an unrelated process (not an ancestor of the scripts under test) until released. */
async function holdLock(lock) {
  const child = spawn('flock', [lock, 'sleep', '30'], { stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (spawnSync('flock', ['-n', lock, 'true']).status !== 0) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  return () => new Promise((r) => { child.once('exit', r); child.kill(); });
}

/** A script that takes the heavy lock the way ready-for-qa.sh and build-qa.sh do. */
function lockedScript(lock, body) {
  const path = join(base, `script-${++n}.sh`);
  writeFileSync(path, `set -euo pipefail\n. ${JSON.stringify(LIB)}\nnokaru_heavy_lock ${JSON.stringify(lock)} t "$BASH" "$0" "$@"\n${body}\n`);
  return path;
}

describe('nokaru_heavy_lock', () => {
  it('runs the script once, under the lock, without passing the lock to it', () => {
    const lock = lockPath();
    const script = lockedScript(lock, `
      echo "ran $1"
      flock -n ${JSON.stringify(lock)} true && echo "lock free inside" || echo "lock held inside"
      for fd in /proc/$$/fd/*; do [ "$(readlink "$fd")" = ${JSON.stringify(lock)} ] && echo "lock fd inherited"; done
      exit 3`);
    const r = spawnSync('bash', [script, 'x'], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 3, r.stderr);
    assert.equal(r.stdout, 'ran x\nlock held inside\n');
    assert.equal(spawnSync('flock', ['-n', lock, 'true']).status, 0, 'released after the script');
  });

  it('waits for another holder, says so and who, and gives up after NOKARU_HEAVY_LOCK_WAIT (75)', async () => {
    const lock = lockPath();
    const release = await holdLock(lock);
    try {
      const script = lockedScript(lock, 'echo "ran"');
      const r = spawnSync('bash', [script], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, NOKARU_HEAVY_LOCK_WAIT: '1' } });
      assert.equal(r.status, 75);
      assert.equal(r.stdout, '');
      assert.match(r.stderr, /another heavy job holds .*heavy-\d+\.lock: waiting for it/);
      assert.match(r.stderr, /held by pid \d+: flock .*sleep 30/);
      assert.match(r.stderr, /gave up after 1s waiting/);
    } finally { await release(); }
  });

  it('runs once the other holder lets go', async () => {
    const lock = lockPath();
    const release = await holdLock(lock);
    const script = lockedScript(lock, 'echo "ran"');
    const child = spawn('bash', [script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(out, '', 'still waiting while held');
    await release();
    const status = await new Promise((r) => child.once('exit', r));
    assert.equal(status, 0, err);
    assert.equal(out, 'ran\n');
    assert.match(err, /waiting for it/);
  });

  it('goes straight on under a caller\'s `flock <lock> <cmd>`, however deep', () => {
    const lock = lockPath();
    const script = lockedScript(lock, 'echo "ran $1"');
    for (const cmd of [
      ['flock', lock, 'bash', script, 'direct'],
      ['flock', lock, 'bash', '-c', `bash ${JSON.stringify(script)} nested; true`],
    ]) {
      const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', timeout: 5_000, env: { ...process.env, NOKARU_HEAVY_LOCK_WAIT: '2' } });
      assert.equal(r.status, 0, `${cmd.join(' ')}: ${r.stderr}`);
      assert.match(r.stdout, /^ran (direct|nested)\n$/);
      assert.doesNotMatch(r.stderr, /waiting/);
    }
  });

  it('isn\'t held by a process that outlives the script', () => {
    const lock = lockPath();
    const script = lockedScript(lock, '(sleep 5 >/dev/null 2>&1 &) ; echo "ran"');
    const r = spawnSync('bash', [script], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(spawnSync('flock', ['-n', lock, 'true']).status, 0, 'free while the leftover sleep runs');
  });

  it('runs without the lock, saying so, when flock is missing', () => {
    const lock = lockPath();
    const bin = join(base, 'nofl');
    mkdirSync(bin, { recursive: true });
    for (const tool of ['bash', 'dirname', 'mkdir', 'stat', 'awk', 'cat', 'cut', 'ps']) {
      const real = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
      if (real) symlinkSync(real, join(bin, tool));
    }
    const r = sh(`nokaru_heavy_lock ${JSON.stringify(lock)} t true; echo "went on"`, { env: { PATH: bin } });
    assert.equal(r.status, 0, r.err);
    assert.equal(r.out, 'went on\n');
    assert.match(r.err, /flock not found: running without the heavy-job lock/);
  });
});

describe('nokaru_in_ram', () => {
  const inRam = (p) => sh(`nokaru_in_ram ${JSON.stringify(p)} && echo yes || echo no`).out.trim();

  it('counts /tmp and /dev/shm, existing or not', () => {
    assert.equal(inRam('/tmp'), 'yes');
    assert.equal(inRam('/tmp/not/made/yet'), 'yes');
    assert.equal(inRam('/dev/shm/x'), 'yes');
  });

  it('counts a tmpfs mounted anywhere else, by its filesystem', (t) => {
    const mounts = readFileSync('/proc/mounts', 'utf8').split('\n').map((l) => l.split(' '))
      .filter(([, dir, type]) => type === 'tmpfs' && dir && !/^\/(tmp|dev\/shm)(\/|$)/.test(dir) && existsSync(dir));
    if (!mounts.length) return t.skip('no other tmpfs mounted here');
    assert.equal(inRam(join(mounts[0][1], 'nokaru-not-made')), 'yes', mounts[0][1]);
  });

  it('doesn\'t count the checkout on disk', (t) => {
    const type = spawnSync('stat', ['-f', '-c', '%T', REPO], { encoding: 'utf8' }).stdout.trim();
    if (/tmpfs|ramfs/.test(type) || REPO.startsWith('/tmp/')) return t.skip(`the checkout itself is on ${type}`);
    assert.equal(inRam(join(REPO, 'no-such-dir/x')), 'no');
  });
});

describe('nokaru_swc_cache', () => {
  const swc = (b, env = {}) => sh(`nokaru_swc_cache t ${JSON.stringify(b)} && echo "$SWC_NATIVE_BINDING_CACHE"`, { env: { SWC_NATIVE_BINDING_CACHE: '', ...env } });

  it('makes a private cache under <base> and exports it', () => {
    const b = join(base, 'swc-fresh');
    const r = swc(b);
    assert.equal(r.status, 0, r.err);
    assert.equal(r.out, `${b}/swc-native\n`);
    assert.equal(statSync(b).mode & 0o777, 0o700);
    assert.equal(statSync(join(b, 'swc-native')).mode & 0o777, 0o700);
  });

  it('keeps a cache the caller set', () => {
    const r = swc(join(base, 'unused'), { SWC_NATIVE_BINDING_CACHE: '/somewhere/else' });
    assert.equal(r.status, 0);
    assert.equal(r.out, '/somewhere/else\n');
    assert.equal(existsSync(join(base, 'unused')), false);
  });

  it('refuses a symlinked base or cache', () => {
    const real = join(base, 'swc-real');
    mkdirSync(join(real, 'swc-native'), { recursive: true });
    const linkedBase = join(base, 'swc-link');
    symlinkSync(real, linkedBase);
    let r = swc(linkedBase);
    assert.equal(r.status, 1);
    assert.match(r.err, /swc-link isn't a directory of yours/);

    const b = join(base, 'swc-linked-cache');
    mkdirSync(b);
    symlinkSync(join(real, 'swc-native'), join(b, 'swc-native'));
    r = swc(b);
    assert.equal(r.status, 1);
    assert.match(r.err, /swc-native isn't a directory of yours/);
  });
});
