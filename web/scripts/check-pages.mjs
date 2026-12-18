// Checks pages of the web app against the running dev server and local Strapi: signs in with the
// seeded @example.test account, opens each route at phone, tablet and desktop widths, and reports
// axe violations, horizontal overflow, console errors and failed /api calls. Saves screenshots to
// $SHOTS (default ../.scratch/site/shots) as <width>-<route>.png.
//
//   SEED_EMAIL=… SEED_PASSWORD=… node scripts/check-pages.mjs / /food /recipes
//   (BASE_URL defaults to http://127.0.0.1:5181; WIDTHS=desktop,mobile to limit.)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5181';
const out = process.env.SHOTS ?? path.resolve(here, '../../../../../.scratch/site/shots');
const { SEED_EMAIL: email, SEED_PASSWORD: password } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|10\.\d+\.\d+\.\d+)(:\d+)?(\/[a-z0-9-]+)?$/.test(base)) throw new Error('local dev server only');
if (!email?.endsWith('@example.test') || !password) throw new Error('SEED_EMAIL (@example.test) and SEED_PASSWORD are needed');
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ['/'];
fs.mkdirSync(out, { recursive: true });

const ALL = {
  desktop: { width: 1440, height: 900, mobile: false },
  tablet: { width: 820, height: 1180, mobile: true },
  mobile: { width: 390, height: 844, mobile: true },
};
const pick = (process.env.WIDTHS ?? 'desktop,tablet,mobile').split(',');
const axeSrc = fs.readFileSync(path.resolve(here, '../node_modules/axe-core/axe.min.js'), 'utf8');
const problems = [];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  for (const name of pick) {
    const w = ALL[name];
    const page = await browser.newPage();
    await page.setViewport({ width: w.width, height: w.height, isMobile: w.mobile, hasTouch: w.mobile });
    let errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('response', (r) => r.url().includes('/api/') && r.status() >= 400 && errors.push(`${r.status()} ${new URL(r.url()).pathname}`));
    await page.goto(base + '/', { waitUntil: 'networkidle0' });
    if (await page.$('input[type="password"]')) {
      await page.type('input[type="email"]', email);
      await page.type('input[type="password"]', password);
      await page.click('button[type="submit"]');
      await page.waitForSelector('nav[aria-label="Main"]', { timeout: 60_000 });
    }
    for (const r of routes) {
      errors = [];
      await page.goto(base + '/#' + r, { waitUntil: 'networkidle0' });
      await page.waitForSelector('nav[aria-label="Main"]', { timeout: 30_000 });
      await new Promise((ok) => setTimeout(ok, 400));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${name} ${r}: ${overflow}px horizontal overflow`);
      await page.evaluate(axeSrc);
      const axe = await page.evaluate(async () => {
        const res = await window.axe.run(document, { resultTypes: ['violations'] });
        return res.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
      });
      axe.forEach((a) => problems.push(`${name} ${r}: axe ${a}`));
      if (errors.length) problems.push(`${name} ${r}: ${[...new Set(errors)].join(' | ')}`);
      const file = `${name}-${r.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'today'}.png`;
      await page.screenshot({ path: path.join(out, file), fullPage: true });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(problems.length ? problems.join('\n') : `OK: ${routes.join(' ')} at ${pick.join(', ')}: no axe violations, overflow or errors. Screenshots in ${out}`);
process.exit(problems.length ? 1 : 0);
