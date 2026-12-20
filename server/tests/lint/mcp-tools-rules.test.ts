import { spawnSync } from 'node:child_process';
import path from 'node:path';

const APP = path.resolve(__dirname, '..', '..');

/**
 * SEC-031: the lint rules that keep MCP tool code on src/lib/owned.ts. ESLint runs as its CLI (its
 * config is ESM, which Jest's module system can't load), on stdin, as if the code were a tool file.
 */
const lint = async (code: string): Promise<string[]> => {
  const run = spawnSync(process.execPath, [path.join(APP, 'node_modules', 'eslint', 'bin', 'eslint.js'), '--stdin', '--stdin-filename', 'src/mcp-tools/probe.ts', '--format', 'json'], { cwd: APP, input: code, encoding: 'utf8', timeout: 60_000 });
  const [result] = JSON.parse(run.stdout) as Array<{ messages: Array<{ ruleId: string | null }> }>;
  return result.messages.map((m) => m.ruleId ?? 'fatal');
};

jest.setTimeout(120_000);

describe('MCP tool lint rules', () => {
  it.each([
    ['strapi.db', "export const f = (strapi: any) => strapi.db.query('api::meal-entry.meal-entry');\n"],
    ['strapi.documents', "export const f = (strapi: any) => strapi.documents('api::meal-entry.meal-entry');\n"],
    ['strapi.entityService', "export const f = (strapi: any) => strapi.entityService.findMany('x');\n"],
    ["strapi['db']", "export const f = (strapi: any) => strapi['db'].query('x');\n"],
    ['strapi.service()', "export const f = (strapi: any) => strapi.service('api::meal-entry.meal-entry');\n"],
    ['plugin().service()', "export const f = (strapi: any) => strapi.plugin('end-users').service('profile');\n"],
    ['require()', "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const f = () => require('fs');\n"],
  ])('%s is refused', async (_name, code) => {
    expect(await lint(code)).toContain('no-restricted-syntax');
  });

  it.each([
    ['updateWeight', "export const f = (w: any) => w.updateWeight({});\n"],
    ['deleteDayOff', "export const f = (w: any) => w.deleteDayOff({});\n"],
    ['removeWeighIn', "export const removeWeighIn = () => 1;\n"],
    ['deleteWater', "export const f = (w: any) => w.deleteWater({});\n"],
    ['updateDrink', "export const updateDrink = () => 1;\n"],
  ])('M7b req. 11: naming %s (weights, days off and water are insert-only) fails lint', async (_name, code) => {
    expect(await lint(code)).toContain('no-restricted-syntax');
  });

  it.each([
    ['a string', "export const f = (ctx: any) => ctx.read.profile(['eatingDisorderSafe']);\n"],
    ['a property', "export const f = (p: any) => p.eatingDisorderSafe;\n"],
  ])('profile.md: naming the eating-disorder setting (%s) fails lint', async (_name, code) => {
    expect(await lint(code)).toContain('no-restricted-syntax');
  });

  it('M7b: the insert-only writers pass lint', async () => {
    expect(await lint("export const f = (w: { logWeight(): Promise<void>; markDayOff(): Promise<void> }) => w.logWeight().then(() => w.markDayOff());\n")).not.toContain('no-restricted-syntax');
    expect(await lint("export const f = (w: { logWater(): Promise<void> }) => w.logWater();\n")).not.toContain('no-restricted-syntax');
  });

  it('fetch, and the http modules, are refused', async () => {
    expect(await lint("export const f = () => fetch('https://example.test');\n")).toContain('no-restricted-globals');
    expect(await lint("import https from 'node:https';\nexport default https;\n")).toContain('no-restricted-imports');
  });

  it.each([
    ["import { estimate } from '../services/estimator';\nexport default estimate;\n"],
    ["import knex from 'knex';\nexport default knex;\n"],
    ["import x from '../api/meal-entry/services/meal-entry';\nexport default x;\n"],
  ])('a forbidden import is refused: %s', async (code) => {
    expect(await lint(code)).toContain('no-restricted-imports');
  });

  it.each([
    ['a strapi import', "import { factories } from '@strapi/strapi';\nexport default factories;\n"],
    ['a reference to strapi', "export const f = () => (strapi as any).log;\n"],
    ['a dynamic import', "export const f = () => import('./common');\n"],
    ['globalThis', "export const f = () => (globalThis as any).strapi;\n"],
    ['Reflect', "export const f = (o: object) => Reflect.ownKeys(o);\n"],
    ['an app module outside the allow-list', "import { purgeTombstones } from '../lib/account-data';\nexport default purgeTombstones;\n"],
  ])('SEC-034: %s fails lint', async (_name, code) => {
    expect((await lint(code)).length).toBeGreaterThan(0);
  });

  it.each([
    ['new Function', "export const f = () => new Function('return 1');\n"],
    ['indirect eval', "export const f = () => (0, eval)('1');\n"],
    ['a constructor reach', "export const f = (x: any) => x.constructor('return 1');\n"],
    ['a computed constructor', "export const f = (x: any) => x['constructor'];\n"],
    ['./../ escaping the folder', "import { purgeTombstones } from './../lib/account-data';\nexport default purgeTombstones;\n"],
    ['a concatenated constructor', "export const f = (obj: any) => obj['constr' + 'uctor'];\n"],
    ['Function.prototype', "export const f = () => Object.getOwnPropertyDescriptor(Function.prototype, 'call');\n"],
    ['a computed key from a variable', "export const f = (obj: any, k: string) => obj[k];\n"],
  ])('SEC-035/036: %s fails lint', async (_name, code) => {
    expect((await lint(code)).length).toBeGreaterThan(0);
  });

  it('shared code and zod are allowed', async () => {
    expect(await lint("import { z } from 'zod';\nimport { emaTrend } from '../shared/trend';\nimport { weekOf } from '../shared/gym';\nexport { z, emaTrend, weekOf };\n")).toEqual([]);
  });

  it('owned.ts and the registry are allowed', async () => {
    const ok = "import { listOwned } from '../lib/owned';\nimport { ToolError } from '../plugins/end-users-mcp/server/services/registry';\nexport { listOwned, ToolError };\n";
    expect(await lint(ok)).toEqual([]);
  });
});
