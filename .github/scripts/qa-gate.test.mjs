// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, namesSha, TRUSTED_AUTHOR } from './qa-gate.mjs';

const HEAD = 'a439c0ca6bf16ea589e34f986a3de3b0e7b4fdc1';
const OLD = '576a4b3d60ce0fd2d5f78029ef4465449460e679';

let n = 0;
/** A REST-shaped issue comment; `at` orders them. */
const c = (body, { login = TRUSTED_AUTHOR, type = 'User', at, edited = false } = {}) => {
  n += 1;
  const created = at ?? `2026-12-01T00:${String(n).padStart(2, '0')}:00Z`;
  return { id: n, body, created_at: created, updated_at: edited ? '2026-12-02T00:00:00Z' : created, user: { login, type } };
};
const gate = (...comments) => evaluate({ comments, headSha: HEAD });

describe('namesSha', () => {
  it('accepts 7 to 40 hex characters of the head, and nothing else', () => {
    assert.ok(namesSha(`QA: APPROVED ${HEAD.slice(0, 7)}`, HEAD));
    assert.ok(namesSha(`QA: APPROVED ${HEAD}`, HEAD));
    assert.ok(!namesSha(`QA: APPROVED ${HEAD.slice(0, 6)}`, HEAD), 'six is too short');
    assert.ok(!namesSha(`QA: APPROVED ${HEAD.slice(0, 7)}0000`, HEAD), 'a right prefix with a wrong tail');
    assert.ok(!namesSha(`QA: APPROVED ${OLD}`, HEAD));
    assert.ok(!namesSha('QA: APPROVED', HEAD));
    assert.ok(!namesSha(`QA: APPROVED ${HEAD}`, 'not-a-sha'));
  });
});

describe('qa-gate', () => {
  it('is success with QA: APPROVED and SECURITY: GO for the head, from the owner', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}\n\nNotes…`), c(`SECURITY: GO ${HEAD.slice(0, 7)}`));
    assert.equal(r.state, 'success');
  });

  it('is pending with no comments at all', () => {
    assert.equal(gate().state, 'pending');
  });

  it('ignores spoofed authors: another login, or a bot with the owner-like name', () => {
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { login: 'someone-else' }), c(`SECURITY: GO ${HEAD}`, { login: 'someone-else' })).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { login: 'derrickmehaffy-bot' }), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`, { type: 'Bot' }), c(`SECURITY: GO ${HEAD}`)).state, 'pending');
    assert.equal(gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`, { login: 'DerrickMehaffy ' })).state, 'pending');
  });

  it('a spoofed CHANGES REQUESTED after the owner approval changes nothing', () => {
    const r = gate(c(`QA: APPROVED ${HEAD}`), c(`SECURITY: GO ${HEAD}`), c(`QA: CHANGES REQUESTED ${HEAD}`, { login: 'troll' }));
    assert.equal(r.state, 'success');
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
});
