/**
 * E4 (scripts/estimate-accuracy/run.ts) end to end with a FAKE client: never the network, never a
 * real key. The start-up guards, the cap and the 10-call projection, resuming, the request the
 * production estimators send, the key never reaching any output or file, and a report of aggregates
 * only.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main } from '../../../scripts/estimate-accuracy/run';
import { BUDGET_TAG } from '../../../scripts/estimate-accuracy/runner';
import { REPO_ROOT, dataDirRefusal, envRefusal, redact } from '../../../scripts/estimate-accuracy/guards';
import type { SdkLike } from '../../../src/services/estimator/anthropic';
import { DEFAULT_PHOTO_MODEL, DEFAULT_TEXT_MODEL, FALLBACK_BETA } from '../../../src/services/estimator/anthropic';
import { PHOTO_SYSTEM_PROMPT } from '../../../src/services/estimator/photo-prompt';
import { SYSTEM_PROMPT } from '../../../src/services/estimator/prompt';
import { solidPng } from '../../helpers/images';

const KEY = 'sk-ant-e4-DUMMY-KEY-0123456789abcdefXYZ';
const ENV = { ANTHROPIC_API_KEY: KEY, PATH: process.env.PATH } as NodeJS.ProcessEnv;

let root: string;
let dataDir: string;
let png: Buffer;
beforeAll(async () => {
  png = await solidPng(64, 48);
});
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'e4-run-'));
  dataDir = join(root, 'run');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

type Params = { model: string; system: string; messages: Array<{ content: unknown }>; metadata?: { user_id: string }; betas?: string[] };

/** A fake SDK: a meal of two items for a photo, one for text; `usage` sets the tokens each call reports. */
function fakeSdk(opts: { usage?: { input_tokens: number; output_tokens: number }; failFirst?: boolean; failCalls?: number } = {}) {
  const calls: Params[] = [];
  const keys: string[] = [];
  const respond = async (params: unknown) => {
    const p = params as Params;
    calls.push(p);
    if ((opts.failFirst && calls.length === 1) || calls.length <= (opts.failCalls ?? 0)) {
      // An SDK error whose message carries the key: it must never surface
      throw Object.assign(new Error(`401 invalid x-api-key ${KEY}`), { status: 500 });
    }
    const photo = Array.isArray(p.messages[0].content);
    return {
      stop_reason: 'end_turn',
      model: p.model,
      usage: opts.usage ?? { input_tokens: 2500, output_tokens: 400 },
      parsed_output: photo
        ? {
            kind: 'meal',
            items: [
              { name: 'rice', portion: '1 cup', calories: 200, proteinG: 4 },
              { name: 'chicken', portion: '100 g', calories: 165, proteinG: 31 },
            ],
            label: null,
            scale: null,
            place: null,
            confidence: 'medium',
            notes: 'A plate.',
          }
        : { items: [{ name: 'dish', portion: '1 plate', calories: 300, proteinG: 20 }], confidence: 'high', notes: '' },
    };
  };
  const makeSdk = (apiKey: string): SdkLike => {
    keys.push(apiKey);
    return { messages: { parse: respond }, beta: { messages: { parse: respond } } };
  };
  return { calls, keys, makeSdk };
}

const collect = () => {
  const lines: string[] = [];
  return { lines, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) };
};

const allFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? allFiles(p) : [p];
  });

const small = ['--data-dir', '', '--photos', '2', '--typed', '2', '--runs', '1'];
const argsFor = (dir: string, extra: string[] = []) => [...small.map((a) => (a === '' ? dir : a)), ...extra];

