#!/usr/bin/env node
/**
 * QA seeds: put a test account on a LOCAL server into a known state, so a device pass starts in
 * seconds (docs/superpowers/qa-playbook.md, device section). Node 22, built-ins only.
 *
 *   QA_SEED_EMAIL=you@example.test QA_SEED_PASSWORD=… node app/scripts/qa-seed/seed.mjs <scenario…>
 *
 * Scenarios (each adds rows for "today" in the profile's zone, or QA_SEED_DATE=YYYY-MM-DD; run
 * several at once, or `all`):
 *   gym       a gym session in progress (endedAt null) with three done sets carrying doneAt,
 *             plus a finished one from earlier today with doneAt sets and a timed finisher
 *   meals     a label meal (exact numbers), a photo meal (with a thumbnail), a failed estimate
 *             (AI_FAKE's `[fake:fail]` marker) and a leftover (expires in 72 h); needs AI_FAKE=1
 *   water     a 2,500 ml daily goal and three drinks (250, 500, 330 ml)
 *   recipes   three favorite recipes and one hidden one (needs the seeded recipe library)
 *   workouts  an ad-hoc run timed in Nokaru, and a walk imported from Health Connect ("from Zepp")
 *   tz-split  the profile in QA_SEED_PROFILE_TZ (default America/Chicago) and a meal, a drink and a
 *             walk logged late in America/Los_Angeles, after midnight in the profile's zone.
 *             It leaves the profile in that zone: set it back in the app's Settings afterwards
 *   all       every scenario above except tz-split (which changes the profile's zone)
 *
 * Guards (never production): QA_SEED_URL (default http://127.0.0.1:1337, as smoke.sh) must be localhost,
 * 127.0.0.1, [::1], 10.0.2.2, *.localhost or *.test; the account must be @example.test and an
 * onboarded Member. Every row has a fresh clientId, so a re-run adds rows rather than editing.
 * QA_SEED_ORIGIN: the Origin sign-in sends (default the URL with localhost for 127.0.0.1, which
 * matches a local server's PUBLIC_URL). Optional: QA_SEED_RELAUNCH=1 force-stops and relaunches app.nokaru.qa on the QA emulator
 * (through app/scripts/adb-emu.sh, ADB_EMU_SERIAL) so it pulls the new rows at once.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCENARIOS = ['gym', 'meals', 'water', 'recipes', 'workouts', 'tz-split'];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|10\.0\.2\.2)$|\.(localhost|test)$/;
/** A 64 × 64 JPEG (291 bytes), made with sharp: the server re-encodes it like any photo. */
const TINY_JPEG =
  '/9j/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwCMtAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/Z';

const die = (msg) => {
  console.error(`qa-seed: ${msg}`);
  process.exit(2);
};

// ── Guards ─────────────────────────────────────────────────────────────────────────────────────
const base = (process.env.QA_SEED_URL ?? 'http://127.0.0.1:1337').replace(/\/+$/, '');
let host;
try {
  host = new URL(base).hostname;
} catch {
  die(`QA_SEED_URL isn't a URL: ${base}`);
}
if (!LOCAL_HOST.test(host)) die(`refusing ${host}: local servers only (localhost, 127.0.0.1, [::1], 10.0.2.2, *.localhost, *.test)`);
const email = process.env.QA_SEED_EMAIL ?? '';
const password = process.env.QA_SEED_PASSWORD ?? '';
if (!/^[^@\s]+@example\.test$/i.test(email)) die('QA_SEED_EMAIL must be an @example.test test account');
if (!password) die('QA_SEED_PASSWORD is required');

const args = process.argv.slice(2);
const wanted = args.includes('all') ? SCENARIOS.filter((s) => s !== 'tz-split') : args;
if (wanted.length === 0 || wanted.some((s) => !SCENARIOS.includes(s))) {
  die(`usage: seed.mjs <${[...SCENARIOS, 'all'].join('|')}>… (tz-split leaves the profile in another zone) (got: ${args.join(' ') || 'nothing'})`);
}

