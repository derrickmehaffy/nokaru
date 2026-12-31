// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { evaluate, namesSha, parseQueueRef, touchesGithub, TRUSTED_AUTHOR, TRUSTED_ID } from './qa-gate.mjs';

const HEAD = 'a439c0ca6bf16ea589e34f986a3de3b0e7b4fdc1';
const OLD = '576a4b3d60ce0fd2d5f78029ef4465449460e679';

let n = 0;
/** A REST-shaped issue comment; `at` orders them. */
const c = (body, { login = TRUSTED_AUTHOR, id = TRUSTED_ID, type = 'User', at, edited = false } = {}) => {
  n += 1;
  const created = at ?? `2026-12-01T00:${String(n).padStart(2, '0')}:00Z`;
  return { id: n, body, created_at: created, updated_at: edited ? '2026-12-02T00:00:00Z' : created, user: { id, login, type } };
};
const gate = (...comments) => evaluate({ comments, headSha: HEAD, files: [{ filename: 'docs/x.md' }] });

describe('namesSha', () => {
  const A = 'QA: APPROVED';
  it('needs the full 40-character head, right after the verdict words', () => {
    assert.ok(namesSha(`QA: APPROVED ${HEAD}`, HEAD, A));
    assert.ok(namesSha(`QA: APPROVED ${HEAD.toUpperCase()} looks good`, HEAD, A), 'case-insensitive, text may follow');
  });
  it('refuses short shas, even a correct prefix (a crafted commit could share it)', () => {
    assert.ok(!namesSha(`QA: APPROVED ${HEAD.slice(0, 7)}`, HEAD, A));
    assert.ok(!namesSha(`QA: APPROVED ${HEAD.slice(0, 39)}`, HEAD, A));
  });
  it('refuses a sha that is not the first token, a longer token, or another head', () => {
    assert.ok(!namesSha(`QA: APPROVED see ${HEAD}`, HEAD, A));
    assert.ok(!namesSha(`QA: APPROVED ${HEAD}0`, HEAD, A));
    assert.ok(!namesSha(`QA: APPROVED ${OLD}`, HEAD, A));
    assert.ok(!namesSha('QA: APPROVED', HEAD, A));
    assert.ok(!namesSha(`QA: APPROVED ${HEAD}`, 'not-a-sha', A));
  });
});

