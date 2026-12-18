// Security checks for the web app (Security review, 2026-12-17), on the source and, if given, a built
// app folder:
//
//   node scripts/check-bundle.mjs                      (source only)
//   node scripts/check-bundle.mjs <built app dir> [<API origin>]
//     (source and the built bundle; with an API origin, the bundle is checked as a hosted build:
//      cookie session only, with no token code at all)
//
// Source (src/**/*.ts, *.tsx), a lint for what Security asked for:
// - no dangerouslySetInnerHTML, no innerHTML/outerHTML writes, no document.write;
// - no navigation to a computed URL: location.href/assign/replace, window.open, or <a href>/<img src>
//   whose value isn't a fixed same-origin path. A line can opt out only with a
//   `// safe-url: <reason>` comment on the same line, for review;
// - credentials: 'include' only in src/data/api.ts (the API client, to the configured API origin);
//   no localStorage for the session token, no service worker, no eval.
// Bundle (the built folder):
// - index.html: the CSP meta is the first element in <head>, with the directives Security listed;
//   referrer no-referrer; noindex;
// - no service-worker registration, no 'unsafe-eval' or 'unsafe-inline' in script-src, nothing
//   that looks like a secret, and no credentials: "include".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '..', 'src');
const built = process.argv[2] ? path.resolve(process.argv[2]) : null;
const hostedApi = process.argv[3] ?? null;
if (hostedApi && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(hostedApi)) throw new Error(`not an https origin: ${hostedApi}`);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const problems = [];

const RULES = [
  [/dangerouslySetInnerHTML/, 'dangerouslySetInnerHTML'],
  [/\.(inner|outer)HTML\s*=/, 'innerHTML/outerHTML write'],
  [/document\.write\s*\(/, 'document.write'],
  [/\blocation\.(href\s*=|assign\s*\(|replace\s*\()/, 'navigation to a computed URL (location)'],
  [/window\.open\s*\(/, 'window.open'],
  [/serviceWorker/, 'service worker'],
  [/\beval\s*\(|new Function\s*\(/, 'eval / new Function'],
  [/localStorage\.(setItem|getItem)\([^)]*token/i, 'token in localStorage'],
  // Secure-context only: undefined on the http LAN preview. Use uuid() from data/store.tsx.
  [/crypto\.randomUUID\s*\(/, 'crypto.randomUUID (use uuid() from data/store)'],
];
// href/src set from an expression: allowed only for a fixed same-origin path or a hash link.
const URL_ATTR = /\b(href|src)=\{([^}]*)\}/g;
const SAFE_URL = /^\s*(['"`])(\/|#|\.\/)[^'"`$]*\1\s*$/;

for (const f of walk(src).filter((p) => /\.(ts|tsx)$/.test(p))) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/\/\/\s*safe-url:/.test(line)) return;
    const where = `${path.relative(path.resolve(here, '..'), f)}:${i + 1}`;
    for (const [re, what] of RULES) {
      if (what.startsWith('crypto.randomUUID') && path.relative(src, f) === path.join('data', 'store.tsx')) continue;
      if (re.test(line) && !/^\s*(\*|\/\/)/.test(line)) problems.push(`${where}: ${what}`);
    }
    if (/credentials:\s*['"]include['"]/.test(line) && !/^\s*(\*|\/\/)/.test(line) && path.relative(src, f) !== path.join('data', 'api.ts')) problems.push(`${where}: credentials: 'include' outside the API client`);
    for (const m of line.matchAll(URL_ATTR)) if (!SAFE_URL.test(m[2])) problems.push(`${where}: ${m[1]} set from an expression (${m[2].trim().slice(0, 60)})`);
  });
}

if (built) {
  const index = path.join(built, 'index.html');
  const html = fs.readFileSync(index, 'utf8').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? '';
  const first = head.trim().match(/^<[^>]+>/)?.[0] ?? '';
  if (!/http-equiv="Content-Security-Policy"/.test(first)) problems.push(`index.html: the CSP meta isn't the first element in <head> (found ${first.slice(0, 60)})`);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  for (const d of ["script-src 'self'", "worker-src 'none'", "frame-src 'none'", "media-src 'none'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'none'"])
    if (!csp.includes(d)) problems.push(`CSP is missing ${d}`);
  if (hostedApi && !new RegExp(`connect-src ${hostedApi.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(;|$)`).test(csp)) problems.push(`connect-src isn't exactly ${hostedApi}`);
  if (/script-src[^;]*('unsafe-inline'|'unsafe-eval'|data:)/.test(csp)) problems.push('script-src allows unsafe-inline, unsafe-eval or data:');
  if (!/name="referrer" content="no-referrer"/.test(html)) problems.push('index.html has no referrer no-referrer');
  if (!/name="robots" content="noindex"/.test(html)) problems.push('index.html is not noindex');
  if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html)) problems.push('index.html has an inline script');
  for (const f of walk(built).filter((p) => /\.(js|html)$/.test(p))) {
    const t = fs.readFileSync(f, 'utf8');
    const rel = path.relative(built, f);
    if (/serviceWorker\s*\.\s*register|navigator\.serviceWorker/.test(t)) problems.push(`${rel}: service worker`);
    const include = /credentials:\s*["'`]include["'`]/.test(t);
    if (hostedApi) {
      // Hosted: the cookie is the only credential. No token code may survive the build.
      // (sessionStorage itself is allowed: the router keeps scroll positions there. The token's own
      // key, the token header and the Bearer scheme must all be gone.)
      if (/set-auth-token|nokaru\.web\.token|Bearer /.test(t)) problems.push(`${rel}: token-mode code in a hosted build`);
      // The localStorage plans mock is local-only (PM, 2026-12-17): a hosted build uses the real API.
      if (/nokaru\.web\.mock/.test(t)) problems.push(`${rel}: the localStorage plans mock is in a hosted build`);
      if (include && !t.includes(hostedApi)) problems.push(`${rel}: credentials include in a chunk that isn't the API client for ${hostedApi}`);
    } else if (include) problems.push(`${rel}: credentials include in a local (token-mode) build`);
    if (/(sk-ant-|sk_live_|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|xox[bpa]-)/.test(t)) problems.push(`${rel}: possible secret`);
  }
}

console.log(problems.length ? `check-bundle FAILED (${problems.length}):\n${problems.join('\n')}` : `check-bundle OK: source${built ? ' and bundle' : ''} clean`);
process.exit(problems.length ? 1 : 0);
