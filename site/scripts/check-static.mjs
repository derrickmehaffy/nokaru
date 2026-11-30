// Fails the build if a page in dist/ could run code or load anything from another origin.
// The API trusts https://nokaru.app as an origin, so the site must stay static. Run after `astro build`.
//
// Every page must:
// - carry the Content-Security-Policy meta from Base.astro;
// - ship no <script>, no inline <style> and no style="" attribute (the CSP would block them anyway);
// - load everything (src, srcset, poster, data, <link href>, CSS url() and @import) from this site.
// Plain <a href> links to other sites are fine: following a link loads nothing into the page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://nokaru.app';
const CSP =
  "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const files = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });

// Same origin: a path ("/x", "x", "./x", "#x") or an absolute URL on this site. "//host" is another origin.
const sameOrigin = (url) => {
  const u = url.trim();
  if (u === '' || u.startsWith('#')) return true;
  if (u.startsWith('//')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u === SITE || u.startsWith(`${SITE}/`);
  return true;
};

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4]) : undefined;
};

const problems = [];
const all = files(dist);
const pages = all.filter((f) => f.endsWith('.html'));
if (pages.length === 0) problems.push('no HTML pages in dist/: run astro build first');

for (const file of pages) {
  const rel = path.relative(dist, file);
  const html = fs.readFileSync(file, 'utf8');
  const bad = (msg) => problems.push(`${rel}: ${msg}`);

  const csp = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((m) => m[0])
    .find((t) => /http-equiv\s*=\s*["']?content-security-policy/i.test(t));
  if (!csp) bad('no Content-Security-Policy meta');
  else if (attr(csp, 'content') !== CSP) bad(`unexpected Content-Security-Policy: ${attr(csp, 'content')}`);

  if (/<script\b/i.test(html)) bad('ships a <script>');
  if (/<style\b/i.test(html)) bad('ships an inline <style> (set build.inlineStylesheets to "never")');
  if (/\son[a-z]+\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, '').replace(/>[^<]*</g, '><')))
    bad('has an inline event handler (on…=)');

  for (const [tag] of html.matchAll(/<[a-z][a-z0-9-]*\b[^>]*>/gi)) {
    const name = tag.match(/^<([a-z0-9-]+)/i)[1].toLowerCase();
    if (attr(tag, 'style') !== undefined) bad(`style="" attribute on <${name}>`);
    for (const a of ['src', 'poster', 'data', 'action', 'formaction', 'background']) {
      const v = attr(tag, a);
      if (v !== undefined && !sameOrigin(v)) bad(`<${name} ${a}="${v}"> loads from another origin`);
    }
    const srcset = attr(tag, 'srcset');
    if (srcset)
      for (const part of srcset.split(','))
        if (!sameOrigin(part.trim().split(/\s+/)[0])) bad(`<${name} srcset> loads from another origin`);
    const href = attr(tag, 'href');
    if (href === undefined) continue;
    if (/^\s*(javascript|data|vbscript):/i.test(href)) bad(`<${name} href="${href.slice(0, 40)}">`);
    else if (name === 'a') continue; // a plain link
    else if (name === 'link' && /^canonical$/i.test(attr(tag, 'rel') ?? '') && sameOrigin(href)) continue;
    else if (!sameOrigin(href)) bad(`<${name} href="${href}"> loads from another origin`);
  }
}

for (const file of all.filter((f) => f.endsWith('.css'))) {
  const rel = path.relative(dist, file);
  const css = fs.readFileSync(file, 'utf8');
  for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi))
    if (!sameOrigin(m[2])) problems.push(`${rel}: url(${m[2]}) loads from another origin`);
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)/gi))
    if (!sameOrigin(m[1])) problems.push(`${rel}: @import ${m[1]} loads from another origin`);
}

if (problems.length) {
  console.error(`check-static: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`check-static: ${pages.length} pages are static and load only from ${SITE}`);