describe('qa-gate', () => {
  it('is success with QA: APPROVED and SECURITY: GO for the head, from the owner', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}\n\nNotes…`), c(`SECURITY: GO ${HEAD}`));
    assert.equal(r.state, 'success');
  });

  it('is pending with no comments at all', () => {
    assert.equal(gate().state, 'pending');
  });

  it('trusts the owner by numeric id, not by login: spoofed authors never count', () => {
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { id: 1, login: 'someone-else' }), c(`SECURITY: GO ${HEAD}`, { id: 1, login: 'someone-else' })).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { id: 2 }), c(`SECURITY: GO ${HEAD}`)).state, 'pending', 'the owner login on another id');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { type: 'Bot' }), c(`SECURITY: GO ${HEAD}`)).state, 'pending', 'a bot');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`, { id: String(TRUSTED_ID) })).state, 'pending', 'an id as a string');
  });

  it('a spoofed CHANGES REQUESTED after the owner approval changes nothing', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`), c(`QA: CHANGES REQUESTED ${HEAD}`, { id: 3, login: 'troll' }));
    assert.equal(r.state, 'success');
  });

  it('is pending when a verdict names only a short sha', () => {
    assert.equal(gate(c(`QA: APPROVED ${HEAD.slice(0, 7)}`), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD.slice(0, 12)}`)).state, 'pending');
  });

  it('is pending when the approval names a stale sha (a push after QA)', () => {
    assert.equal(gate(c(`QA: APPROVED ${OLD}`), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${OLD}`)).state, 'pending');
  });

  it('only the first line counts: a sha in the body does not name the head', () => {
    assert.equal(gate(c(`QA: APPROVED\n${HEAD}`), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
  });

  it('CHANGES REQUESTED after APPROVED for the same head is failure', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`), c(`QA: CHANGES REQUESTED ${HEAD}`));
    assert.equal(r.state, 'failure');
  });

  it('APPROVED after an earlier CHANGES REQUESTED is success', () => {
    const r = gate(c(`QA: CHANGES REQUESTED ${OLD}`), c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`));
    assert.equal(r.state, 'success');
  });

  it('BLOCKED on the head is failure; on an older head it is just pending', () => {
    assert.equal(gate(c(`QA: BLOCKED ${HEAD}`)).state, 'failure');
    assert.equal(gate(c(`QA: BLOCKED ${OLD}`)).state, 'pending');
  });

  it('is pending when the security comment is missing', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}`));
    assert.equal(r.state, 'pending');
    assert.match(r.description, /SECURITY: GO/);
  });

  it('SECURITY: NO-GO on the head is failure, even after an earlier GO', () => {
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`), c(`SECURITY: NO-GO ${HEAD}`)).state, 'failure');
  });

  it('an edited latest verdict fails closed (verdicts are never edited, SEC-047)', () => {
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { edited: true }), c(`SECURITY: GO ${HEAD}`)).state, 'failure');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`, { edited: true })).state, 'failure');
  });

  it('the latest verdict wins, by time', () => {
    const r = gate(
      c(`QA: APPROVED ${HEAD}`, { at: '2026-12-01T10:00:00Z' }),
      c(`QA: CHANGES REQUESTED ${HEAD}`, { at: '2026-12-01T09:00:00Z' }),
      c(`SECURITY: GO ${HEAD}`),
    );
    assert.equal(r.state, 'success');
  });

  it('needs the verdict at the start of the first line, not a quote of it', () => {
    assert.equal(gate(c(`> QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
    assert.equal(gate(c(`Re: QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
  });

  it('never puts comment text in the description', () => {
    const evil = 'QA: APPROVED $(rm -rf /) `x` <script>';
    for (const r of [gate(c(evil)), gate(c(`QA: APPROVED ${HEAD}`), c(evil))]) {
      assert.ok(!r.description.includes('rm -rf'));
      assert.ok(!r.description.includes('<script>'));
    }
  });

  const GITHUB_CHANGES = [
    [{ filename: '.github/workflows/qa-gate.yml' }],
    [{ filename: 'docs/a.md' }, { filename: '.github/scripts/qa-gate.mjs' }],
    [{ filename: 'docs/moved.yml', previous_filename: '.github/workflows/x.yml' }],
  ];

  it('a .github/ PR is judged normally while auto-merge is off', () => {
    const approved = [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    for (const files of GITHUB_CHANGES) {
      assert.equal(evaluate({ comments: approved, headSha: HEAD, files }).state, 'success');
      assert.equal(evaluate({ comments: approved, headSha: HEAD, files, autoMerge: false }).state, 'success');
      assert.equal(evaluate({ comments: [c(`QA: APPROVED ${HEAD}`)], headSha: HEAD, files }).state, 'pending', 'still needs security');
      assert.equal(evaluate({ comments: [], headSha: HEAD, files }).state, 'pending');
      assert.equal(evaluate({ comments: [c(`QA: CHANGES REQUESTED ${HEAD}`)], headSha: HEAD, files }).state, 'failure');
    }
  });

  it('tripwire: a .github/ PR with auto-merge on is failure, even fully approved', () => {
    const approved = [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    for (const files of GITHUB_CHANGES) {
      const r = evaluate({ comments: approved, headSha: HEAD, files, autoMerge: true });
      assert.equal(r.state, 'failure');
      assert.match(r.description, /merged by hand/);
    }
  });

  it('auto-merge on a PR that does not touch .github/ is fine', () => {
    const approved = [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    assert.equal(evaluate({ comments: approved, headSha: HEAD, files: [{ filename: 'app/.github-notes.md' }], autoMerge: true }).state, 'success');
    assert.equal(evaluate({ comments: approved, headSha: HEAD, files: [{ filename: 'x/.github/y' }], autoMerge: true }).state, 'success');
  });

  it('the file-count cap still fails closed, with or without auto-merge', () => {
    const approved = [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    for (const autoMerge of [false, true]) {
      assert.equal(evaluate({ comments: approved, headSha: HEAD, files: [{ filename: 'docs/a.md' }], changedFiles: 3001, autoMerge }).state, 'failure');
    }
  });

  it('touchesGithub reads filename and previous_filename only', () => {
    assert.ok(touchesGithub([{ filename: '.github/x' }]));
    assert.ok(!touchesGithub([{ filename: 'x/.github/y' }]));
    assert.ok(!touchesGithub([]));
  });

  it('fails closed when the file list is shorter than changed_files (the API caps it at 3,000)', () => {
    const comments = [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    const files = [{ filename: 'docs/a.md' }];
    assert.equal(evaluate({ comments, headSha: HEAD, files, changedFiles: 3001 }).state, 'failure');
    assert.equal(evaluate({ comments, headSha: HEAD, files, changedFiles: 1 }).state, 'success');
  });
});

describe('parseQueueRef', () => {
  const Q = 'f'.repeat(40);
  it('reads the base and PR number from a merge queue branch', () => {
    assert.deepEqual(parseQueueRef(`refs/heads/gh-readonly-queue/main/pr-370-${Q}`), { base: 'main', pr: '370' });
    assert.deepEqual(parseQueueRef(`refs/heads/gh-readonly-queue/release/v1.5/pr-7-${Q}`), { base: 'release/v1.5', pr: '7' });
  });
  it('refuses anything else', () => {
    for (const ref of [
      undefined, '', 'refs/heads/main', `gh-readonly-queue/main/pr-1-${Q}`,
      `refs/heads/gh-readonly-queue/main/pr-1-${Q.slice(0, 39)}`, `refs/heads/gh-readonly-queue/main/pr-0-${Q}`,
      `refs/heads/gh-readonly-queue/main/pr-1a-${Q}`, `refs/heads/gh-readonly-queue//pr-1-${Q}`,
      `refs/heads/gh-readonly-queue/../main/pr-1-${Q}`, `refs/heads/gh-readonly-queue/main/pr-1-${Q}\nx`,
      `refs/heads/gh-readonly-queue/main/pr-1-${Q.toUpperCase()}`, `refs/heads/gh-readonly-queue/ma in/pr-1-${Q}`,
    ]) assert.equal(parseQueueRef(ref), null, String(ref));
  });
});

// The CLI against a fake `gh` on PATH: nothing touches GitHub.
describe('qa-gate.mjs in the merge queue', () => {
  const SCRIPT = fileURLToPath(new URL('./qa-gate.mjs', import.meta.url));
  const REPO = 'derrickmehaffy/nokaru';
  const QSHA = 'c'.repeat(40);
  const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(a) + '\\n');
const j = a.join(' ');
if (a[1] === '-X') { process.exit(0); }
if (/\\/comments\\?/.test(j)) { process.stdout.write(process.env.FAKE_COMMENTS); process.exit(0); }
if (/\\/files\\?/.test(j)) { process.stdout.write(process.env.FAKE_FILES); process.exit(0); }
if (/\\/compare\\//.test(j)) { process.stdout.write(process.env.FAKE_COMPARE); process.exit(0); }
if (/\\/pulls\\/\\d+$/.test(a[1])) { process.stdout.write(process.env.FAKE_PULL); process.exit(0); }
process.stderr.write('fake gh: unexpected ' + j); process.exit(99);
`;
  let dir;
  const setup = () => {
    dir = mkdtempSync(join(tmpdir(), 'qa-gate-test-'));
    writeFileSync(join(dir, 'gh'), FAKE_GH);
    chmodSync(join(dir, 'gh'), 0o755);
  };
  const run = ({ ref = `refs/heads/gh-readonly-queue/main/pr-42-${'e'.repeat(40)}`, sha = QSHA, pull = {}, comments, files = [{ filename: 'docs/a.md' }], extra = [], compare = { status: 'ahead', behind_by: 0 }, env = {} } = {}) => {
    if (!dir) setup();
    const log = join(dir, `log-${Math.random().toString(36).slice(2)}`);
    const p = { state: 'open', base: { ref: 'main' }, head: { sha: HEAD, repo: { full_name: REPO } }, changed_files: files.length, auto_merge: null, ...pull };
    const cs = comments ?? [c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`)];
    const r = spawnSync(process.execPath, [SCRIPT, '--repo', REPO, ...extra, '--queue-ref', ref, '--queue-sha', sha], {
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, FAKE_LOG: log, FAKE_PULL: JSON.stringify(p), FAKE_COMMENTS: JSON.stringify([cs]), FAKE_FILES: JSON.stringify([files]), FAKE_COMPARE: JSON.stringify(compare), ...env },
    });
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    const posts = calls.filter((x) => x[1] === '-X');
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, posts };
  };
  const posted = (r) => {
    assert.equal(r.posts.length, 1, r.stderr + r.stdout);
    const [, , , url, ...rest] = r.posts[0];
    return { url, state: rest.find((x) => x.startsWith('state='))?.slice(6), context: rest.find((x) => x.startsWith('context='))?.slice(8), description: rest.find((x) => x.startsWith('description='))?.slice(12) };
  };

  it('posts success on the queue commit (not the PR head) when the PR is approved at its head', () => {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const p = posted(r);
    assert.equal(p.url, `repos/${REPO}/statuses/${QSHA}`);
    assert.equal(p.state, 'success');
    assert.equal(p.context, 'qa-gate');
    assert.ok(r.calls.some((x) => x[1] === `repos/${REPO}/pulls/42`), 'reads the PR named in the ref');
  });

  it('a verdict on an older head is failure in the queue, not pending', () => {
    assert.equal(posted(run({ comments: [c(`QA: APPROVED ${OLD}`), c(`SECURITY: GO ${OLD}`)] })).state, 'failure');
    assert.equal(posted(run({ comments: [] })).state, 'failure');
  });

  it('keeps every PR rule: CHANGES REQUESTED, the .github tripwire, the file cap', () => {
    assert.equal(posted(run({ comments: [c(`QA: CHANGES REQUESTED ${HEAD}`)] })).state, 'failure');
    assert.equal(posted(run({ files: [{ filename: '.github/x.yml' }], pull: { auto_merge: { merge_method: 'squash' } } })).state, 'failure');
  });

  it('a .github/ PR is failure in the queue even when approved with auto-merge off (it lands by hand)', () => {
    for (const files of [[{ filename: '.github/workflows/qa-gate.yml' }], [{ filename: 'docs/a.md', previous_filename: '.github/x' }]]) {
      const r = run({ files });
      assert.equal(posted(r).state, 'failure');
      assert.match(r.stdout, /touches \.github/);
    }
    assert.equal(posted(run({ pull: { changed_files: 3001 } })).state, 'failure');
  });

  it('an unparseable queue ref is failure on the queue commit, and reads no PR', () => {
    const r = run({ ref: 'refs/heads/main' });
    assert.equal(posted(r).state, 'failure');
    assert.equal(posted(r).url, `repos/${REPO}/statuses/${QSHA}`);
    assert.ok(!r.calls.some((x) => /\/pulls\//.test(x[1] ?? '')));
  });

  it('a PR whose base is not the queue base, a closed PR, or a fork is failure', () => {
    assert.equal(posted(run({ pull: { base: { ref: 'release/v1.5' } } })).state, 'failure');
    assert.equal(posted(run({ pull: { state: 'closed' } })).state, 'failure');
    assert.equal(posted(run({ pull: { head: { sha: HEAD, repo: { full_name: 'someone/fork' } } } })).state, 'failure');
  });

  it('the queue commit must contain the judged PR head (compare: not behind it)', () => {
    const ok = run();
    assert.ok(ok.calls.some((x) => x[1] === `repos/${REPO}/compare/${HEAD}...${QSHA}`), 'compares head...queue commit');
    assert.equal(posted(run({ compare: { status: 'identical', behind_by: 0 } })).state, 'success');
    for (const compare of [{ status: 'diverged', behind_by: 1 }, { status: 'behind', behind_by: 2 }, { status: 'ahead', behind_by: 1 }, {}]) {
      assert.equal(posted(run({ compare })).state, 'failure', JSON.stringify(compare));
    }
  });

  it('a PR head that is missing or not 40 hex fails the containment check, with no compare call', () => {
    for (const sha of [undefined, 'abc', HEAD.slice(0, 39), HEAD.toUpperCase()]) {
      const r = run({ pull: { head: { sha, repo: { full_name: REPO } } } });
      const p = posted(r);
      assert.equal(p.state, 'failure', String(sha));
      assert.match(p.description, /does not contain the approved PR head/, String(sha));
      assert.ok(!r.calls.some((x) => /\/compare\//.test(x[1] ?? '')), String(sha));
    }
  });

  it('an error while judging posts failure on the queue commit, then exits non-zero', () => {
    for (const bad of [{ FAKE_PULL: 'not json' }, { FAKE_COMMENTS: '' }, { FAKE_COMPARE: '{' }]) {
      const r = run({ env: bad });
      assert.notEqual(r.status, 0, JSON.stringify(bad));
      const p = posted(r);
      assert.equal(p.url, `repos/${REPO}/statuses/${QSHA}`);
      assert.equal(p.state, 'failure');
      assert.match(p.description, /could not judge/);
    }
  });

  it('in the queue, the PR comes from the queue ref only: a stray --pr is ignored', () => {
    const r = run({ extra: ['--pr', '99'] });
    assert.ok(r.calls.some((x) => x[1] === `repos/${REPO}/pulls/42`));
    assert.ok(!r.calls.some((x) => /pulls\/99/.test(x[1] ?? '')));
  });

  it('refuses a queue sha that is not 40 hex, before calling gh', () => {
    const r = run({ sha: 'abc' });
    assert.notEqual(r.status, 0);
    assert.equal(r.calls.length, 0);
  });

  it('cleans up', () => { if (dir) rmSync(dir, { recursive: true, force: true }); });
});
