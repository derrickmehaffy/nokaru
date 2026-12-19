// Run with: node --test .github/scripts/*.test.mjs
// The issue forms (.github/ISSUE_TEMPLATE) and the labels they set. Read as text, no YAML library,
// like labels-sync.mjs: each form keeps its keys on their own lines.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLabels } from './labels-sync.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

export const AREAS = ['Android app', 'Server', 'Website', 'Claude connector (MCP)', 'Shared code', 'CI and releases', 'Not sure'];
const FORMS = [
  { file: 'bug_report.yml', kind: 'bug', prefix: 'bug: ' },
  { file: 'feature_request.yml', kind: 'feature', prefix: 'feat: ' },
  { file: 'enhancement.yml', kind: 'enhancement', prefix: 'enhance: ' },
  { file: 'research.yml', kind: 'research', prefix: 'research: ' },
];
const NEW_LABELS = ['type:bug', 'type:feature', 'type:enhancement', 'type:research', 'type:chore', 'triage'];

/** The options of the dropdown with `id: <id>`: the `- ` lines under its `options:` key. */
export function dropdownOptions(text, id) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim() === `id: ${id}`);
  if (start < 0) return null;
  if (!/type: dropdown/.test(lines[start - 1] ?? '')) return null;
  const out = [];
  let i = lines.findIndex((l, n) => n > start && l.trim() === 'options:');
  if (i < 0) return null;
  const indent = lines[i].search(/\S/);
  for (i += 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.search(/\S/) <= indent) break;
    const m = /^\s*- (.*)$/.exec(l);
    if (m) out.push(m[1].trim());
  }
  return out;
}

describe('issue forms', () => {
  for (const { file, kind, prefix } of FORMS) {
    describe(file, () => {
      const text = read(`ISSUE_TEMPLATE/${file}`);
      it('has a name and a title prefix', () => {
        assert.match(text, /^name: \S/m);
        assert.match(text, new RegExp(`^title: "${prefix}"$`, 'm'));
      });
      it(`sets type:${kind} and triage`, () => {
        assert.match(text, new RegExp(`^labels: \\["type:${kind}", "triage"\\]$`, 'm'));
      });
      it('asks for the area, with the seven options in order', () => {
        assert.deepEqual(dropdownOptions(text, 'area'), AREAS);
      });
      it('reminds the reporter that issues are public', () => {
        assert.match(text, /no personal or health data/);
      });
    });
  }

  it('the bug form asks for the screen and the severity', () => {
    const text = read('ISSUE_TEMPLATE/bug_report.yml');
    assert.deepEqual(dropdownOptions(text, 'screen'), ['Cover screen', 'Inner screen', 'Both', "Not a foldable, or doesn't apply"]);
    assert.deepEqual(dropdownOptions(text, 'severity'), ["It stops me using the app", "It's annoying", "It's cosmetic"]);
  });

  it('config.yml keeps blank issues off and the private security link', () => {
    const text = read('ISSUE_TEMPLATE/config.yml');
    assert.match(text, /^blank_issues_enabled: false$/m);
    assert.match(text, /url: https:\/\/github\.com\/derrickmehaffy\/nokaru\/security\/advisories\/new/);
  });
});

describe('labels.yml', () => {
  const labels = parseLabels(read('labels.yml'));
  it('defines the type labels and triage', () => {
    for (const name of NEW_LABELS) assert.ok(labels.some((l) => l.name === name), name);
  });
});

describe('dropdownOptions', () => {
  const text = 'body:\n  - type: dropdown\n    id: area\n    attributes:\n      label: A\n      options:\n        - One\n        - Two (2)\n    validations:\n      required: true\n  - type: input\n    id: x\n';
  it('reads the options of a dropdown', () => assert.deepEqual(dropdownOptions(text, 'area'), ['One', 'Two (2)']));
  it('is null for a missing id or a field that is not a dropdown', () => {
    assert.equal(dropdownOptions(text, 'nope'), null);
    assert.equal(dropdownOptions(text, 'x'), null);
  });
});
