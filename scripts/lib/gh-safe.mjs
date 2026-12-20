#!/usr/bin/env node
/**
 * gh-safe: the one path for GitHub writes from every Nokaru session, so all of them together stay
 * well inside GitHub's rate limits (docs/superpowers roadmap design, 2026-12-19, "Builder-check
 * answers"). Run it through scripts/gh-safe.sh, which holds the shared lock around this process.
 *
 * Lanes, one lock and one log shared by every worktree:
 *   release  merges, promotions, release steps, QA and Security verdicts: a 3 s gap, never held by
 *            the hourly caps or the budget check.
 *   normal   filing and triage: a 3 s gap, at most 120 normal writes an hour.
 *   bulk     migrations and mass triage: a 10 s gap, at most 100 writes per run (GH_SAFE_RUN). It
 *            yields to a release write waiting on the lock and to a pending or running
 *            release-publish run.
 *   All lanes together stay under 400 writes an hour (GitHub's secondary limit is about 500).
 *
 * Backoff: a rate-limited answer (HTTP 429, or a 403 or any failure whose text says rate limit or
 * abuse, or one with Retry-After) waits Retry-After, else 60 s doubling to 15 min, then gives up
 * with exit 75. Every attempt is logged as a write: GitHub counts it either way.
 *
 * Only a normal or release 3 s gap is slept under the lock. Any other planned wait (a bulk gap, a
 * cap, a low budget) exits 76 with the wait in GH_SAFE_YIELD_FILE, and gh-safe.sh drops the lock,
 * sleeps, and plans again. So a capped or bulk write never holds up a release write.
 *
 * A rate-limit backoff is the exception, on purpose: it is slept holding the lock, in every lane.
 * GitHub's limits apply to the whole token, so while one write is being refused every other
 * session's would be too, and letting them through would only prolong the limit.
 *
 *   node scripts/lib/gh-safe.mjs run --lane <release|normal|bulk> -- <gh args…>
 *   node scripts/lib/gh-safe.mjs budget
 *
 * Tested by scripts/lib/gh-safe.test.mjs.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const HOUR_MS = 3_600_000;
export const LANES = ['release', 'normal', 'bulk'];
export const GAP_MS = { release: 3_000, normal: 3_000, bulk: 10_000 };
export const NORMAL_PER_HOUR = 120;
export const TOTAL_PER_HOUR = 400; // kept under: a write may go only while fewer than 399 are logged
export const BULK_PER_RUN = 100;
export const BUDGET_FLOOR = 500;
export const CACHE_MS = 60_000;
/** Longest wait slept while holding the lock (a normal or release gap); anything longer yields it. */
export const MAX_LOCKED_WAIT_MS = 3_000;
export const EXIT_GAVE_UP = 75;
export const EXIT_YIELD = 76;

/** The writes logged in the last hour, oldest first. Old and malformed lines are skipped. */
export function parseLog(text, now) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = /^(\d{10,16}) (release|normal|bulk)$/.exec(line.trim());
    if (!m) continue;
    const t = Number(m[1]);
    if (!Number.isSafeInteger(t) || t > now + 60_000 || now - t >= HOUR_MS) continue;
    out.push({ t, lane: m[2] });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** How long until fewer than `max` of these times are within the hour (0 when already so). */
function capWait(times, max, now) {
  if (times.length < max) return 0;
  const sorted = [...times].sort((a, b) => a - b);
  return Math.max(0, sorted[times.length - max] + HOUR_MS - now);
}

/**
 * When the next write in `lane` may go. Pure. `log` is parseLog's answer. Answers
 * `{ waitMs, reason }`: reason `ok`, `gap`, `normal-cap`, `total-cap`, `release-waiting`,
 * `release-publish` or `bulk-cap` (waitMs Infinity: this run is done).
 */
export function planWrite({ lane, now, log, releaseWaiting = false, publishRunning = false, bulkCount = 0 }) {
  if (!LANES.includes(lane)) throw new Error(`Unknown lane: ${lane}`);
  const last = log.length ? Math.max(...log.map((e) => e.t)) : -Infinity;
  const gap = Math.max(0, last + GAP_MS[lane] - now);
  if (lane === 'release') return { waitMs: gap, reason: gap ? 'gap' : 'ok' };
  if (lane === 'bulk') {
    if (bulkCount >= BULK_PER_RUN) return { waitMs: Infinity, reason: 'bulk-cap' };
    if (releaseWaiting) return { waitMs: 5_000, reason: 'release-waiting' };
    if (publishRunning) return { waitMs: CACHE_MS, reason: 'release-publish' };
  }
  const waits = [[gap, 'gap'], [capWait(log.map((e) => e.t), TOTAL_PER_HOUR - 1, now), 'total-cap']];
  if (lane === 'normal') waits.push([capWait(log.filter((e) => e.lane === 'normal').map((e) => e.t), NORMAL_PER_HOUR, now), 'normal-cap']);
  const [waitMs, reason] = waits.reduce((a, b) => (b[0] > a[0] ? b : a));
  return { waitMs, reason: waitMs ? reason : 'ok' };
}

