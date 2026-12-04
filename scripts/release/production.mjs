#!/usr/bin/env node
/**
 * Production checks (docs/ops/production-branch.md §1 "Release order", §3, §3a).
 *
 *   node scripts/release/production.mjs verify
 *     production-verify.yml, on a push to production (checked out at production's head):
 *       1. production's tree equals the tree of a recent main commit or of one of production's
 *          earlier first-parent commits (Security's condition (b) on #599: nothing else can be live);
 *       2. the expected fingerprint is `node server/scripts/source-fingerprint.mjs` from this checkout;
 *       3. GET /api/health is polled, at most every 30 s for up to 30 min, until its `source` equals
 *          that fingerprint and GET /api/app-config answers 200. A missing `source`, "unknown" or a
 *          different value keeps polling, and the run fails at the timeout.
 *
 *   node scripts/release/production.mjs gate --version X.Y.Z [--branch <ref>] [--repo owner/name]
 *     release-publish, before the build asks for the owner's approval and again before tagging.
 *     Inactive (exit 0, says so) while GitHub has no production branch, so releases work as before
 *     the switch. GitHub's answer decides, not this clone's refs: a fetch that missed production, a
 *     stale origin/production, or an API error never switches the gate off. Otherwise it refuses unless:
 *       1. the release's cut commit (merge-base of the release branch and main) is on production;
 *       2. there is a run of exactly .github/workflows/production-verify.yml, in this repository
 *          and not from a fork, on branch production, at production's current head, event push or
 *          workflow_dispatch, with conclusion success;
 *       3. right now, /api/health's `source` equals production head's fingerprint and
 *          /api/app-config answers 200 (nothing redeployed underneath).
 *     The fingerprint of production's head comes from `git archive` of origin/production, in the
 *     read-only check job only. It prints production_head= and production_source= lines for that job's
 *     outputs; the tag job (write token) passes them back with --checked-head/--checked-source, runs
 *     no production code, and refuses if production moved in between.
 *
 * Needs full history of main and production (actions/checkout fetch-depth: 0). Exit 0 pass, 1 fail.
 * NOKARU_API_URL overrides https://api.nokaru.app, and NOKARU_VERIFY_TIMEOUT_MS shortens verify's wait (both for tests). Tested by production.test.mjs.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const PRODUCTION = 'production';
export const VERIFY_WORKFLOW = '.github/workflows/production-verify.yml';
export const API_URL = 'https://api.nokaru.app';
export const FINGERPRINT = /^sha256:[0-9a-f]{64}$/;
const SHA = /^[0-9a-f]{40}$/;
/** Security: poll no more often than every 30 s. */
export const POLL_MS = 30_000;
export const TIMEOUT_MS = 30 * 60_000;
/** How far back production's tree may match: main's recent first-parent commits, production's own. */
export const MAIN_DEPTH = 500;
export const PROD_DEPTH = 50;
const VERIFY_EVENTS = new Set(['push', 'workflow_dispatch']);

/** Git helpers in `cwd`; every call is an argv array. */
export function gitTools(cwd) {
  const run = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  return {
    cwd,
    run,
    exists: (ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { cwd }).status === 0,
    rev: (ref) => run(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]),
    tree: (ref) => run(['rev-parse', '--verify', '--end-of-options', `${ref}^{tree}`]),
    isAncestor: (a, b) => spawnSync('git', ['merge-base', '--is-ancestor', '--end-of-options', a, b], { cwd }).status === 0,
    mergeBase: (a, b) => run(['merge-base', '--end-of-options', a, b]),
    /** Trees of `ref`'s first-parent commits, skipping the first `skip`. */
    trees: (ref, n, skip = 0) => run(['log', '--first-parent', `--skip=${skip}`, '-n', String(n), '--format=%T', '--end-of-options', ref]).split('\n').filter(Boolean),
  };
}

/** Condition (b): production's tree is a main commit's tree or one of production's earlier trees. */
export function knownTree(git, prodRef = `origin/${PRODUCTION}`) {
  const tree = git.tree(prodRef);
  if (git.trees('origin/main', MAIN_DEPTH).includes(tree)) return true;
  return git.trees(prodRef, PROD_DEPTH, 1).includes(tree);
}

