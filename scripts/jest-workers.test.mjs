// Run with: node --test scripts/jest-workers.test.mjs
//
// The app's and the server's Jest runs default to at most 4 workers. Every session shares one
// machine, and Jest otherwise starts a worker per core (31 here); each server worker boots its
// own Strapi. A run may still ask for more on the command line (`npm test -- --maxWorkers=N`):
// this checks the defaults in the configs and the package scripts, not one-off runs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(root + rel, 'utf8');
const CAP = 4;

/** The workers a script's jest call asks for, or null when it leaves the config's default. */
export function scriptWorkers(script) {
  const m = script.match(/(?:--maxWorkers|-w)(?:=|\s+)(\S+)/);
  if (!m) return /--runInBand|(^|\s)-i(\s|$)/.test(script) ? 1 : null;
  return /^\d+$/.test(m[1]) ? Number(m[1]) : m[1];
}

/** The top-level maxWorkers in a Jest config's source, or null when there's none. */
export function configWorkers(source) {
  const all = [...source.matchAll(/^ {2}maxWorkers:\s*([^,\n]+),/gm)].map((m) => m[1].trim());
  if (all.length !== 1) return null;
  return /^\d+$/.test(all[0]) ? Number(all[0]) : all[0];
}

describe('jest worker defaults', () => {
  for (const [pkg, config] of [['app', 'app/jest.config.js'], ['server', 'server/jest.config.ts']]) {
    it(`${config} sets maxWorkers to at most ${CAP}`, () => {
      const n = configWorkers(read(config));
      assert.equal(typeof n, 'number', `${config} needs exactly one top-level \`maxWorkers: <number>,\` (found ${n})`);
      assert.ok(n >= 1 && n <= CAP, `${config} sets maxWorkers: ${n}`);
    });

    it(`${pkg}/package.json's jest scripts don't ask for more than ${CAP} workers`, () => {
      const { scripts = {} } = JSON.parse(read(`${pkg}/package.json`));
      for (const [name, script] of Object.entries(scripts)) {
        if (!/\bjest\b/.test(script)) continue;
        const n = scriptWorkers(script);
        if (n === null) continue;
        assert.ok(typeof n === 'number' && n >= 1 && n <= CAP, `${pkg} script "${name}" asks for ${n} workers: ${script}`);
      }
    });
  }
});

describe('the parsers', () => {
  it('reads a script\'s worker flag', () => {
    assert.equal(scriptWorkers('jest'), null);
    assert.equal(scriptWorkers('jest --maxWorkers=2'), 2);
    assert.equal(scriptWorkers('jest --maxWorkers 8'), 8);
    assert.equal(scriptWorkers('jest -w 6 --ci'), 6);
    assert.equal(scriptWorkers('jest --maxWorkers=50%'), '50%');
    assert.equal(scriptWorkers('jest --runInBand'), 1);
    assert.equal(scriptWorkers('jest -i'), 1);
  });

  it('reads a config\'s top-level maxWorkers, and only one', () => {
    assert.equal(configWorkers('module.exports = {\n  maxWorkers: 4,\n};'), 4);
    assert.equal(configWorkers('const c = {\n  maxWorkers: \'50%\',\n};'), "'50%'");
    assert.equal(configWorkers('module.exports = {\n  preset: \'x\',\n};'), null);
    assert.equal(configWorkers('x = {\n  maxWorkers: 4,\n  maxWorkers: 32,\n};'), null);
    assert.equal(configWorkers('x = {\n  nested: {\n    maxWorkers: 4,\n  },\n};'), null);
  });
});
