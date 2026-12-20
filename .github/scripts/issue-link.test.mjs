// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkedIssues, needsLink } from './issue-link.mjs';

describe('linkedIssues', () => {
  for (const [body, want] of [
    ['Fixes #12', [12]],
    ['closes #12', [12]],
    ['Resolves owner/repo#12', [12]],
    ['Refs #12', [12]],
    ['ref #7', [7]],
    ['Closed #3 and fixed #4', [3, 4]],
    ['RESOLVED: #5', [5]],
    ['close #6', [6]],
    ['Closes https://github.com/derrickmehaffy/nokaru/issues/9', [9]],
    ['Closes #8, refs #8', [8]],
    ['## Linked issue\n\nCloses #21\n', [21]],
  ]) {
    it(`links: ${JSON.stringify(body)}`, () => assert.deepEqual(linkedIssues(body), want));
  }

  for (const body of [
    'See #12 for the background.',
    '#12',
    'prefixes #3 with a zero',
    'Closes #0',
    'Closes issue 12',
    '<!-- "Closes #123", or "None". -->\nNone',
    '<!-- unterminated Closes #4',
    null,
    '',
  ]) {
    it(`doesn't link: ${JSON.stringify(body)}`, () => assert.deepEqual(linkedIssues(body), []));
  }
});

describe('linkedIssues on long input', () => {
  it('a keyword followed by 100,000 spaces is read in linear time', () => {
    const body = `Closes${' '.repeat(100_000)}x\nFixes:${' '.repeat(100_000)}#7`;
    const t = process.hrtime.bigint();
    assert.deepEqual(linkedIssues(body), [7]);
    assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 500, 'took over 500 ms');
  });
});

describe('needsLink', () => {
  const base = { title: 'fix(app): keep the draft', body: 'Closes #12', createdAt: '2026-12-21T10:00:00Z', cutoff: '2026-12-20T00:00:00Z', author: 'someone' };
  it('ok: a fix PR that closes an issue', () => assert.equal(needsLink(base), 'ok'));
  it('ok: a feat PR with only Refs', () => assert.equal(needsLink({ ...base, title: 'feat(app): add a thing', body: 'Refs #3' }), 'ok'));
  it('warn: a fix PR that only mentions #12', () => assert.equal(needsLink({ ...base, body: 'Like #12' }), 'warn'));
  it('warn: a breaking feat with an empty body', () => assert.equal(needsLink({ ...base, title: 'feat(server)!: drop v1', body: null }), 'warn'));
  for (const title of ['docs: tidy the readme', 'ci: cache npm', 'chore(deps): bump x', 'test(app): more cases', 'release: v1.9.0', 'not a conventional title']) {
    it(`exempt: ${title}`, () => assert.equal(needsLink({ ...base, title, body: '' }), 'exempt'));
  }
  it('exempt: Dependabot', () => assert.equal(needsLink({ ...base, body: '', author: 'dependabot[bot]' }), 'exempt'));
  it('exempt: opened before the check started', () => assert.equal(needsLink({ ...base, body: '', createdAt: '2026-12-19T23:59:59Z' }), 'exempt'));
  it('not exempt: opened at the cutoff', () => assert.equal(needsLink({ ...base, body: '', createdAt: '2026-12-20T00:00:00Z' }), 'warn'));
  it('throws on a bad cutoff rather than exempting everything', () => assert.throws(() => needsLink({ ...base, cutoff: undefined }), /Bad cutoff/));
});
