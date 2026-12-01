// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, namesSha, touchesGithub, TRUSTED_AUTHOR, TRUSTED_ID } from './qa-gate.mjs';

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
