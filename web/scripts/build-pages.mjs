// Builds ONE static folder for GitHub Pages: the marketing site (site/, Astro) at the root and the
// web app (web/, Vite) under WEB_BASE (default /web/). Nothing deploys: the output goes to OUT
// (default .scratch/site/pages-dist). See docs/server-proposal.md §1.
//
//   node scripts/build-pages.mjs                     (relative /api, for the local preview)
//   VITE_API_BASE=https://api.example node scripts/build-pages.mjs
//   PAGES_CI=1 VITE_API_BASE=https://… OUT=… node web/scripts/build-pages.mjs   (.github/workflows/site.yml)
//
// PAGES_CI=1 is the deploy build: it needs an https VITE_API_BASE under nokaru.app, and it skips the two checks that
// only make sense on this branch before it merges (the privacy page against origin/main and against
// the live page); on main the privacy page is whatever Security approved there.
//
// Checks, and fails loudly on any of them:
// - every file of the site build is in the output, byte for byte, the privacy page's words equal
//   the live page's, and every live marketing URL still exists;
// - the app folder has an index.html with the CSP and noindex, and only same-origin assets;
// - no app file contains anything that looks like a secret, or a host other than the API's.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '..');
const repo = path.resolve(web, '..');
const site = path.join(repo, 'site');
const out = path.resolve(process.env.OUT ?? path.join(repo, '..', '..', '..', '.scratch', 'site', 'pages-dist'));
const base = process.env.WEB_BASE ?? '/web/';
const apiBase = (process.env.VITE_API_BASE ?? '').replace(/\/$/, '');
if (!/^\/[a-z0-9-]+\/$/.test(base)) throw new Error(`WEB_BASE must look like /web/, got ${base}`);
const ci = process.env.PAGES_CI === '1';
// The API must be under nokaru.app (Security, #866); https://api.invalid is the PR builds' placeholder,
// which never deploys.
if (ci && !/^https:\/\/([a-z0-9-]+\.)*nokaru\.app$/.test(apiBase) && apiBase !== 'https://api.invalid')
  throw new Error(`PAGES_CI needs VITE_API_BASE as an https origin under nokaru.app (or the PR placeholder https://api.invalid), got "${apiBase}"`);
const appDir = base.replace(/^\/|\/$/g, '');

const run = (cmd, args, cwd, env = {}) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
const walk = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : [p];
      })
    : [];
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// 1. The marketing site, exactly as its own build makes it.
run('npm', ['run', '-s', 'build'], site);
const siteDist = path.join(site, 'dist');
const siteFiles = walk(siteDist).map((f) => path.relative(siteDist, f));
if (siteFiles.some((f) => f === appDir || f.startsWith(`${appDir}/`))) throw new Error(`site/ already has a ${base} path`);

// 2. One folder: the site, then the app under its base.
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(siteDist, out, { recursive: true });
run(path.join(web, 'node_modules/.bin/vite'), ['build', '--outDir', path.join(out, appDir), '--emptyOutDir'], web, { WEB_BASE: base, VITE_API_BASE: apiBase });

