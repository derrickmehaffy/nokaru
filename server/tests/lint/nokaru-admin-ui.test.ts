/**
 * The Nokaru admin UI (src/plugins/nokaru-admin/admin): security's rules for it. User data is
 * rendered as React text only, and no link or navigation is built from anything. The rules live in
 * eslint.config.mjs (they replace a regex that an arrow function's `>` cut short, so
 * `<NavLink style={(a) => …} to={x}>` slipped through); this file proves them on fixtures and runs
 * them on the real sources.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PLUGIN = path.join(__dirname, '../../src/plugins/nokaru-admin');
const ADMIN = path.join(PLUGIN, 'admin/src');

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : []));

it('the admin entry is wired: package.json exports ./strapi-admin to an existing file', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'package.json'), 'utf8'));
  const entry = pkg.exports?.['./strapi-admin']?.import as string;
  expect(entry).toBeTruthy();
  expect(fs.existsSync(path.join(PLUGIN, entry))).toBe(true);
});

const SERVER = path.join(__dirname, '../..');
const ESLINT = path.join(SERVER, 'node_modules/.bin/eslint');

type Message = { line: number; ruleId: string | null; message: string };

/** ESLint with the project's config, on `source` as if it were `file` (so the admin rules apply). */
const lint = (source: string, file: string): Message[] => {
  const run = spawnSync(ESLINT, ['--format', 'json', '--stdin', '--stdin-filename', file], { cwd: SERVER, input: source, encoding: 'utf8' });
  if (run.status !== 0 && run.status !== 1) throw new Error(`eslint failed (${run.status}): ${run.stderr}`);
  return (JSON.parse(run.stdout) as Array<{ messages: Message[] }>)[0].messages;
};

const OUR_RULES = new Set(['no-restricted-syntax', 'no-restricted-globals', 'no-restricted-imports']);

/** One fixture per line: [line source, flagged?]. */
const FIXTURES: Array<[string, boolean]> = [
  ["import { Link, NavLink } from 'react-router-dom';", false],
  ['import React, { cloneElement, createElement } from "react";', false],
  ['declare const target: string, props: { to: string }, el: HTMLElement;', false],
  // Allowed: a literal target, even next to an arrow function
  ['export const ok = <NavLink to="/plugins/nokaru-admin" style={(a: { isActive: boolean }) => ({ fontWeight: a.isActive ? 700 : 400 })}>x</NavLink>;', false],
  ['export const okA = <a href="https://nokaru.app">x</a>;', false],
  // The case the regex missed: an arrow function's `>` before `to={…}`
  ['export const arrow = <NavLink style={(a: { isActive: boolean }) => ({ fontWeight: a.isActive ? 700 : 400 })} to={target}>x</NavLink>;', true],
  ['export const expr = <Link to={target}>x</Link>;', true],
  ["export const literalInBraces = <Link to={'/plugins/nokaru-admin'}>x</Link>;", true],
  ['export const tmpl = <Link to={`/plugins/${target}`}>x</Link>;', true],
  ['export const hrefExpr = <a href={target}>x</a>;', true],
  ['export const spread = <Link {...props}>x</Link>;', true],
  ['export const html = <div dangerouslySetInnerHTML={{ __html: target }} />;', true],
  ['export const inner = () => { el.innerHTML = target; };', true],
  ['export const made = createElement(Link, { to: target });', true],
  ["export const nav = () => { location.assign('/x'); };", true],
  // Security on #191: cloneElement, member and bare
  ['export const cloned = React.cloneElement(<Link to="/x">x</Link>, { to: target });', true],
  ['export const clonedBare = cloneElement(<Link to="/x">x</Link>, { to: target });', true],
  // Every attribute that loads or navigates to a URL
  ['export const img = <img src={target} />;', true],
  ['export const frame = <iframe srcDoc={target} />;', true],
  ['export const form = <form action={target} />;', true],
  ['export const button = <button formAction={target} />;', true],
  ['export const object = <object data={target} />;', true],
  ['export const video = <video poster={target} />;', true],
  ['export const use = <svg><use xlinkHref={target} /></svg>;', true],
  ['export const useNs = <svg><use xlink:href={target} /></svg>;', true],
  ['export const imgOk = <img src="/logo.png" alt="" />;', false],
  // Computed HTML sinks
  ["export const innerC = () => { el['innerHTML'] = target; };", true],
  ["export const outerC = () => { el['outerHTML'] = target; };", true],
  ["export const adjC = () => { el['insertAdjacentHTML']('beforeend', target); };", true],
  ['export const innerT = () => { el[`innerHTML`] = target; };', true],
  // Security's residuals: an object key, and Reflect
  ['export const assigned = () => Object.assign(el, { innerHTML: target });', true],
  ['export const assignedShort = (innerHTML: string) => Object.assign(el, { innerHTML });', true],
  ["export const assignedQuoted = () => Object.assign(el, { 'outerHTML': target });", true],
  ["export const reflected = () => Reflect.set(el, 'inner' + 'HTML', target);", true],
  ['export const plainObject = { title: target };', false],
  // Browser globals
  ["export const doc = () => document.title;", true],
  ["export const opened = () => open('/x');", true],
  ['export const gt = () => globalThis.name;', true],
  ['export const slf = () => self.name;', true],
  ['export const tp = () => top?.name;', true],
  ['export const prt = () => parent.name;', true],
  ['export const frm = () => frames.length;', true],
  // The JSX runtime by hand
  ["import { jsx } from 'react/jsx-runtime';", true],
  ["import { jsxDEV } from 'react/jsx-dev-runtime';", true],
  ['export const viaRuntime = [jsx, jsxDEV];', false],
];

