// Screenshots of every page at phone, tablet and desktop widths, plus an axe check of each.
// Usage: npm run dev (port 5181) in one terminal, then: npm run screenshots
// Needs a local Chrome or Chromium; set CHROME=/path/to/chrome if it isn't at /usr/bin/google-chrome.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'screenshots');
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5181';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('screenshots only run against a local dev server');
const axeSrc = fs.readFileSync(path.join(here, '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

const WIDTHS = [
  { name: 'mobile', width: 390, height: 844, mobile: true },
  { name: 'tablet', width: 820, height: 1180, mobile: true },
  { name: 'desktop', width: 1440, height: 900, mobile: false },
];
const PAGES = [
  { name: 'today', path: '/' },
  { name: 'food', path: '/food' },
  { name: 'food-day', path: '/food/{yesterday}' },
  { name: 'progress', path: '/progress' },
  { name: 'gym', path: '/gym' },
  { name: 'gym-session', path: '/gym/{lastSession}' },
  { name: 'plan', path: '/plan' },
  { name: 'settings', path: '/settings' },
  { name: 'today-light', path: '/?theme=light' },
  { name: 'progress-light', path: '/progress?theme=light' },
];
const only = process.argv[2]?.split(',');

fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const problems = [];
try {
  for (const w of WIDTHS) {
    const page = await browser.newPage();
    await page.setViewport({ width: w.width, height: w.height, deviceScaleFactor: 1, isMobile: w.mobile, hasTouch: w.mobile });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    // Resolve the dynamic paths from the app itself.
    await page.goto(`${base}/gym`, { waitUntil: 'networkidle0' });
    const lastSession = await page.$eval('table.data tbody tr a', (a) => a.getAttribute('href').split('/').pop());
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    for (const p of PAGES) {
      if (only && !only.includes(p.name)) continue;
      const url = base + p.path.replace('{yesterday}', yesterday).replace('{lastSession}', lastSession);
      await page.goto(url, { waitUntil: 'networkidle0' });
      await page.evaluate(() => document.fonts.ready);
      await new Promise((r) => setTimeout(r, 150));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${w.name} ${p.name}: page is ${overflow}px wider than the viewport`);
      await page.screenshot({ path: path.join(out, `${w.name}-${p.name}.png`), fullPage: true });
      await page.addScriptTag({ content: axeSrc });
      const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map((x) => `${x.id} (${x.nodes.length})`));
      if (v.length) problems.push(`${w.name} ${p.name}: axe ${v.join(', ')}`);
    }
    if (errors.length) problems.push(`${w.name}: console ${[...new Set(errors)].join(' | ')}`);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(problems.length ? problems.join('\n') : 'No overflow, console errors or axe violations.');
console.log(`Screenshots in ${path.relative(process.cwd(), out) || '.'}`);