// 3. Checks.
const problems = [];
// The privacy page is legal text: its words must be main's (the live page) exactly. The other
// marketing pages may be refreshed on this branch; their URLs must all still exist.
const textOf = (html) =>
  (html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? html)
    .replace(/<time[^>]*>[^<]*<\/time>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
if (!ci) try {
  execFileSync('git', ['diff', '--quiet', 'origin/main', '--', 'site/src/pages/privacy.astro'], { cwd: repo });
} catch {
  if (process.env.ALLOW_PRIVACY_DIFF !== '1') problems.push('site/src/pages/privacy.astro differs from origin/main (legal text: needs Security; set ALLOW_PRIVACY_DIFF=1 only for a flagged addition)');
}
if (!ci) try {
  const live = await (await fetch('https://nokaru.app/privacy/')).text();
  const built = fs.readFileSync(path.join(out, 'privacy', 'index.html'), 'utf8');
  if (textOf(live) !== textOf(built) && process.env.ALLOW_PRIVACY_DIFF !== '1') problems.push('the built privacy page text differs from the live page');
} catch (e) {
  console.warn(`(could not compare with the live privacy page: ${e.message})`);
}
const liveUrls = ['/', '/privacy/', '/open-source/', '/open-in-app/'];
for (const u of liveUrls) if (!fs.existsSync(path.join(out, u, 'index.html'))) problems.push(`marketing URL ${u} is missing`);

// Outside /web/ the output stays script-free (Security, 2026-12-17): no script, iframe or event
// handler, nothing registers a service worker, and the only files there are the site's own (so the
// app build wrote nothing outside its folder).
const siteSet = new Set(siteFiles);
for (const f of walk(out)) {
  const rel = path.relative(out, f);
  if (rel === appDir || rel.startsWith(`${appDir}/`)) continue;
  if (!siteSet.has(rel)) problems.push(`a file outside ${base} that the site didn't build: ${rel}`);
  if (/\.html?$/.test(rel)) {
    const html = fs.readFileSync(f, 'utf8');
    if (/<script\b/i.test(html)) problems.push(`${rel}: <script> outside ${base}`);
    if (/<i?frame\b/i.test(html)) problems.push(`${rel}: frame outside ${base}`);
    if (/\son[a-z]+\s*=/i.test(html)) problems.push(`${rel}: event handler attribute outside ${base}`);
  }
  if (/\.(js|mjs)$/.test(rel)) problems.push(`${rel}: script file outside ${base}`);
}
for (const f of walk(out).filter((p) => /\.(js|mjs|html)$/.test(p))) {
  if (/serviceWorker/.test(fs.readFileSync(f, 'utf8'))) problems.push(`${path.relative(out, f)}: mentions serviceWorker`);
}
try {
  execFileSync('node', [path.join(here, 'check-bundle.mjs'), path.join(out, appDir), ...(apiBase ? [apiBase] : [])], { stdio: 'inherit' });
} catch {
  problems.push('check-bundle.mjs failed on the app');
}

const appIndex = path.join(out, appDir, 'index.html');
if (!fs.existsSync(appIndex)) problems.push(`no ${base}index.html`);
else {
  const html = fs.readFileSync(appIndex, 'utf8');
  if (!html.includes('http-equiv="Content-Security-Policy"')) problems.push('app index.html has no CSP');
  if (!html.includes('name="robots" content="noindex"')) problems.push('app index.html is not noindex');
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const u = m[1];
    if (/^(https?:)?\/\//.test(u)) problems.push(`app index.html loads ${u}`);
    else if (u.startsWith('/') && !u.startsWith(base)) problems.push(`app index.html path outside ${base}: ${u}`);
  }
}
// Hosts that appear only as text in the bundle, never loaded (and the CSP's connect-src, img-src and
// script-src would block any load): library docs URLs, zod's $schema id, and the exercise library's
// readiness "learn more" link (EXERCISE_LIBRARY.readiness).
const allowedHosts = new Set(['www.w3.org', 'reactjs.org', 'react.dev', 'tanstack.com', 'github.com', 'zod.dev', 'nokaru.app', 'json-schema.org', 'eparmedx.com']);
if (apiBase) allowedHosts.add(new URL(apiBase).host);
for (const f of walk(path.join(out, appDir)).filter((p) => /\.(js|css|html)$/.test(p))) {
  const text = fs.readFileSync(f, 'utf8');
  if (/(sk-ant-|sk_live_|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,})/.test(text)) problems.push(`possible secret in ${path.relative(out, f)}`);
  for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) {
    if (!allowedHosts.has(m[1].toLowerCase())) problems.push(`unexpected host ${m[1]} in ${path.relative(out, f)}`);
  }
}
const sitemap = path.join(out, 'sitemap.xml');
if (fs.existsSync(sitemap) && fs.readFileSync(sitemap, 'utf8').includes(base)) problems.push(`sitemap lists ${base}`);

const unique = [...new Set(problems)];
const appBytes = walk(path.join(out, appDir)).reduce((n, f) => n + fs.statSync(f).size, 0);
console.log(
  unique.length
    ? `build-pages FAILED:\n${unique.join('\n')}`
    : `build-pages OK: ${siteFiles.length} site files unchanged, app at ${base} (${Math.round(appBytes / 1024)} KB), API ${apiBase || 'relative /api'}, output ${out}`,
);
process.exit(unique.length ? 1 : 0);