/**
 * Whether a failed gh call was rate-limited, and the Retry-After it gave, if any. Pure. `code` is
 * the HTTP status when known; gh often reports only text ("HTTP 403: …", "You have exceeded a
 * secondary rate limit"), so the status is also read from stderr. A plain 403 (no permission) is
 * not a rate limit.
 */
export function classifyFailure({ code = null, stderr = '', headers = {} }) {
  const text = String(stderr ?? '');
  const status = code ?? (Number(/\bHTTP (\d{3})\b/.exec(text)?.[1]) || null);
  const lower = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const seconds = Number.parseInt(lower['retry-after'], 10);
  const retryAfterMs = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  const saysLimit = /rate limit|abuse detection/i.test(text);
  const rateLimited = status === 429 || saysLimit || (status === 403 && retryAfterMs !== null);
  return { rateLimited, retryAfterMs: rateLimited ? retryAfterMs : null };
}

/** The next backoff after `prevMs`: 60 s, doubling, capped at 15 min; null once 15 min was used. */
export function nextBackoff(prevMs) {
  if (prevMs == null) return 60_000;
  if (prevMs >= 900_000) return null;
  return Math.min(prevMs * 2, 900_000);
}

/** Response headers from `gh api -i` output (the block before the first blank line), else {}. */
export function parseHeaders(stdout) {
  const text = String(stdout ?? '');
  if (!/^HTTP\/[\d.]+ \d{3}/.test(text)) return {};
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (line === '') break;
    const m = /^([\w-]+):\s*(.*)$/.exec(line);
    if (m) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

/**
 * One write under the lane rules. `deps`: exec(args) → { code, stdout, stderr }; sleep(ms);
 * now(); readLog() → text; appendLog(line); releaseWaiting(); publishRunning(); budget() →
 * { rest, graphql, resetMs } | null; bulkCount(); bumpBulk(); setYield(ms); note(text).
 * Answers the exit code: gh's, EXIT_GAVE_UP, or EXIT_YIELD after setYield.
 */
export async function runSafe({ lane, args, deps }) {
  const now = deps.now();
  const log = parseLog(deps.readLog(), now);
  const bulk = lane === 'bulk';
  const plan = planWrite({
    lane,
    now,
    log,
    releaseWaiting: bulk ? deps.releaseWaiting() : false,
    publishRunning: bulk ? deps.publishRunning() : false,
    bulkCount: bulk ? deps.bulkCount() : 0,
  });
  if (plan.reason === 'bulk-cap') {
    deps.note(`gh-safe: this bulk run (GH_SAFE_RUN) has made ${BULK_PER_RUN} writes; start a new run later.`);
    return EXIT_GAVE_UP;
  }
  // Only a normal or release gap (3 s) is slept holding the lock; bulk always waits outside it, so
  // a release write that arrives meanwhile goes first
  if (plan.waitMs > 0 && (bulk || plan.reason !== 'gap' || plan.waitMs > MAX_LOCKED_WAIT_MS)) {
    deps.note(`gh-safe: ${lane} write waits ${Math.ceil(plan.waitMs / 1000)} s (${plan.reason}).`);
    deps.setYield(plan.waitMs);
    return EXIT_YIELD;
  }
  if (lane !== 'release') {
    const b = deps.budget();
    if (b && (b.rest < BUDGET_FLOOR || b.graphql < BUDGET_FLOOR)) {
      const waitMs = Math.max(1_000, b.resetMs - now);
      deps.note(`gh-safe: API budget low (rest=${b.rest} graphql=${b.graphql}); waiting ${Math.ceil(waitMs / 1000)} s for the reset.`);
      deps.setYield(waitMs);
      return EXIT_YIELD;
    }
  }
  if (plan.waitMs > 0) await deps.sleep(plan.waitMs);

  let backoff = null;
  for (;;) {
    if (bulk) deps.bumpBulk();
    let r;
    try {
      r = deps.exec(args);
    } finally {
      // Logged when gh finishes, not before it starts: the next writer's gap then counts from the
      // end of this call, so a slow spawn can't shorten it (#1070)
      deps.appendLog(`${deps.now()} ${lane}`);
    }
    if (r.code === 0) return 0;
    const { rateLimited, retryAfterMs } = classifyFailure({ stderr: r.stderr, headers: parseHeaders(r.stdout) });
    if (!rateLimited) return r.code;
    backoff = nextBackoff(backoff);
    if (backoff === null) {
      deps.note('gh-safe: still rate-limited after backing off for 15 min; giving up. Do not retry by hand: tell the PM.');
      return EXIT_GAVE_UP;
    }
    const waitMs = retryAfterMs ?? backoff;
    deps.note(`gh-safe: rate-limited; waiting ${Math.ceil(waitMs / 1000)} s before trying again.`);
    await deps.sleep(waitMs);
  }
}

// ── The real dependencies (not unit-tested: the shell test drives them with a fake gh) ──

const ACTIVE_RUN = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];

