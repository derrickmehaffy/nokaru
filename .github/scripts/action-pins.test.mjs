// Run with: node --test .github/scripts/*.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isPinned, unpinned, scan, checkoutProblems, scanCheckouts, prTargetLines, scanPrTarget, PR_TARGET_ALLOWED, unescapeDouble, quoting } from './action-pins.mjs';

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

  const M = 'mentions pull_request_target';
  const E = 'spells pull_request_target with escapes';
  const O = 'has a quoted string that continues on the next line: keep it on one line';
  const lines = (text) => prTargetLines(text).map((p) => [p.line, p.problem]);

  it('finds every trigger form, and skips comment lines', () => {
    assert.deepEqual(lines('on:\n  pull_request_target:\n    types: [opened]\n'), [[2, M]]);
    assert.deepEqual(lines('on: [push, pull_request_target]\n'), [[1, M]]);
    assert.deepEqual(lines('on: pull_request_target\n'), [[1, M]]);
    assert.deepEqual(lines("on:\n  'pull_request_target':\n"), [[2, M]]);
    assert.deepEqual(lines('on:\r\n  "pull_request_target": {}\r\n'), [[2, M]]);
    assert.deepEqual(lines('# never pull_request_target\n  # nor pull_request_target\non: [pull_request]\n'), []);
  });

  const C = "has a character the check can't read as YAML (a lone CR, NEL, LS, PS, BOM or control character): remove it";
  const A = 'uses an alias (*name): write the value out';

  it('fails on line breaks and controls it does not split on (security review, #685)', () => {
    const esc = '"pull_request_\\u0074arget": {}';
    assert.deepEqual(lines(`on: [push]\rx: ${esc}\n`), [[1, C]]);
    assert.deepEqual(lines(`on:\n  push: {}\u0085  ${esc}\n`), [[2, C]]);
    assert.deepEqual(lines(`on:\n  push: {}\u2028  ${esc}\n`), [[2, C]]);
    assert.deepEqual(lines(`on:\n  push: {}\u2029  ${esc}\n`), [[2, C]]);
    assert.deepEqual(lines('\ufeffon: [push]\n'), [[1, C]]);
    for (const c of ['\x00', '\x08', '\x0b', '\x0c', '\x0e', '\x1b', '\x1f', '\x7f', '\x80', '\x9f']) {
      assert.deepEqual(lines(`on: [push]\nenv:\n  X: a${c}b\n`), [[3, C]], JSON.stringify(c));
    }
    // in a comment or a block scalar too: the parser may end the comment or the block there
    assert.deepEqual(lines(`# note\rx: ${esc}\n`), [[1, C]]);
    assert.deepEqual(lines('a: |\n  x\u2028y\n'), [[2, C]]);
    // tab, LF and CRLF are fine, and so is ordinary non-ASCII text
    assert.deepEqual(lines('on: [push]\r\nenv:\r\n  X:\t"caf\u00e9 \u00a0 \u2014"\r\n'), []);
  });

  it('reads anchors and tags before a quoted scalar (security review, #685)', () => {
    assert.deepEqual(lines('on:\n  !!str "pull_request_\\u0074arget": {}\n'), [[2, E]]);
    assert.deepEqual(lines('on: &a "pull_request_\\u0074arget"\n'), [[1, E]]);
    assert.deepEqual(lines('on: !<tag:yaml.org,2002:str> "pull_request_\\u0074arget"\n'), [[1, E]]);
    assert.deepEqual(lines('on: [push, !foo &x "pull_request_\\x74arget"]\n'), [[1, E]]);
    assert.deepEqual(lines('on:\n  - !!str &x "pull_request_\\U00000074arget"\n'), [[2, E]]);
    // QA 3's four cases on #685, each loaded by PyYAML as the event
    assert.deepEqual(lines('on: &a "pull\\x5frequest_target"\n'), [[1, E]]);
    assert.deepEqual(lines('on: !!str "pull\\x5frequest_target"\n'), [[1, E]]);
    assert.deepEqual(lines('on:\n  &k "pull\\x5frequest_target": {}\n'), [[2, E]]);
    assert.deepEqual(lines('on:\n  !!str "pull\\x5frequest_target": {}\n'), [[2, E]]);
    // an open string after a tag still counts
    assert.deepEqual(lines('on:\n  !!str "pull_request_\\\n  target": {}\n'), [[2, O]]);
    // tags and anchors before plain or harmless quoted values are fine
    assert.deepEqual(lines('env:\n  X: !!str "a"\n  Y: &y plain\non: [push]\n'), []);
  });

  it('fails on an alias, which can stand in for an escaped spelling elsewhere (security review, #685)', () => {
    assert.deepEqual(lines('x: &a "pull_request_\\u0074arget"\n'), [[1, E]]);
    assert.deepEqual(lines('on:\n  *a : {}\n'), [[2, A]]);
    assert.deepEqual(lines('on: [push, *a]\n'), [[1, A]]);
    assert.deepEqual(lines('on:\n  - *a\n'), [[2, A]]);
    assert.deepEqual(lines('on: {*a : {}}\n'), [[1, A]]);
    // a * inside a value is text
    assert.deepEqual(lines("on:\n  push:\n    paths: ['**/*.md', docs/*]\nenv:\n  X: a*b\n"), []);
  });

  it('opens a block scalar only after key:, - or ? (security review, #685)', () => {
    // a plain value ending in | is not a block header: the deeper line is read as YAML
    assert.deepEqual(lines('x: a |\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('x: a >-\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('- "a" |\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('x:|\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('x: a- |\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('x: a? >\n  - "y\n'), [[2, O]]);
    // real headers, with properties too, still open one
    assert.deepEqual(lines('x: |\n  - "y\n'), []);
    assert.deepEqual(lines('- >-\n  - "y\n'), []);
    assert.deepEqual(lines('? |\n  - "y\n'), []);
    assert.deepEqual(lines('- run: |2 # note\n    - "y\n'), []);
    assert.deepEqual(lines('x: !!str |\n  - "y\n'), []);
    assert.deepEqual(lines('x: &a >\n  - "y\n'), []);
    assert.deepEqual(lines('|\n  - "y\n'), []);
  });

  it('fails on a single-quoted string that runs on to the next line (security review, #685)', () => {
    // PyYAML loads this as on: [True: ['a: | b', 'pull_request_target']]: the open quote made line 1
    // look like a block header, which hid line 2
    assert.deepEqual(lines("on: ['a: |\n  b', \"pull_request_\\u0074arget\"]\n"), [[1, O], [2, E]]);
    assert.deepEqual(lines("name: 'a long\n  name'\n"), [[1, O]]);
    // a closed one, '' included, is fine
    assert.deepEqual(lines("name: 'it''s fine'\non: [push]\n"), []);
  });

  it('cuts the comment off before looking for a block header (security review, #685)', () => {
    assert.deepEqual(lines('on: #a: |\n  "pull_request_\\u0074arget": {}\n'), [[2, E]]);
    assert.deepEqual(lines('on: # - |\n  "pull_request_\\u0074arget": {}\n'), [[2, E]]);
    assert.deepEqual(lines('on: # |\n  - "x\n'), [[2, O]]);
    // a # inside quotes or a plain value is not a comment, and a real header keeps its comment
    assert.deepEqual(lines('x: "#a" |\n  - "y\n'), [[2, O]]);
    assert.deepEqual(lines('x: | # note: |\n  - "y\n'), []);
  });

  it('reports every mention, not just the first (QA 3, #682)', () => {
    assert.deepEqual(lines('on:\n  pull_request_target:\njobs:\n  a:\n    if: github.event_name == \'pull_request_target\'\n'), [[2, M], [5, M]]);
  });

  it('reports a trailing comment that names the event, so it fails closed', () => {
    assert.deepEqual(lines('on:\n  pull_request: # never pull_request_target\n'), [[2, M]]);
  });

  it('ignores names that only contain the event', () => {
    assert.deepEqual(lines('on:\n  pull_request:\nenv:\n  X: pull_request_targets\n'), []);
    assert.deepEqual(lines('env:\n  X: no_pull_request_target\n'), []);
  });

  it('decodes double-quoted escapes in a key or a list (Security, #682)', () => {
    assert.deepEqual(lines('on:\n  "pull_request_\\u0074arget":\n'), [[2, E]]);
    assert.deepEqual(lines('on:\n  "pull_request_\\x74arget":\n'), [[2, E]]);
    assert.deepEqual(lines('on:\n  "pull_request_\\U00000074arget":\n'), [[2, E]]);
    assert.deepEqual(lines('on: [push, "pull_\\x72equest_target"]\n'), [[1, E]]);
    assert.deepEqual(lines('on: {"pull_request\\x5ftarget": {}}\n'), [[1, E]]);
    assert.deepEqual(lines('- "pull_request_t\\u0061rget"\n'), [[1, E]]);
  });

  it('leaves other escapes alone', () => {
    assert.deepEqual(lines('env:\n  X: "a\\tb\\u0041"\non: [pull_request]\n'), []);
  });

  it('reports a double-quoted string that runs on to the next line', () => {
    assert.deepEqual(lines('on:\n  "pull_request_\\\n  target":\n'), [[2, O]]);
    assert.deepEqual(lines('name: "a long\n  name"\n'), [[1, O]]);
  });

  it('reads block scalars as text, where quotes and escapes mean nothing to YAML', () => {
    const run = 'jobs:\n  a:\n    steps:\n      - run: |\n          echo "one \\\n          two"\n          printf "\\x41"\n        shell: bash\n';
    assert.deepEqual(lines(run), []);
    // the block ends where the indent drops: an open string after it counts again
    assert.deepEqual(lines(run + '      - name: "x\n        y"\n'), [[9, O]]);
    // inside a block, a line that looks like an open YAML string is text, at any indent of the block
    assert.deepEqual(lines('a: |\n  - "x\n'), []);
    assert.deepEqual(lines('a: |\n  x\n  - "y\n    - "z\n'), []);
    assert.deepEqual(lines('a: >\n  - "x\n'), []);
    assert.deepEqual(lines('a: |-\n  - "x\nb: >2 # note\n   - "y\n'), []);
    // an empty block: the next line at the parent's indent is outside it
    assert.deepEqual(lines('a: |\nb: "x\n'), [[2, O]]);
    // a block scalar's text still may not name the event
    assert.deepEqual(lines('x: |\n  pull_request_target\n'), [[2, M]]);
  });

  it('does not read quotes inside a plain value as YAML quotes', () => {
    assert.deepEqual(lines('steps:\n  - run: echo "unterminated\n'), []);
    assert.deepEqual(lines("if: contains(fromJSON('[\"a\", \"b\"]'), x)\n"), []);
    assert.deepEqual(lines("name: it's \"quoted\n"), []);
  });

  it('unescapeDouble and quoting', () => {
    assert.equal(unescapeDouble('a\\u0062\\x63\\U00000064\\"\\\\\\t\\q'), 'abcd"\\\tq');
    assert.deepEqual(quoting('k: "a\\"b" # "c'), { bodies: ['a\\"b'], open: false, alias: false, end: 10 });
    assert.deepEqual(quoting("k: 'it''s' \"x"), { bodies: [], open: false, alias: false, end: 13 });
    assert.deepEqual(quoting('- [ "a", "b'), { bodies: ['a', 'b'], open: true, alias: false, end: 11 });
    assert.deepEqual(quoting('k:#"x'), { bodies: [], open: false, alias: false, end: 5 });
    // a comment ends the line only after a space
    assert.deepEqual(quoting('k: x # - "c'), { bodies: [], open: false, alias: false, end: 5 });
    assert.deepEqual(quoting('k: a#- "c'), { bodies: ['c'], open: true, alias: false, end: 9 });
    // single-quoted text, '' included, hides what's inside it
    assert.deepEqual(quoting(`k: 'a, "b'`), { bodies: [], open: false, alias: false, end: 10 });
    assert.deepEqual(quoting(`k: 'it''s, "x'`), { bodies: [], open: false, alias: false, end: 14 });
    // properties are read past, an alias is flagged, and a * inside a plain value is text
    assert.deepEqual(quoting('k: !!str &a "x"'), { bodies: ['x'], open: false, alias: false, end: 15 });
    assert.deepEqual(quoting('k: !<tag:x> "y"'), { bodies: ['y'], open: false, alias: false, end: 15 });
    assert.deepEqual(quoting('[*a, "b"]'), { bodies: ['b'], open: false, alias: true, end: 9 });
    assert.deepEqual(quoting('k: a*b'), { bodies: [], open: false, alias: false, end: 6 });
    assert.deepEqual(quoting('k: *a "b'), { bodies: [], open: false, alias: true, end: 8 });
    // after a quoted scalar, another quote is text
    assert.deepEqual(quoting('k: "a" "b'), { bodies: ['a'], open: false, alias: false, end: 9 });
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
