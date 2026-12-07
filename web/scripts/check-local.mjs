// End-to-end check of local-server mode: signs in through Settings with the seeded @example.test
// account, then walks every page by in-app navigation (a reload would drop the in-memory session),
// saving screenshots as screenshots/local-<width>-<page>.png and reporting errors.
//
//   NOKARU_LOCAL_STRAPI=http://127.0.0.1:1347 npm run dev     (in one terminal)
//   SEED_EMAIL=… SEED_PASSWORD=… node scripts/check-local.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'screenshots');
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5181';
const { SEED_EMAIL: email, SEED_PASSWORD: password } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('local dev server only');
if (!email?.endsWith('@example.test') || !password) throw new Error('SEED_EMAIL (@example.test) and SEED_PASSWORD are needed');

const WIDTHS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
];
const problems = [];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  for (const w of WIDTHS) {
    const page = await browser.newPage();
    await page.setViewport({ width: w.width, height: w.height, isMobile: w.mobile, hasTouch: w.mobile });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('response', (r) => r.url().includes('/api/') && r.status() >= 400 && errors.push(`${r.status()} ${new URL(r.url()).pathname}`));

    await page.goto(`${base}/settings`, { waitUntil: 'networkidle0' });
    await page.type('#email', email);
    await page.type('#password', password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => document.body.innerText.includes('Signed in to your local server') || document.querySelector('[role="alert"]'), { timeout: 60_000 });
    const alert = await page.$eval('[role="alert"]', (e) => e.textContent).catch(() => null);
    if (alert) {
      problems.push(`${w.name}: sign-in failed: ${alert}`);
      await page.close();
      continue;
    }
    const shoot = async (name) => {
      await new Promise((r) => setTimeout(r, 300));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${w.name} ${name}: ${overflow}px overflow`);
      await page.screenshot({ path: path.join(out, `local-${w.name}-${name}.png`), fullPage: true });
    };
    const go = async (href) => {
      await page.evaluate((h) => document.querySelector(`a[href="${h}"]`).click(), href);
      await page.waitForNetworkIdle({ idleTime: 200 });
    };
    for (const [href, name] of [['/', 'today'], ['/food', 'food'], ['/progress', 'progress'], ['/gym', 'gym']]) {
      await go(href);
      await shoot(name);
    }
    // A session review, by the first link in the sessions table.
    const first = await page.$eval('table.data tbody a', (a) => a.getAttribute('href')).catch(() => null);
    if (first) {
      await go(first);
      await shoot('gym-session');
    } else problems.push(`${w.name}: no gym sessions listed`);
    const shown = await page.evaluate(() => document.querySelector('.origin-badge')?.textContent);
    if (shown !== 'Local server') problems.push(`${w.name}: badge says ${shown}`);
    if (errors.length) problems.push(`${w.name}: ${[...new Set(errors)].join(' | ')}`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(problems.length ? problems.join('\n') : 'Local-server mode: signed in, every page rendered, no errors or overflow.');
