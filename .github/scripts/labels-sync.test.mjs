// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLabels, ghArgs } from './labels-sync.mjs';
import { SCOPES, SEMVER_LABELS } from './pr-title.mjs';

const file = readFileSync(new URL('../labels.yml', import.meta.url), 'utf8');

describe('labels.yml', () => {
  const labels = parseLabels(file);
  const names = labels.map((l) => l.name);

  it('defines every label the workflows and the release pipeline use', () => {
    for (const n of [...SEMVER_LABELS, 'changelog:skip', 'security', 'release', 'blocked', 'accessibility', 'needs-owner']) {
      assert.ok(names.includes(n), n);
    }
  });

  it('has an area label for every title scope, and no others', () => {
    assert.deepEqual(names.filter((n) => n.startsWith('area:')).sort(), SCOPES.map((s) => `area:${s}`).sort());
  });
});

describe('parseLabels', () => {
  it('reads entries, comments and quoted values', () => {
    const text = '# c\n- name: a\n  color: "ABCDEF"\n  description: \'One: two\'\n\n- name: b\n  color: 000000\n  description: x\n';
    assert.deepEqual(parseLabels(text), [
      { name: 'a', color: 'ABCDEF', description: 'One: two' },
      { name: 'b', color: '000000', description: 'x' },
    ]);
  });

  for (const [text, why] of [
    ['- name: a\n  color: 12345\n  description: x', /6 hex digits/],
    ['- name: a\n  color: 123456', /missing description/],
    ['- name: a\n  colour: 123456\n  description: x', /unknown key/],
    ['- color: 123456', /starts with "- name:"/],
    ['  name: a', /outside an entry/],
    ['- name: a\n  color: 123456\n  description: x\n- name: A\n  color: 123456\n  description: y', /listed twice/],
    ['- name: a\n  color: 123456\n  description: ' + 'x'.repeat(101), /over 100/],
    ['- name: a\n\tcolor: 123456', /can't read/],
  ]) {
    it(`rejects: ${why}`, () => assert.throws(() => parseLabels(text), why));
  }
});

describe('ghArgs', () => {
  it('builds one gh label create --force call', () => {
    assert.deepEqual(ghArgs({ name: 'semver:major', color: 'B60205', description: 'Breaking.' }, 'o/r'), [
      'label', 'create', 'semver:major', '--color', 'b60205', '--description', 'Breaking.', '--force', '--repo', 'o/r',
    ]);
    assert.equal(ghArgs({ name: 'a', color: '000000', description: 'x' }).includes('--repo'), false);
  });
});
