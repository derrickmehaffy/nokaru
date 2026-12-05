// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isPinned, unpinned, scan, checkoutProblems, scanCheckouts, prTargetLines, scanPrTarget, PR_TARGET_ALLOWED } from './action-pins.mjs';

const SHA = '11d5960a326750d5838078e36cf38b85af677262';
const script = fileURLToPath(new URL('./action-pins.mjs', import.meta.url));

describe('isPinned', () => {
  it('accepts a full commit sha, with or without a path inside the repo', () => {
    assert.ok(isPinned(`actions/checkout@${SHA}`));
    assert.ok(isPinned(`gradle/actions/wrapper-validation@${SHA}`));
    assert.ok(isPinned(`owner/repo/.github/workflows/x.yml@${SHA}`));
  });

  it('accepts local actions and reusable workflows', () => {
    assert.ok(isPinned('./.github/workflows/release-apk.yml'));
    assert.ok(isPinned('./.github/actions/setup'));
  });

  it('accepts a docker image only by digest', () => {
    assert.ok(isPinned(`docker://alpine@sha256:${'a'.repeat(64)}`));
    assert.ok(!isPinned('docker://alpine:3.20'));
    assert.ok(!isPinned('docker://alpine'));
    assert.ok(!isPinned('docker://alpine@sha256:'));
    assert.ok(!isPinned(`docker://alpine@sha256:${'a'.repeat(63)}`));
    assert.ok(!isPinned(`docker://alpine@sha256:${'A'.repeat(64)}`));
  });

  it('refuses tags, branches, short and uppercase shas', () => {
    for (const ref of [
      'actions/checkout@v4',
      'actions/checkout@v4.4.0',
      'actions/checkout@main',
      'actions/checkout',
      `actions/checkout@${SHA.slice(0, 39)}`,
      `actions/checkout@${SHA.slice(0, 7)}`,
      `actions/checkout@${SHA.toUpperCase()}`,
      `actions/checkout@${SHA}0`,
      `@${SHA}`,
      './local@v1',
      '',
    ]) assert.ok(!isPinned(ref), ref);
  });
});

describe('unpinned', () => {
  it('passes pinned steps with version comments, quoted or not', () => {
    const yml = [
      'steps:',
      `  - uses: actions/checkout@${SHA} # v4.4.0`,
      `  - uses: 'actions/setup-node@${SHA}'`,
      `  - uses: "actions/cache@${SHA}"   # v6`,
      'jobs:',
      '  build:',
      '    uses: ./.github/workflows/release-apk.yml',
      `      uses: actions/checkout@${SHA}`,
    ].join('\n');
    assert.deepEqual(unpinned(yml), []);
  });

  it('reports each tag-pinned line with its line number', () => {
    const yml = ['steps:', '  - uses: actions/checkout@v4', `  - uses: actions/setup-node@${SHA}`, '  - uses: actions/setup-node@v5 # v5.0.0'].join('\n');
    assert.deepEqual(unpinned(yml), [
      { line: 2, ref: 'actions/checkout@v4' },
      { line: 4, ref: 'actions/setup-node@v5' },
    ]);
  });

  it('ignores comment lines and keys that only contain the word', () => {
    const yml = ['# - uses: actions/checkout@v4', '    # uses: x@main', '  reuses: something', `  - uses: actions/checkout@${SHA}`].join('\n');
    assert.deepEqual(unpinned(yml), []);
  });

  it('fails closed on a uses it cannot read (flow style, expressions, empty)', () => {
    assert.equal(unpinned('  - { uses: actions/checkout@v4 }').length, 1);
    assert.equal(unpinned('  - uses: ${{ matrix.action }}').length, 1);
    assert.equal(unpinned('  - uses:').length, 1);
    assert.equal(unpinned(`  - uses: actions/checkout@${SHA} trailing`).length, 1);
  });

  it('SEC-075: reads a quoted key (double or single), and still refuses a tag there', () => {
    for (const key of ['"uses"', "'uses'"]) {
      assert.deepEqual(unpinned(`  - ${key}: actions/foo@v1`), [{ line: 1, ref: 'actions/foo@v1' }], key);
      assert.deepEqual(unpinned(`  ${key}: "actions/foo@v1"`), [{ line: 1, ref: 'actions/foo@v1' }], `${key}, value quoted`);
      assert.deepEqual(unpinned(`  - ${key}: actions/checkout@${SHA} # v5`), [], `${key} pinned`);
    }
    assert.equal(unpinned(`  - "uses': actions/checkout@${SHA}`).length, 1, 'mismatched quotes: unreadable, so reported even when pinned');
  });

  it('SEC-075: fails closed on flow mappings with a quoted key, and on any line mentioning uses it cannot read', () => {
    for (const line of ['  - {"uses": actions/foo@v1}', "  - {'uses': actions/foo@v1}", '  - {uses: actions/foo@v1}', '  - name: x, uses: actions/foo@v1', '  - "uses" : ']) {
      assert.equal(unpinned(line).length, 1, line);
    }
  });

  it('reports prose that mentions uses (the accepted false positive; reword the line)', () => {
    assert.equal(unpinned('      run: echo "this step uses the cache"').length, 1);
    assert.deepEqual(unpinned('      run: echo "this step calls the cache"'), []);
  });

  it('handles CRLF line endings', () => {
    assert.deepEqual(unpinned(`steps:\r\n  - uses: actions/checkout@v4\r\n  - uses: actions/checkout@${SHA}\r\n`), [{ line: 2, ref: 'actions/checkout@v4' }]);
  });
});