function cached(file, fetch, now) {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'));
    if (now - c.at < CACHE_MS) return c.value;
  } catch {
    /* no cache yet, or unreadable: fetch */
  }
  const value = fetch();
  writeFileSync(file, JSON.stringify({ at: now, value }));
  return value;
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

function realDeps(dir, repo) {
  const gh = (args) => spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const run = process.env.GH_SAFE_RUN ?? '';
  const bulkFile = join(dir, `gh-bulk-${run.replace(/[^\w.-]/g, '_')}.count`);
  const fetchBudget = () => {
    const r = gh(['api', 'rate_limit']);
    if (r.status !== 0) return null;
    const res = JSON.parse(r.stdout).resources;
    return { rest: res.core.remaining, graphql: res.graphql.remaining, resetMs: Math.max(res.core.reset, res.graphql.reset) * 1000 };
  };
  return {
    fetchBudget,
    exec(args) {
      const r = gh(args);
      return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    },
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    now: () => Date.now(),
    readLog: () => (existsSync(join(dir, 'gh-write.log')) ? readFileSync(join(dir, 'gh-write.log'), 'utf8') : ''),
    appendLog: (line) => appendFileSync(join(dir, 'gh-write.log'), `${line}\n`),
    releaseWaiting: () =>
      readdirSync(dir).some((f) => {
        const m = /^gh-release-waiting\.(\d+)$/.exec(f);
        return m && Number(m[1]) !== process.ppid && pidAlive(Number(m[1]));
      }),
    publishRunning: () =>
      cached(join(dir, 'gh-publish.json'), () => {
        const r = gh(['run', 'list', '--repo', repo, '--workflow', 'release-publish.yml', '--limit', '5', '--json', 'status']);
        // Unknown counts as running: bulk work can wait a minute, a release can't
        return r.status !== 0 || JSON.parse(r.stdout).some((x) => ACTIVE_RUN.includes(x.status));
      }, Date.now()),
    budget: () => cached(join(dir, 'gh-rate.json'), fetchBudget, Date.now()),
    bulkCount: () => (existsSync(bulkFile) ? Number(readFileSync(bulkFile, 'utf8')) || 0 : 0),
    bumpBulk: () => writeFileSync(bulkFile, String((existsSync(bulkFile) ? Number(readFileSync(bulkFile, 'utf8')) || 0 : 0) + 1)),
    setYield: (ms) => writeFileSync(process.env.GH_SAFE_YIELD_FILE ?? join(dir, `gh-yield.${process.ppid}`), String(Math.ceil(ms))),
    note: (text) => process.stderr.write(`${text}\n`),
  };
}

async function main(argv) {
  const dir = process.env.GH_SAFE_DIR;
  if (!dir) throw new Error('GH_SAFE_DIR is not set: run this through scripts/gh-safe.sh.');
  mkdirSync(dir, { recursive: true });
  const repo = process.env.NOKARU_REPO ?? 'derrickmehaffy/nokaru';
  const deps = realDeps(dir, repo);

  if (argv[0] === 'budget') {
    const b = deps.fetchBudget();
    if (!b) throw new Error('gh api rate_limit failed.');
    writeFileSync(join(dir, 'gh-rate.json'), JSON.stringify({ at: Date.now(), value: b }));
    console.log(`rest=${b.rest} graphql=${b.graphql}`);
    return 0;
  }
  if (argv[0] !== 'run') throw new Error('Usage: gh-safe.mjs run --lane <release|normal|bulk> -- <gh args…> | budget');
  const sep = argv.indexOf('--');
  const opts = argv.slice(1, sep < 0 ? argv.length : sep);
  const args = sep < 0 ? [] : argv.slice(sep + 1);
  const laneAt = opts.indexOf('--lane');
  const lane = laneAt < 0 ? 'normal' : opts[laneAt + 1];
  if (!LANES.includes(lane)) throw new Error(`--lane must be one of ${LANES.join(', ')}.`);
  if (!args.length) throw new Error('No gh arguments after --.');
  if (lane === 'bulk' && !process.env.GH_SAFE_RUN) throw new Error('The bulk lane needs GH_SAFE_RUN=<run name>, which counts its 100 writes.');

  const out = [];
  const code = await runSafe({
    lane,
    args,
    deps: {
      ...deps,
      exec(a) {
        const r = deps.exec(a);
        out.push(r);
        return r;
      },
    },
  });
  // Only the last attempt's output reaches the caller: earlier rate-limited ones were retried
  const last = out.at(-1);
  if (last) {
    process.stdout.write(last.stdout);
    process.stderr.write(last.stderr);
  }
  return code;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`gh-safe: ${e.message}`);
    process.exit(2);
  });
}