/** One look at the live server: { source, appConfig } (source undefined when health has none). */
export async function look({ get, base }) {
  const health = await get(`${base}/api/health`);
  const appConfig = await get(`${base}/api/app-config`);
  const source = health.status === 200 ? health.json?.source : undefined;
  return { source: typeof source === 'string' ? source : undefined, appConfig: appConfig.status };
}

/**
 * Text from outside (the live server's `source`, fetch errors) made safe to print in a workflow log:
 * at most 100 characters, with %, CR and LF escaped so it can't start a workflow command.
 */
export const shown = (v) => String(v).slice(0, 100).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** True when the live server runs `expected` and answers app-config. */
export const isLive = (seen, expected) => FINGERPRINT.test(expected) && seen.source === expected && seen.appConfig === 200;

/**
 * Polls until isLive or the timeout. `sleep(ms)` and `now()` are injected for tests.
 * Returns { ok, seen, polls }.
 */
export async function waitLive({ get, base, expected, sleep, now, pollMs = POLL_MS, timeoutMs = TIMEOUT_MS, log = () => {} }) {
  if (!FINGERPRINT.test(expected)) throw new Error(`not a fingerprint: ${JSON.stringify(expected)}`);
  const interval = Math.max(pollMs, POLL_MS); // never faster than Security's 30 s
  const start = now();
  let seen;
  for (let polls = 1; ; polls++) {
    try {
      seen = await look({ get, base });
    } catch (e) {
      seen = { error: String(e?.message ?? e) };
    }
    log(`poll ${polls}: source ${shown(seen.source ?? seen.error ?? 'missing')}, app-config ${seen.appConfig ?? '-'}`);
    if (isLive(seen, expected)) return { ok: true, seen, polls };
    if (now() - start + interval > timeoutMs) return { ok: false, seen, polls };
    await sleep(interval);
  }
}

/** verify's wait: TIMEOUT_MS, or less when NOKARU_VERIFY_TIMEOUT_MS asks (tests); never more. */
export const verifyTimeout = (v) => Math.min(TIMEOUT_MS, Number(v) || TIMEOUT_MS);

/**
 * Why production-verify timed out, from what the live server last said. `previous` is the
 * fingerprint of production's previous first-parent commit (undefined if it can't be computed).
 */
export function diagnose({ seen, expected, previous, polls }) {
  const src = seen?.source;
  const head = `After ${polls} polls the live server still isn't production's head (source ${shown(src ?? seen?.error ?? 'missing')}, app-config ${seen?.appConfig ?? '-'}).`;
  if (src === expected) return `${head} The source matches, but /api/app-config doesn't answer 200: the server is up on this code but not serving. Check Cloud's runtime logs.`;
  if (src === undefined || src === 'unknown') {
    return `${head} The server reports no fingerprint: it runs code from before /api/health's source (#597), or it couldn't read its own files. Check that Cloud deployed production and finished.`;
  }
  if (previous && src === previous) {
    return `${head} That is production's previous head: Cloud hasn't deployed this push (or the build failed). Check Cloud's deployments for production.`;
  }
  return `${head} That fingerprint is neither this head nor the previous one. Most likely Cloud's build changed a fingerprinted file, for example npm install rewriting package-lock.json, or a step writing into src/ or config/. Compare Cloud's build log with production's committed server/, or ask Build: Server.`;
}

/** Security's conditions on the production-verify run release-publish accepts. */
export const acceptRun = (run, { repo, prodHead }) =>
  run?.path === VERIFY_WORKFLOW &&
  run?.repository?.full_name === repo &&
  run?.head_repository?.full_name === repo &&
  run?.head_branch === PRODUCTION &&
  run?.head_sha === prodHead &&
  VERIFY_EVENTS.has(run?.event) &&
  run?.conclusion === 'success';

/**
 * Production's head sha on GitHub, or undefined when the branch doesn't exist. matching-refs answers
 * a list (empty when there's none) rather than a 404, so any error here is a real one and throws.
 */