describe('scan and the CLI', () => {
  const repo = () => {
    const root = mkdtempSync(join(tmpdir(), 'action-pins-'));
    mkdirSync(join(root, '.github/workflows'), { recursive: true });
    return root;
  };
  const run = (cwd) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [script], { cwd, encoding: 'utf8', stdio: 'pipe' }) };
    } catch (e) {
      return { code: e.status, out: `${e.stdout}${e.stderr}` };
    }
  };

  it('finds unpinned refs in workflows and in local composite actions, nested', () => {
    const root = repo();
    try {
      writeFileSync(join(root, '.github/workflows/a.yml'), `steps:\n  - uses: actions/checkout@${SHA}\n`);
      writeFileSync(join(root, '.github/workflows/b.yaml'), 'steps:\n  - uses: actions/checkout@v4\n');
      mkdirSync(join(root, '.github/actions/setup'), { recursive: true });
      writeFileSync(join(root, '.github/actions/setup/action.yml'), 'runs:\n  steps:\n    - uses: actions/setup-node@main\n');
      writeFileSync(join(root, '.github/workflows/notes.md'), 'uses: actions/checkout@v4\n');
      assert.deepEqual(scan(root), [
        { file: '.github/workflows/b.yaml', line: 2, ref: 'actions/checkout@v4' },
        { file: '.github/actions/setup/action.yml', line: 3, ref: 'actions/setup-node@main' },
      ]);
      const r = run(root);
      assert.equal(r.code, 1);
      assert.match(r.out, /\.github\/workflows\/b\.yaml:2 "actions\/checkout@v4" is not pinned/);
      assert.match(r.out, /2 action reference\(s\) must be pinned/);
      assert.match(r.out, /only mentions the word "uses" .*reword it/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes a clean repo and says how many files it read', () => {
    const root = repo();
    try {
      writeFileSync(join(root, '.github/workflows/a.yml'), `steps:\n  - uses: actions/checkout@${SHA} # v4.4.0\n    with:\n      persist-credentials: false\n`);
      const r = run(root);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /every checkout sets persist-credentials/);
      assert.match(r.out, /in 1 file\(s\) are pinned/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when there are no workflows to read (wrong directory, sparse checkout)', () => {
    const root = mkdtempSync(join(tmpdir(), 'action-pins-'));
    try {
      const r = run(root);
      assert.equal(r.code, 1);
      assert.match(r.out, /No workflow files found/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a ref with a newline-free :: payload is printed JSON-quoted, never as a workflow command', () => {
    const root = repo();
    try {
      writeFileSync(join(root, '.github/workflows/a.yml'), 'steps:\n  - uses: ::error::x@v1\n');
      const r = run(root);
      for (const line of r.out.split('\n')) assert.ok(!line.trimStart().startsWith('::'), line);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('checkoutProblems (persist-credentials, OA-002)', () => {
  const co = `actions/checkout@${SHA} # v5.1.0`;
  const steps = (...lines) => ['    steps:', ...lines].join('\n');

  it('passes a checkout with persist-credentials: false, with or without a comment', () => {
    assert.deepEqual(checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          persist-credentials: false')), []);
    assert.deepEqual(checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          fetch-depth: 0', '          persist-credentials: false # no token in .git')), []);
  });

  it('SEC-075: checks a checkout written with a quoted key', () => {
    for (const key of ['"uses"', "'uses'"]) {
      assert.deepEqual(checkoutProblems(steps(`      - ${key}: ${co}`, '        with:', '          persist-credentials: false')), [], key);
      assert.equal(checkoutProblems(steps(`      - ${key}: ${co}`)).length, 1, `${key} without persist-credentials`);
      assert.equal(checkoutProblems(steps('      - name: get', `        ${key}: ${co}`)).length, 1, `${key} after name, no persist`);
      assert.deepEqual(checkoutProblems(steps('      - name: get', `        ${key}: ${co}`, '        with:', '          persist-credentials: false')), [], `${key} after name`);
    }
  });

  it('passes true only with a same-line "# persist: <reason>"', () => {
    assert.deepEqual(checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          persist-credentials: true # persist: the push step needs it')), []);
    for (const v of ['true', 'true # needed', 'true # persist:', 'true # persist:   ', "'true' # persist: x"]) {
      const found = checkoutProblems(steps(`      - uses: ${co}`, '        with:', `          persist-credentials: ${v}`));
      assert.equal(found.length, 1, v);
      assert.match(found[0].problem, /use false, or true with/);
    }
  });

  it('fails a checkout with no persist-credentials, with or without other inputs', () => {
    assert.deepEqual(checkoutProblems(steps(`      - uses: ${co}`, '      - run: npm ci')), [{ line: 2, problem: 'sets no persist-credentials (use false)' }]);
    assert.deepEqual(checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          fetch-depth: 0')), [{ line: 2, problem: 'sets no persist-credentials (use false)' }]);
    assert.equal(checkoutProblems(steps(`      - uses: ${co}`)).length, 1, 'last step in the file');
  });

  it("doesn't credit the next step's persist-credentials, or a commented-out one", () => {
    assert.equal(checkoutProblems(steps(`      - uses: ${co}`, `      - uses: actions/setup-node@${SHA}`, '        with:', '          persist-credentials: false')).length, 1);
    assert.equal(checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          # persist-credentials: false')).length, 1);
    assert.equal(checkoutProblems(['jobs:', '  a:', '    steps:', `      - uses: ${co}`, '  b:', '    steps:', '      - with:', '          persist-credentials: false', '        run: x'].join('\n')).length, 1);
  });

  it('fails an expression, any other value, or a value set twice', () => {
    for (const v of ['${{ inputs.persist }}', 'False', 'no', '']) {
      assert.equal(checkoutProblems(steps(`      - uses: ${co}`, '        with:', `          persist-credentials: ${v}`)).length, 1, v);
    }
    const twice = checkoutProblems(steps(`      - uses: ${co}`, '        with:', '          persist-credentials: false', '          persist-credentials: true # persist: x'));
    assert.deepEqual(twice, [{ line: 2, problem: 'sets persist-credentials more than once' }]);
  });

  it('reads named steps, with: before uses:, blank and comment lines inside the step', () => {
    assert.deepEqual(checkoutProblems(steps('      - name: Check out', `        uses: ${co}`, '', '        # history for the version', '        with:', '          persist-credentials: false')), []);
    assert.deepEqual(checkoutProblems(steps('      - name: Check out', '        with:', '          persist-credentials: false', `        uses: ${co}`)), []);
    assert.deepEqual(checkoutProblems(steps('      - name: Check out', `        uses: ${co}`, '      - run: x', '        with:')), [{ line: 3, problem: 'sets no persist-credentials (use false)' }]);
  });

  it('fails closed on a dashless checkout whose step start cannot be found, even with persist set', () => {
    // `uses:` without a `- ` of its own, under a shallower key that is not a list item at its level
    const yml = ['    steps:', `        uses: ${co}`, '        with:', '          persist-credentials: false'].join('\n');
    assert.deepEqual(checkoutProblems(yml), [{ line: 2, problem: 'cannot find the start of this checkout step' }]);
  });

  it('fails closed on a checkout outside a steps list, instead of throwing', () => {
    assert.deepEqual(checkoutProblems(`uses: ${co}`), [{ line: 1, problem: 'is not inside a steps list' }]);
  });

  it('ignores other actions and commented-out checkouts', () => {
    assert.deepEqual(checkoutProblems(steps(`      - uses: actions/setup-node@${SHA}`, `      # - uses: ${co}`)), []);
  });

  it('handles CRLF', () => {
    assert.deepEqual(checkoutProblems(`steps:\r\n  - uses: ${co}\r\n    with:\r\n      persist-credentials: false\r\n`), []);
    assert.equal(checkoutProblems(`steps:\r\n  - uses: ${co}\r\n  - run: x\r\n`).length, 1);
  });

  it('scanCheckouts reads local composite actions under .github/actions too', () => {
    const root = mkdtempSync(join(tmpdir(), 'action-pins-'));
    try {
      mkdirSync(join(root, '.github/workflows'), { recursive: true });
      mkdirSync(join(root, '.github/actions/setup'), { recursive: true });
      writeFileSync(join(root, '.github/workflows/a.yml'), `steps:\n  - uses: ${co}\n    with:\n      persist-credentials: false\n`);
      writeFileSync(join(root, '.github/actions/setup/action.yml'), `runs:\n  using: composite\n  steps:\n    - uses: ${co}\n`);
      assert.deepEqual(scanCheckouts(root), [{ file: '.github/actions/setup/action.yml', line: 4, problem: 'sets no persist-credentials (use false)' }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('scanCheckouts and the CLI report a bare checkout with its file and line', () => {
    const root = mkdtempSync(join(tmpdir(), 'action-pins-'));
    try {
      mkdirSync(join(root, '.github/workflows'), { recursive: true });
      writeFileSync(join(root, '.github/workflows/a.yml'), `steps:\n  - uses: ${co}\n`);
      assert.deepEqual(scanCheckouts(root), [{ file: '.github/workflows/a.yml', line: 2, problem: 'sets no persist-credentials (use false)' }]);
      let out = '';
      let code = 0;
      try {
        execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
      } catch (e) {
        code = e.status;
        out = `${e.stdout}${e.stderr}`;
      }
      assert.equal(code, 1);
      assert.match(out, /a\.yml:2 actions\/checkout sets no persist-credentials/);
      assert.match(out, /1 checkout step\(s\) must set persist-credentials/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('pull_request_target (GitHub default policy, 2026-12-02)', () => {
  const withRepo = (files, fn) => {
    const root = mkdtempSync(join(tmpdir(), 'action-pins-'));
    try {
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(join(root, rel, '..'), { recursive: true });
        writeFileSync(join(root, rel), text);
      }
      return fn(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const cli = (root) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8', stdio: 'pipe' }) };
    } catch (e) {
      return { code: e.status, out: `${e.stdout}${e.stderr}` };
    }
  };

  it('allows exactly the two gates', () => {
    assert.deepEqual(PR_TARGET_ALLOWED, ['.github/workflows/qa-gate.yml', '.github/workflows/promotion.yml']);
  });

  it('finds every trigger form, and skips comment lines', () => {
    assert.deepEqual(prTargetLines('on:\n  pull_request_target:\n    types: [opened]\n'), [{ line: 2 }]);
    assert.deepEqual(prTargetLines('on: [push, pull_request_target]\n'), [{ line: 1 }]);
    assert.deepEqual(prTargetLines('on: pull_request_target\n'), [{ line: 1 }]);
    assert.deepEqual(prTargetLines("on:\n  'pull_request_target':\n"), [{ line: 2 }]);
    assert.deepEqual(prTargetLines('on:\r\n  "pull_request_target": {}\r\n'), [{ line: 2 }]);
    assert.deepEqual(prTargetLines('# never pull_request_target\n  # nor pull_request_target\non: [pull_request]\n'), []);
  });

  it('reports a trailing comment that names the event, so it fails closed', () => {
    assert.deepEqual(prTargetLines('on:\n  pull_request: # never pull_request_target\n'), [{ line: 2 }]);
  });

  it('ignores names that only contain the event', () => {
    assert.deepEqual(prTargetLines('on:\n  pull_request:\nenv:\n  X: pull_request_targets\n'), []);
    assert.deepEqual(prTargetLines('env:\n  X: no_pull_request_target\n'), []);
  });

  it('scanPrTarget skips the two gates and reports any other workflow', () => {
    withRepo({
      '.github/workflows/qa-gate.yml': 'on:\n  pull_request_target:\n',
      '.github/workflows/promotion.yml': 'on:\n  pull_request_target:\n',
      '.github/workflows/other.yml': '# fine: pull_request_target\non:\n  pull_request_target:\n',
      '.github/workflows/sub/promotion.yml': 'on: pull_request_target\n',
      '.github/workflows/qa-gate.yaml': 'on: pull_request_target\n',
    }, (root) => {
      assert.deepEqual(scanPrTarget(root), [
        { file: '.github/workflows/other.yml', line: 3 },
        { file: '.github/workflows/qa-gate.yaml', line: 1 },
        { file: '.github/workflows/sub/promotion.yml', line: 1 },
      ]);
    });
  });

  it('scanPrTarget does not read local actions, which have no triggers', () => {
    withRepo({
      '.github/workflows/a.yml': 'on: [pull_request]\n',
      '.github/actions/x/action.yml': 'description: pull_request_target\nruns:\n  using: composite\n  steps: []\n',
    }, (root) => assert.deepEqual(scanPrTarget(root), []));
  });

  it('the CLI fails on a third workflow and names the file, the line and the rule', () => {
    withRepo({ '.github/workflows/a.yml': 'on:\n  pull_request_target:\n' }, (root) => {
      const { code, out } = cli(root);
      assert.equal(code, 1);
      assert.match(out, /\.github\/workflows\/a\.yml:2 mentions pull_request_target/);
      assert.match(out, /Only \.github\/workflows\/qa-gate\.yml and \.github\/workflows\/promotion\.yml may use pull_request_target/);
    });
  });

  it('the CLI passes when only the gates use it', () => {
    withRepo({ '.github/workflows/qa-gate.yml': 'on:\n  pull_request_target:\n', '.github/workflows/a.yml': 'on: [pull_request]\n' }, (root) => {
      const { code, out } = cli(root);
      assert.equal(code, 0, out);
      assert.match(out, /only the two gates use pull_request_target/);
    });
  });
});