describe('start-up guards', () => {
  it('refuses CI, production and a missing key, before touching anything', async () => {
    expect(envRefusal({ ...ENV, CI: 'true' })).toMatch(/CI is set/);
    expect(envRefusal({ ...ENV, CI: '1' })).toMatch(/CI is set/);
    expect(envRefusal({ ...ENV, NODE_ENV: 'production' })).toMatch(/production/);
    expect(envRefusal({ PATH: '/bin' })).toMatch(/ANTHROPIC_API_KEY is not set/);
    expect(envRefusal({ ANTHROPIC_API_KEY: '  ' })).toMatch(/not set/);
    expect(envRefusal(ENV)).toBeNull();

    for (const env of [{ ...ENV, CI: 'true' }, { ...ENV, NODE_ENV: 'production' }, { PATH: '/bin' }]) {
      const sdk = fakeSdk();
      const log = collect();
      expect(await main(argsFor(dataDir), env as NodeJS.ProcessEnv, { makeSdk: sdk.makeSdk, ...log })).toBe(2);
      expect(existsSync(dataDir)).toBe(false);
      expect(sdk.keys).toHaveLength(0);
      expect(log.lines.join('\n')).not.toContain(KEY);
    }
  });

  it('refuses a data directory inside the repo, or one holding other files', async () => {
    expect(dataDirRefusal(join(REPO_ROOT, 'server', '.tmp', 'e4'))).toMatch(/inside the repository/);
    expect(dataDirRefusal(REPO_ROOT)).toMatch(/inside the repository/);
    expect(dataDirRefusal(dataDir)).toBeNull();
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'notes.txt'), 'x');
    expect(dataDirRefusal(dataDir)).toMatch(/holds other files/);

    const sdk = fakeSdk();
    expect(await main(argsFor(join(REPO_ROOT, 'server', '.tmp', 'e4-test')), ENV, { makeSdk: sdk.makeSdk, ...collect() })).toBe(2);
    expect(existsSync(join(REPO_ROOT, 'server', '.tmp', 'e4-test'))).toBe(false);
    expect(sdk.calls).toHaveLength(0);
  });
});