export function productionOnGitHub({ api, repo }) {
  const refs = api(`repos/${repo}/git/matching-refs/heads/${PRODUCTION}`);
  if (!Array.isArray(refs)) throw new Error('GitHub did not answer a list of refs for production');
  const sha = refs.find((r) => r?.ref === `refs/heads/${PRODUCTION}`)?.object?.sha;
  if (sha !== undefined && !SHA.test(sha)) throw new Error(`GitHub gave production an odd sha: ${shown(sha)}`);
  return sha;
}

/** A successful production-verify run at production's head, or undefined. `api(path)` is gh api. */
export function findVerifyRun({ api, repo, prodHead }) {
  const runs = api(`repos/${repo}/actions/workflows/production-verify.yml/runs?branch=${PRODUCTION}&head_sha=${prodHead}&per_page=100`)?.workflow_runs ?? [];
  return runs.find((r) => acceptRun(r, { repo, prodHead }));
}

/**
 * The fingerprint of a commit's server/ folder, by that commit's own script, from `git archive`
 * (exactly what is committed, which is what Cloud builds; nothing from the working tree).
 */
export function fingerprintAt(git, ref) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nokaru-prod-'));
  try {
    const tar = execFileSync('git', ['archive', '--format=tar', git.rev(ref), '--', 'server'], { cwd: git.cwd, maxBuffer: 512 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', dir], { input: tar });
    return fingerprintOf(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Runs server/scripts/source-fingerprint.mjs in a checkout `root`; returns its one line, checked. */
export function fingerprintOf(root) {
  // PATH only: no GH_TOKEN or other job secret reaches the script (release-publish's tag job can write)
  const out = execFileSync(process.execPath, [path.join(root, 'server/scripts/source-fingerprint.mjs'), path.join(root, 'server')], {
    encoding: 'utf8', env: { PATH: process.env.PATH ?? '' }, cwd: root,
  });
  const value = out.trim();
  if (!FINGERPRINT.test(value) || out !== `${value}\n`) throw new Error(`source-fingerprint printed ${JSON.stringify(out)}, not one sha256:<64 hex> line`);
  return value;
}

/**
 * The release gate. Returns { ok, active, message, prodHead, source }.
 *
 * `checked` is the recheck in release-publish's tag job, which holds a write token: there no code
 * from production runs at all. It takes the read-only check job's { head, source } (both empty when
 * the gate was inactive then), refuses if production has moved since, and compares the live
 * server with that source.
 */
export async function gate({ git, api, get, repo, version, branch, base, checked }) {
  if (checked && !(checked.head === '' && checked.source === '') && !(SHA.test(checked.head) && FINGERPRINT.test(checked.source))) {
    throw new Error('the checked head and source must both be empty or a sha and a fingerprint');
  }
  // GitHub decides whether production exists, not this clone: a fetch that missed it must not
  // switch the gate off. An API error throws, and the gate fails.
  const remote = productionOnGitHub({ api, repo });
  const local = git.exists(`origin/${PRODUCTION}`) ? git.rev(`origin/${PRODUCTION}`) : undefined;
  if (!remote) {
    if (checked?.head) return { ok: false, active: true, message: 'Production is gone since the check: ask CI.' };
    if (local) return { ok: false, active: true, message: "This clone has origin/production but GitHub has no production branch: ask CI." };
    return { ok: true, active: false, message: 'There is no production branch yet: the production gate is not active (deploys still follow main).' };
  }
  if (local !== remote) {
    return { ok: false, active: true, message: `This clone's origin/production (${local?.slice(0, 7) ?? 'missing'}) isn't GitHub's production (${remote.slice(0, 7)}): fetch it (actions/checkout fetch-depth: 0), then publish again.` };
  }
  const prodHead = local;
  if (checked && checked.head !== prodHead) {
    return { ok: false, active: true, message: `Production is at ${prodHead.slice(0, 7)}, not ${checked.head.slice(0, 7) || 'absent'} as when this run checked it. Publish again.` };
  }
  const release = branch ?? `origin/release/v${version}`;
  const cut = git.mergeBase(release, 'origin/main');
  if (!git.isAncestor(cut, prodHead)) {
    return { ok: false, active: true, message: `The server for v${version} isn't promoted: its cut commit ${cut.slice(0, 7)} is not on production. Promote it (scripts/promote.sh ${cut.slice(0, 7)}), wait for production-verify, then publish again.` };
  }
  if (!findVerifyRun({ api, repo, prodHead })) {
    return { ok: false, active: true, message: `production-verify hasn't passed for production's head ${prodHead.slice(0, 7)}. Watch it (or run it), then publish again.` };
  }
  const expected = checked ? checked.source : fingerprintAt(git, prodHead);
  const seen = await look({ get, base });
  if (!isLive(seen, expected)) {
    return { ok: false, active: true, message: `The live server doesn't match production's head right now (source ${shown(seen.source ?? 'missing')}, app-config ${seen.appConfig}). Run production-verify, then publish again.` };
  }
  return { ok: true, active: true, prodHead, source: expected, message: `Production ${prodHead.slice(0, 7)} has v${version}'s cut commit, passed production-verify, and is live.` };
}

/** fetch → { status, json } with a timeout, never throwing on a non-JSON body. */
export const httpGet = async (url) => {
  const res = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  let json;
  try { json = await res.json(); } catch { json = undefined; }
  return { status: res.status, json };
};

const args = (argv) => {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
};

async function main(argv) {
  const opts = args(argv);
  const base = process.env.NOKARU_API_URL || API_URL;
  const git = gitTools(process.cwd());
  if (opts._[0] === 'verify') {
    if (!knownTree(git, 'HEAD')) {
      console.error("::error::Production's tree is neither a recent main commit's tree nor one of production's earlier trees. Something reached production outside a promotion: ask CI.");
      return 1;
    }
    const expected = fingerprintAt(git, 'HEAD');
    console.log(`Expecting source ${expected} at ${base}`);
    // NOKARU_VERIFY_TIMEOUT_MS (tests) can only shorten the wait, never lengthen it
    const timeoutMs = verifyTimeout(process.env.NOKARU_VERIFY_TIMEOUT_MS);
    const r = await waitLive({
      get: httpGet, base, expected, now: Date.now, log: console.log, timeoutMs,
      sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    });
    if (!r.ok) {
      let previous;
      try {
        previous = git.exists('HEAD^1') ? fingerprintAt(git, 'HEAD^1') : undefined;
      } catch {
        previous = undefined; // the previous head predates the fingerprint script
      }
      console.error(`::error::${diagnose({ seen: r.seen, expected, previous, polls: r.polls })}`);
      return 1;
    }
    console.log(`Production is live: source ${expected}, app-config 200 (poll ${r.polls}).`);
    return 0;
  }
  if (opts._[0] === 'gate') {
    const repo = opts.repo ?? process.env.GITHUB_REPOSITORY ?? 'derrickmehaffy/nokaru';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('--repo owner/name');
    if (!/^\d+\.\d+\.\d+$/.test(String(opts.version ?? ''))) throw new Error('--version X.Y.Z is required');
    const api = (p) => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
    const checked = 'checked-head' in opts ? { head: String(opts['checked-head'] ?? ''), source: String(opts['checked-source'] ?? '') } : undefined;
    const r = await gate({ git, api, get: httpGet, repo, version: opts.version, branch: opts.branch, base, checked });
    (r.ok ? console.log : (m) => console.error(`::error::${m}`))(r.message);
    // For the tag job's recheck: what was checked here (empty while the gate is inactive)
    if (r.ok && !checked) {
      console.log(`production_head=${r.prodHead ?? ''}`);
      console.log(`production_source=${r.source ?? ''}`);
    }
    return r.ok ? 0 : 1;
  }
  throw new Error('usage: production.mjs verify | gate --version X.Y.Z [--branch <ref>] [--repo owner/name] [--checked-head <sha> --checked-source <fp>]');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e.message);
    process.exit(1);
  });
}