// ── HTTP ───────────────────────────────────────────────────────────────────────────────────────
let token = '';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!res.ok) die(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return { res, json };
}
const create = (type, data) => call('POST', `/api/${type}`, { data: { clientId: randomUUID(), ...data } }).then((r) => r.json.data);

// ── Dates ──────────────────────────────────────────────────────────────────────────────────────
/** The calendar date of `d` in `tz`. */
const dateIn = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
/** The UTC offset of `tz` at `d`, in minutes. */
function offsetMin(d, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - d.getTime()) / 60_000);
}
/** `localDate` at `hh:mm` in `tz`, as an instant (ms). */
function at(localDate, hhmm, tz) {
  const [y, m, d] = localDate.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  return guess - offsetMin(new Date(guess), tz) * 60_000;
}
/** ISO with the zone's offset, as the app sends (e.g. 2026-12-01T09:41:00.000-08:00). */
function iso(ms, tz) {
  const off = offsetMin(new Date(ms), tz);
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  const local = new Date(ms + off * 60_000).toISOString().slice(0, 23);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}
const addDays = (localDate, n) => new Date(Date.parse(`${localDate}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ── Scenarios ──────────────────────────────────────────────────────────────────────────────────
const done = [];

async function gym(day, tz) {
  const set = (exerciseId, setIndex, weight, doneMs) => ({
    exerciseId, swapId: null, setIndex, warmup: false, weight, unit: 'lb', reps: 10,
    done: doneMs != null, doneAt: doneMs != null ? iso(doneMs, tz) : null, hr: null,
  });
  const nowMs = Date.now();
  // Finished earlier today: 07:00–07:45, three done sets and a timed 10-minute finisher
  const s0 = at(day, '07:00', tz);
  await create('workout-sessions', {
    localDate: day, startedAt: iso(s0, tz), endedAt: iso(s0 + 45 * 60_000, tz),
    sequenceNo: 90_000 + Math.floor(Math.random() * 9_000), planWeek: 1, gymId: null, notes: null, slots: null, somethingHurt: null, enrichment: null,
    sets: [set('leg-press', 0, 90, s0 + 8 * 60_000), set('leg-press', 1, 90, s0 + 11 * 60_000), set('chest-press', 0, 50, s0 + 18 * 60_000)],
    cardio: [{ kind: 'finisher', minutes: 10, inclinePct: 5, speed: 3, startedAt: iso(s0 + 33 * 60_000, tz), enrichment: null }],
  });
  // In progress: started 25 minutes ago, three sets ticked done (doneAt), two still to do
  const s1 = nowMs - 25 * 60_000;
  await create('workout-sessions', {
    localDate: dateIn(new Date(s1), tz), startedAt: iso(s1, tz), endedAt: null,
    sequenceNo: 90_000 + Math.floor(Math.random() * 9_000), planWeek: 1, gymId: null, notes: null, slots: null, somethingHurt: null, enrichment: null,
    sets: [set('seated-row', 0, 70, s1 + 6 * 60_000), set('seated-row', 1, 70, s1 + 9 * 60_000), set('lat-pulldown', 0, 60, s1 + 15 * 60_000), set('lat-pulldown', 1, 60, null), set('shoulder-press', 0, 40, null)],
    cardio: [],
  });
  done.push('gym: a finished session (07:00, 3 done sets with doneAt, a timed finisher) and one in progress (3 of 5 sets done)');
}

async function meals(day, tz) {
  const label = { servingSize: '1 bar (40 g)', kcalPerServing: 200, proteinPerServing: 10, servingsEaten: 1.5, nutrients: { fatG: 12, carbsG: 18, sodiumMg: 95 } };
  await create('meal-entries', {
    eatenAt: iso(at(day, '08:15', tz), tz), localDate: day, slot: 'breakfast', description: 'QA seed: nut bar (label)',
    calories: null, proteinG: null, source: 'label', recipe: null, savedMeal: null, servings: 1, label,
  });
  // A photo meal (AI_FAKE's canned estimate, +20 % note, a 512 px thumbnail)
  const form = new FormData();
  form.set('mode', 'meal');
  form.set('data', JSON.stringify({
    clientId: randomUUID(), eatenAt: iso(at(day, '12:30', tz), tz), localDate: day, slot: 'lunch', description: 'QA seed: photo lunch',
    calories: null, proteinG: null, source: 'photo', recipe: null, savedMeal: null, servings: 1, label: null,
  }));
  form.set('image', new Blob([Buffer.from(TINY_JPEG, 'base64')], { type: 'image/jpeg' }), 'seed.jpg');
  const photo = (await call('POST', '/api/meal-entries/photo', form)).json?.data?.estimateStatus;
  // A failed estimate: AI_FAKE's text estimator fails on the marker (server/src/services/estimator/fake.ts)
  const failedRow = await create('meal-entries', {
    eatenAt: iso(at(day, '18:45', tz), tz), localDate: day, slot: 'dinner', description: 'QA seed: mystery stew [fake:fail]',
    calories: null, proteinG: null, source: 'ai', recipe: null, savedMeal: null, servings: 1, label: null,
  });
  const failed = failedRow?.estimateStatus;
  if (failed !== 'failed') console.warn(`qa-seed: the failed-estimate meal came back ${failed} (is the server running with AI_FAKE=1, from a build with [fake:fail]?)`);
  await create('saved-meals', {
    name: 'QA seed: leftover chili', description: 'Half a pot of chili', calories: 450, proteinG: 32, kind: 'leftover', expiresAt: null,
    items: [{ name: 'Chili', portion: '1 bowl', calories: 450, proteinG: 32 }],
  });
  done.push(`meals: a label meal (1.5 × 200 kcal), a photo meal (${photo ?? '?'}), a failed estimate (${failed ?? '?'}), a leftover`);
}

async function water(day, tz) {
  await call('PATCH', '/api/me/profile', { data: { waterGoalMl: 2500 } });
  for (const [hhmm, ml] of [['08:30', 250], ['11:00', 500], ['15:45', 330]]) {
    await create('water-entries', { loggedAt: iso(at(day, hhmm, tz), tz), localDate: day, amountMl: ml, source: 'manual', timeZone: tz });
  }
  done.push('water: goal 2,500 ml, three drinks (1,080 ml)');
}

async function recipes() {
  const { json } = await call('GET', '/api/recipes?pagination[pageSize]=100');
  const list = (json?.data ?? []).slice().sort((a, b) => a.title.localeCompare(b.title));
  if (list.length < 4) die('recipes: the server has fewer than 4 recipes (is the recipe seed loaded?)');
  const favorites = list.slice(0, 3).map((r) => r.documentId);
  const hidden = [list[list.length - 1].documentId];
  await call('PATCH', '/api/me/profile', { data: { favoriteRecipes: favorites, hiddenRecipes: hidden } });
  done.push(`recipes: favorites ${list.slice(0, 3).map((r) => r.title).join(', ')}; hidden ${list[list.length - 1].title}`);
}

async function workouts(day, tz) {
  const r0 = at(day, '06:10', tz);
  await create('activity-sessions', {
    localDate: day, type: 'run', startedAt: iso(r0, tz), endedAt: iso(r0 + 34 * 60_000, tz), movingSeconds: 32 * 60, pauses: [{ from: iso(r0 + 15 * 60_000, tz), to: iso(r0 + 17 * 60_000, tz) }],
    distanceM: 4989, feel: 'ok', notes: 'QA seed run', source: 'nokaru', hcRecordId: null, hcOrigin: null, enrichment: null, timeZone: tz,
  });
  const w0 = at(day, '17:30', tz);
  await create('activity-sessions', {
    localDate: day, type: 'walk', startedAt: iso(w0, tz), endedAt: iso(w0 + 25 * 60_000, tz), movingSeconds: 25 * 60, pauses: [],
    distanceM: null, feel: null, notes: null, source: 'health_connect', hcRecordId: `qa-seed-${randomUUID()}`, hcOrigin: 'com.huami.watch.hmwatchmanager',
    enrichment: { avgHr: 104, maxHr: 121, activeKcal: 96, distanceM: 2100, from: ['com.huami.watch.hmwatchmanager'], readAt: iso(w0 + 40 * 60_000, tz) },
    timeZone: tz,
  });
  done.push('workouts: a Nokaru run (06:10, 32 min, 3.10 mi) and an imported Zepp walk (17:30, 25 min, with heart rate)');
}

async function tzSplit(day) {
  const profileTz = process.env.QA_SEED_PROFILE_TZ ?? 'America/Chicago';
  const deviceTz = 'America/Los_Angeles';
  await call('PATCH', '/api/me/profile', { data: { timezone: profileTz } });
  // 22:30–23:30 in Los Angeles on `day` is already the next day in Chicago (UTC-6)
  const d = addDays(day, -1);
  const meal = at(d, '22:30', deviceTz);
  await create('meal-entries', {
    eatenAt: iso(meal, deviceTz), localDate: dateIn(new Date(meal), profileTz), slot: 'snack', description: 'QA seed: late snack (LA)',
    calories: 220, proteinG: 12, source: 'manual', recipe: null, savedMeal: null, servings: 1, label: null,
    items: [{ name: 'Yogurt', portion: '1 cup', calories: 220, proteinG: 12 }],
  });
  const drink = at(d, '23:00', deviceTz);
  await create('water-entries', { loggedAt: iso(drink, deviceTz), localDate: dateIn(new Date(drink), deviceTz), amountMl: 300, source: 'manual', timeZone: deviceTz });
  const walk = at(d, '23:05', deviceTz);
  await create('activity-sessions', {
    localDate: dateIn(new Date(walk), deviceTz), type: 'walk', startedAt: iso(walk, deviceTz), endedAt: iso(walk + 20 * 60_000, deviceTz), movingSeconds: 20 * 60, pauses: [],
    distanceM: null, feel: 'easy', notes: 'QA seed: late walk (LA)', source: 'nokaru', hcRecordId: null, hcOrigin: null, enrichment: null, timeZone: deviceTz,
  });
  done.push(`tz-split: profile in ${profileTz}; a snack, a drink and a walk at 22:30–23:25 ${deviceTz} on ${d} (after midnight in ${profileTz})`);
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────────
// Better Auth wants a trusted Origin on sign-in: the server's PUBLIC_URL, which a local server sets
// to http://localhost:<port> (QA_SEED_ORIGIN overrides it)
const loopback = new URL(base);
if (loopback.hostname === '127.0.0.1' || loopback.hostname === '[::1]') loopback.hostname = 'localhost';
const origin = process.env.QA_SEED_ORIGIN ?? loopback.origin;
const { res } = await call('POST', '/api/auth/sign-in/email', { email, password }, { origin });
token = res.headers.get('set-auth-token') ?? '';
if (!token) die('sign-in returned no token (two-step sign-in on? use an account without it)');
const { json: me } = await call('GET', '/api/me');
if (me?.role !== 'Member') die(`the account is ${me?.role ?? 'unknown'}, not a Member`);
if (!me?.profile) die('the account has no profile yet: onboard it in the app first');
const tz = me.profile.timezone;
const day = process.env.QA_SEED_DATE ?? dateIn(new Date(), tz);
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) die('QA_SEED_DATE must be YYYY-MM-DD');

for (const s of wanted) {
  if (s === 'gym') await gym(day, tz);
  if (s === 'meals') await meals(day, tz);
  if (s === 'water') await water(day, tz);
  if (s === 'recipes') await recipes();
  if (s === 'workouts') await workouts(day, tz);
  if (s === 'tz-split') await tzSplit(day);
}
for (const line of done) console.log(`qa-seed: ${line}`);

if (process.env.QA_SEED_RELAUNCH === '1') {
  const adb = join(dirname(fileURLToPath(import.meta.url)), '..', 'adb-emu.sh');
  execFileSync(adb, ['shell', 'am', 'force-stop', 'app.nokaru.qa'], { stdio: 'inherit' });
  execFileSync(adb, ['shell', 'monkey', '-p', 'app.nokaru.qa', '-c', 'android.intent.category.LAUNCHER', '1'], { stdio: 'ignore' });
  console.log('qa-seed: relaunched app.nokaru.qa on the QA emulator');
}