describe('a run', () => {
  it("calls the production estimators with the budget tag, and records raw and calibrated photo totals", async () => {
    const sdk = fakeSdk();
    const log = collect();
    expect(await main(argsFor(dataDir), ENV, { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...log })).toBe(0);
    expect(sdk.calls).toHaveLength(4);
    expect(sdk.keys).toEqual([KEY, KEY]);
    for (const call of sdk.calls) {
      expect(call.metadata).toEqual({ user_id: BUDGET_TAG });
      // Sonnet 5.5 has server-side fallbacks: production's adapter turns them on
      expect(call.betas).toEqual([FALLBACK_BETA]);
    }
    const photos = sdk.calls.filter((c) => Array.isArray(c.messages[0].content));
    const typed = sdk.calls.filter((c) => typeof c.messages[0].content === 'string');
    expect(photos).toHaveLength(2);
    expect(photos[0]).toMatchObject({ model: DEFAULT_PHOTO_MODEL, system: PHOTO_SYSTEM_PROMPT });
    expect(JSON.stringify(photos[0].messages[0].content)).not.toContain('<note>');
    expect(typed[0]).toMatchObject({ model: DEFAULT_TEXT_MODEL, system: SYSTEM_PROMPT });
    // The first pick is the first 30–150 dish: bacon and strawberries, no amounts
    expect(typed[0].messages[0].content).toContain('<meal>\nbacon, strawberries\n</meal>');

    const agg = JSON.parse(readFileSync(join(dataDir, 'aggregates.json'), 'utf8'));
    expect(agg.calls.byKind.photo.ok).toBe(2);
    expect(agg.calls.byKind.typed.ok).toBe(2);
    expect(agg.energy.photoRaw.n).toBe(2);
    const results = readFileSync(join(dataDir, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const photo = results.find((r) => r.kind === 'photo');
    expect(photo).toMatchObject({ kcalRaw: 365, kcalCalibrated: 438, proteinG: 35, confidence: 'medium', range: { low: 350, high: 548 } });
    // Sonnet 5.5 at $2/$10 per million: 2,500 in + 400 out
    expect(photo.costUsd).toBeCloseTo(0.009, 6);
    expect(JSON.parse(readFileSync(join(dataDir, 'ledger.json'), 'utf8')).entries).toHaveLength(4);
  });

  it('stops before the 11th call when the first 10 project past the cap, with a partial report', async () => {
    // 4,000 in + 4,000 out = $0.048 a call: × 600 = $28.80
    const sdk = fakeSdk({ usage: { input_tokens: 4000, output_tokens: 4000 } });
    const log = collect();
    const code = await main(['--data-dir', dataDir], ENV, { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...log });
    expect(code).toBe(1);
    expect(sdk.calls).toHaveLength(10);
    expect(log.lines.join('\n')).toMatch(/project \$28\.80 for 600 calls/);
    expect(readFileSync(join(dataDir, 'report.md'), 'utf8')).toMatch(/\*\*Partial run\.\*\*/);
  });

  it('refuses a call whose worst case would pass the cap, so the spend never does', async () => {
    // $0.088 a call against a $0.50 cap: the 4th call's $0.308 worst case would pass it
    const sdk = fakeSdk({ usage: { input_tokens: 4000, output_tokens: 8000 } });
    const log = collect();
    expect(await main(argsFor(dataDir, ['--cap', '0.5']), ENV, { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...log })).toBe(1);
    expect(sdk.calls).toHaveLength(3);
    const ledger = JSON.parse(readFileSync(join(dataDir, 'ledger.json'), 'utf8'));
    expect(ledger.capUsd).toBe(0.5);
    expect(ledger.entries.reduce((s: number, e: { actualUsd: number }) => s + e.actualUsd, 0)).toBeCloseTo(0.264, 6);
    expect(log.lines.join('\n')).toMatch(/past the \$0\.50 cap/);
    expect(existsSync(join(dataDir, 'report.md'))).toBe(true);
    // A cap above $25 is refused
    expect(await main(argsFor(join(root, 'other'), ['--cap', '26']), ENV, { makeSdk: sdk.makeSdk, ...collect() })).toBe(2);
  });

  it('resumes after a stop without repeating or re-paying a call', async () => {
    const sdk = fakeSdk();
    const deps = { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...collect() };
    expect(await main(argsFor(dataDir), ENV, { ...deps, interrupted: () => sdk.calls.length >= 2 })).toBe(1);
    expect(sdk.calls).toHaveLength(2);
    expect(await main(argsFor(dataDir), ENV, deps)).toBe(0);
    expect(sdk.calls).toHaveLength(4);
    const ids = readFileSync(join(dataDir, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);
    expect(new Set(ids).size).toBe(4);
    expect(JSON.parse(readFileSync(join(dataDir, 'ledger.json'), 'utf8')).entries).toHaveLength(4);
  });

  /** The ids in results.jsonl, in order. */
  const recordIds = () => readFileSync(join(dataDir, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).id as string);
  const ledgerOf = () => JSON.parse(readFileSync(join(dataDir, 'ledger.json'), 'utf8')) as { entries: Array<{ id: string; actualUsd: number }> };

  it('resumes after a crash between settling the ledger and recording the result: no throw, nothing paid twice', async () => {
    const first = fakeSdk();
    expect(await main(argsFor(dataDir), ENV, { makeSdk: first.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(0);
    // The crash: the last call is settled in ledger.json but its line never reached results.jsonl
    const lines = readFileSync(join(dataDir, 'results.jsonl'), 'utf8').trim().split('\n');
    const lost = JSON.parse(lines.pop() as string).id as string;
    writeFileSync(join(dataDir, 'results.jsonl'), `${lines.join('\n')}\n`);
    const spent = ledgerOf().entries.reduce((s, e) => s + e.actualUsd, 0);

    const second = fakeSdk();
    expect(await main(argsFor(dataDir), ENV, { makeSdk: second.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(0);
    expect(second.calls).toHaveLength(0);
    expect(ledgerOf().entries).toHaveLength(4);
    expect(ledgerOf().entries.reduce((s, e) => s + e.actualUsd, 0)).toBeCloseTo(spent, 10);
    const ids = recordIds();
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    const results = readFileSync(join(dataDir, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(results.find((r) => r.id === lost)).toMatchObject({ status: 'failed', error: 'interrupted' });
  });

  it('keeps exactly one record per call id after a resume that crossed failures', async () => {
    // The first two calls fail (no usage): two failures in a row stop the run
    const failing = fakeSdk({ failCalls: 2 });
    expect(await main(argsFor(dataDir, ['--max-consecutive-failures', '2']), ENV, { makeSdk: failing.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(1);
    expect(failing.calls).toHaveLength(2);
    expect(recordIds()).toHaveLength(2);

    const working = fakeSdk();
    expect(await main(argsFor(dataDir, ['--max-consecutive-failures', '2']), ENV, { makeSdk: working.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(0);
    // Only the two calls never made are made; the failed ones are not retried or re-recorded
    expect(working.calls).toHaveLength(2);
    const ids = recordIds();
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect([...ids].sort()).toEqual(ledgerOf().entries.map((e) => e.id).sort());
    // And a further resume adds nothing
    expect(await main(argsFor(dataDir), ENV, { makeSdk: working.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(0);
    expect(recordIds()).toHaveLength(4);
    expect(working.calls).toHaveLength(2);
  });

  it('the redactor removes a key-like value from a string, an error message and a nested object', () => {
    expect(redact(`auth failed for ${KEY} (retry ${KEY})`, KEY)).toBe('auth failed for [redacted] (retry [redacted])');
    const error = new Error(`401 invalid x-api-key ${KEY}`);
    expect(redact(error.message, KEY)).toBe('401 invalid x-api-key [redacted]');
    expect(redact(String(error), KEY)).not.toContain(KEY);
    const nested = { request: { headers: { 'x-api-key': KEY }, attempts: [{ note: `key=${KEY}` }] } };
    const out = redact(JSON.stringify(nested), KEY);
    expect(out).not.toContain(KEY);
    expect(JSON.parse(out)).toEqual({ request: { headers: { 'x-api-key': '[redacted]' }, attempts: [{ note: 'key=[redacted]' }] } });
    // Text without the key is unchanged; no key (or a too-short one) changes nothing
    expect(redact('nothing secret', KEY)).toBe('nothing secret');
    expect(redact(`x ${KEY}`, undefined)).toBe(`x ${KEY}`);
  });

  it('never writes or prints the key, even when an SDK error message carries it', async () => {
    const sdk = fakeSdk({ failFirst: true });
    const log = collect();
    const stdout = jest.spyOn(process.stdout, 'write');
    const stderr = jest.spyOn(process.stderr, 'write');
    try {
      expect(await main(argsFor(dataDir), ENV, { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...log })).toBe(0);
      expect(sdk.keys).toContain(KEY);
      const printed = [...log.lines, ...stdout.mock.calls.map((c) => String(c[0])), ...stderr.mock.calls.map((c) => String(c[0]))].join('\n');
      expect(printed).toMatch(/API error: Error 500/);
      for (const needle of [KEY, KEY.slice(0, 12), KEY.slice(-12)]) {
        expect(printed).not.toContain(needle);
        for (const file of allFiles(dataDir)) expect(readFileSync(file).includes(Buffer.from(needle))).toBe(false);
      }
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it('writes a report of aggregates only: no dish ids, no per-dish rows, no model text', async () => {
    const sdk = fakeSdk();
    expect(await main(argsFor(dataDir, ['--photos', '10', '--typed', '10']), ENV, { makeSdk: sdk.makeSdk, fetchBytes: async () => png, ...collect() })).toBe(0);
    const report = readFileSync(join(dataDir, 'report.md'), 'utf8');
    const aggregates = readFileSync(join(dataDir, 'aggregates.json'), 'utf8');
    for (const text of [report, aggregates]) {
      expect(text).not.toMatch(/dish_\d/);
      expect(text).not.toMatch(/bacon|strawberries|A plate\./);
    }
    // Every table row is an aggregate: no table is longer than its fixed set of rows (5 bands at most)
    const tables = report.split(/\n\n/).filter((block) => block.startsWith('|'));
    expect(tables.length).toBeGreaterThan(5);
    for (const t of tables) expect(t.split('\n').length - 2).toBeLessThanOrEqual(5);
    expect(report).toMatch(/Suggested E3 steps \(for review\)/);
    expect(report).toMatch(/low-detail typed meal/);
    expect(report).toMatch(/Thames et al\., "Nutrition5k", CVPR 2021, licensed CC BY 4\.0/);
    expect(report).not.toMatch(/FNDDS meals|fndds-meals/);
  });
});
