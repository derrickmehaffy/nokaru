// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { problems } from './tracked-files.mjs';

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