it('the ESLint rules catch every way of building a link or HTML from data, and allow literals', () => {
  const source = FIXTURES.map(([line]) => line).join('\n');
  const messages = lint(source, 'src/plugins/nokaru-admin/admin/src/__lint_fixture__.tsx');
  const flagged = new Set(messages.filter((m) => OUR_RULES.has(m.ruleId ?? '')).map((m) => m.line));
  const expected = new Set(FIXTURES.flatMap(([, bad], i) => (bad ? [i + 1] : [])));
  expect([...flagged].sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
  // Nothing else went wrong (a parse error would hide every rule)
  expect(messages.filter((m) => m.ruleId === null)).toEqual([]);
});

it.each([
  ['.jsx', 'export const a = <Link to={target}>x</Link>;'],
  ['.js', 'export const a = <a href={target}>x</a>;'],
  ['.js', 'export const b = () => document.title;'],
])('a %s file in the admin UI is parsed as JSX and held to the same rules', (ext, line) => {
  const messages = lint(`${line}\n`, `src/plugins/nokaru-admin/admin/src/__lint_fixture__${ext}`);
  expect(messages.filter((m) => m.ruleId === null)).toEqual([]);
  expect(messages.filter((m) => OUR_RULES.has(m.ruleId ?? '')).map((m) => m.line)).toEqual([1]);
});

it('the same fixture outside the admin UI is not held to these rules (they are scoped)', () => {
  const messages = lint(FIXTURES[5][0], 'src/api/__lint_fixture__.tsx');
  expect(messages.filter((m) => m.ruleId === 'no-restricted-syntax')).toEqual([]);
});

it('every real admin source passes the admin UI rules (one ESLint run over them all)', () => {
  const sources = files(ADMIN);
  expect(sources.length).toBeGreaterThan(5);
  const run = spawnSync(ESLINT, ['--format', 'json', ...sources], { cwd: SERVER, encoding: 'utf8' });
  if (run.status !== 0 && run.status !== 1) throw new Error(`eslint failed (${run.status}): ${run.stderr}`);
  const results = JSON.parse(run.stdout) as Array<{ filePath: string; messages: Message[] }>;
  expect(results.map((f) => f.filePath).sort()).toEqual([...sources].sort());
  const problems = results.flatMap((f) => f.messages.map((m) => `${path.relative(ADMIN, f.filePath)}:${m.line}: ${m.ruleId} ${m.message}`));
  expect(problems).toEqual([]);
});
