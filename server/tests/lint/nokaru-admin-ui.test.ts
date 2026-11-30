/**
 * The Nokaru admin UI (src/plugins/nokaru-admin/admin): security's rules for it, checked on the
 * source. User data is rendered as React text only: no dangerouslySetInnerHTML, no innerHTML, and
 * no link built from data (no href, and no `to=` on any *Link, with an expression).
 */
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

it.each(files(ADMIN).map((f) => [path.relative(ADMIN, f), f]))('%s renders text only, and builds no link from data', (_name, file) => {
  const src = fs.readFileSync(file, 'utf8');
  expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML/);
  expect(src).not.toMatch(/\bhref=\{/);
  // Any router link (Link, NavLink, ...): its `to` is a literal string, never an expression
  expect(src).not.toMatch(/<\w*Link\b[^>]*\bto=\{/);
});
