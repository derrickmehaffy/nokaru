// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { problems, report } from './tracked-files.mjs';

const rec = (mode, path) => `${mode} 0123456789abcdef0123456789abcdef01234567 0\t${path}\0`;

describe('tracked-files problems', () => {
  it('passes ordinary files, executables and submodule-free trees', () => {
    assert.deepEqual(problems(rec('100644', 'app/src/a.ts') + rec('100755', 'scripts/run.sh')), []);
  });

  it('flags a symlink, wherever it points (the #240 case)', () => {
    assert.deepEqual(problems(rec('120000', 'app/node_modules')), [{ path: 'app/node_modules', reason: 'is a symlink' }]);
    assert.deepEqual(problems(rec('120000', 'server/link.ts')), [{ path: 'server/link.ts', reason: 'is a symlink' }]);
  });

  it('flags any path with a node_modules segment, at the root or nested', () => {
    assert.deepEqual(
      problems(rec('100644', 'node_modules/x/index.js') + rec('100644', 'app/node_modules/.bin/a') + rec('100644', 'server/src/plugins/p/node_modules')),
      [
        { path: 'node_modules/x/index.js', reason: 'is under node_modules' },
        { path: 'app/node_modules/.bin/a', reason: 'is under node_modules' },
        { path: 'server/src/plugins/p/node_modules', reason: 'is under node_modules' },
      ]
    );
  });

  it('does not flag names that merely contain the word', () => {
    assert.deepEqual(problems(rec('100644', 'docs/why-no-node_modules.md') + rec('100644', 'app/my_node_modules_list.txt')), []);
  });

  it('handles paths with spaces and tabs-free unicode', () => {
    assert.deepEqual(problems(rec('100644', 'docs/a b/ü.md')), []);
  });
});

describe('tracked-files report (QA 1 on #241)', () => {
  const evil = 'node_modules/a\n::warning title=x::injected\r::error::also';

  it('a path with a newline, a CR and :: never produces a line that starts a workflow command', () => {
    const lines = report(problems(rec('100644', evil)));
    for (const line of lines.flatMap((l) => l.split(/\r?\n|\r/))) assert.ok(!line.trimStart().startsWith('::'), line);
    assert.ok(lines[0].startsWith(JSON.stringify(evil)));
    assert.ok(lines[0].includes('\\n::warning'));
  });

  it('flags a control character in any path, even outside node_modules', () => {
    assert.deepEqual(problems(rec('100644', 'docs/a\nb.md') + rec('100644', 'x\u007fy') + rec('100644', 'ok.md')), [
      { path: 'docs/a\nb.md', reason: 'has a control character in its name' },
      { path: 'x\u007fy', reason: 'has a control character in its name' },
    ]);
  });

  it('nothing found: no report is printed (the script only reports on failure)', () => {
    assert.deepEqual(problems(rec('100644', 'a.md')), []);
  });
});
