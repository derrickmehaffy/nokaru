// Seeds a LOCAL Nokaru server with one synthetic @example.test account, for trying the web app's
// local-server mode. Never production: it refuses any base URL that isn't localhost and any email
// that isn't @example.test. The password comes from the environment and is never printed.
//
//   SEED_EMAIL=web-tester@example.test SEED_PASSWORD=… node scripts/seed-local.mjs signup
//     → signs up, then follows the verification link the dev server wrote to server/.tmp/emails
//   (cd ../server && npm run user:approve -- web-tester@example.test)   ← makes it a Member
//   SEED_EMAIL=… SEED_PASSWORD=… node scripts/seed-local.mjs data
//     → signs in, saves a profile and ~6 weeks of synthetic meals, weigh-ins, steps, water,
//       a gym and gym sessions, and a day off
//
// BASE_URL defaults to http://127.0.0.1:1347. The figures are made up and deliberately unlike any
// real user's.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:1347';
const EMAIL = (process.env.SEED_EMAIL ?? '').trim().toLowerCase();
const PASSWORD = process.env.SEED_PASSWORD ?? '';
const phase = process.argv[2];

if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error('BASE_URL must be a localhost URL');
if (!/^[a-z0-9._+-]+@example\.test$/.test(EMAIL)) throw new Error('SEED_EMAIL must be an @example.test address');
if (PASSWORD.length < 10) throw new Error('SEED_PASSWORD must be set (10+ characters)');
if (!['signup', 'data'].includes(phase)) throw new Error('usage: seed-local.mjs signup|data');

const uuid = () => crypto.randomUUID();
const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function call(url, init = {}, token) {
  // Node's fetch sends browser-style fetch headers, so Better Auth wants an Origin: send the local
  // server's own (it trusts http://localhost:<port>), as the web app's dev proxy does.
  const headers = { origin: BASE.replace('127.0.0.1', 'localhost'), ...(init.headers ?? {}), ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const res = await fetch(BASE + url, { ...init, headers, redirect: 'manual' });
  const text = await res.text();
  return { res, text, body: text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null };
}

if (phase === 'signup') {
  const r = await call('/api/auth/sign-up/email', json({ name: 'Web Tester', email: EMAIL, password: PASSWORD }));
  console.log('sign-up:', r.res.status);
  // The dev server writes emails to server/.tmp/emails; take the newest one to this address.
  const dir = path.resolve(here, '../../server/.tmp/emails');
  await new Promise((ok) => setTimeout(ok, 1500));
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs) : [];
  // Each email is a JSON file ({ to, subject, text, html, … }); read its plain text.
  const mail = files
    .map((f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } })
    .find((m) => m && String(m.to).toLowerCase().includes(EMAIL))?.text;
  if (!mail) throw new Error(`no verification email for ${EMAIL} in ${dir}`);
  const link = mail.match(/https?:\/\/[^\s"'<>]*verify-email[^\s"'<>]*/)?.[0];
  if (!link) throw new Error('no verify-email link in the email');
  const u = new URL(link.replace(/&amp;/g, '&'));
  const v = await call(u.pathname + u.search);
  console.log('verify:', v.res.status);
  console.log(`next: (cd server && npm run user:approve -- ${EMAIL}), then run the data phase`);
  process.exit(0);
}

// ---- data ----
const signIn = await call('/api/auth/sign-in/email', json({ email: EMAIL, password: PASSWORD }));
const token = signIn.res.headers.get('set-auth-token');
if (!token) throw new Error(`sign-in failed: ${signIn.res.status}`);

const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const at = (n, h, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
let failures = 0;
async function post(type, data) {
  const r = await call(`/api/${type}`, json({ data }), token);
  if (r.res.status !== 201) {
    failures++;
    if (failures <= 5) console.error(`${type}: ${r.res.status} ${r.text.slice(0, 300)}`);
  }
  return r.body?.data;
}

const DAYS = 42;
const profile = await call(
  '/api/me/profile',
  {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      data: {
        heightCm: 162,
        birthDate: '1957-03-14',
        activityLevel: 'light',
        goalWeightKg: 66,
        startWeightKg: 74.5,
        startDate: day(DAYS),
        calorieTarget: 1650,
        proteinTargetG: 80,
        stepsTarget: 9000,
        waterGoalMl: 2000,
        units: 'metric',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        theme: 'dark',
        formulaBasis: 'female',
      },
    }),
  },
  token,
);
console.log('profile:', profile.res.status, profile.res.status >= 400 ? profile.text.slice(0, 300) : '');

const MEALS = {
  breakfast: [['Porridge with blueberries', [['Rolled oats', '50 g', 190, 6.5], ['Milk', '200 ml', 98, 7], ['Blueberries', '80 g', 46, 0.6]]], ['Rye toast with hummus', [['Rye bread', '2 slices', 166, 5.4], ['Hummus', '40 g', 112, 3.1]]]],
  lunch: [['Lentil soup with a roll', [['Red lentil soup', '400 ml', 290, 17], ['Wholemeal roll', '1', 160, 6.2]]], ['Falafel wrap', [['Falafel', '4 pieces', 230, 9], ['Flatbread', '1', 190, 6], ['Tabbouleh', '80 g', 95, 2.2]]]],
  dinner: [['Tofu noodle stir-fry', [['Firm tofu', '150 g', 215, 23], ['Noodles', '75 g dry', 265, 9], ['Broccoli', '150 g', 50, 4.2]]], ['Bean chilli with a baked potato', [['Three-bean chilli', '350 g', 330, 17.5], ['Baked potato', '1', 160, 4.3]]]],
  snack: [['A pear', [['Pear', '1', 96, 0.6]]], ['Kefir', [['Kefir', '250 ml', 130, 8.5]]]],
};
const HOUR = { breakfast: 8, lunch: 13, dinner: 19, snack: 16 };

const gym = await post('gyms', { clientId: uuid(), name: 'Sample leisure centre', location: null });
for (let n = DAYS; n >= 0; n--) {
  const date = day(n);
  if (n === 9) {
    await post('day-offs', { clientId: uuid(), localDate: date, note: null });
    continue;
  }
  for (const slot of n === 0 ? ['breakfast', 'lunch'] : ['breakfast', 'lunch', 'snack', 'dinner']) {
    const [description, rows] = MEALS[slot][(n + slot.length) % 2];
    const items = rows.map(([name, portion, calories, proteinG]) => ({ name, portion, calories, proteinG }));
    await post('meal-entries', {
      clientId: uuid(),
      eatenAt: at(n, HOUR[slot], 10),
      localDate: date,
      slot,
      description,
      items,
      calories: items.reduce((s, i) => s + i.calories, 0),
      proteinG: Math.round(items.reduce((s, i) => s + i.proteinG, 0) * 10) / 10,
      source: 'manual',
      recipe: null,
      savedMeal: null,
      servings: 1,
      label: null,
    });
  }
  if (n % 3 !== 1) {
    const kg = Math.round((74.4 - (DAYS - n) * 0.06 + Math.sin(n) * 0.4) * 10) / 10;
    await post('weight-entries', { clientId: uuid(), measuredAt: at(n, 7, 5), localDate: date, weightKg: kg, source: 'manual', externalId: null });
  }
  await post('daily-steps', { clientId: uuid(), localDate: date, steps: n === 0 ? 3200 : 7000 + ((n * 1373) % 6000), source: 'manual', timeZone: null });
  for (let k = 0; k < (n === 0 ? 2 : 6); k++) await post('water-entries', { clientId: uuid(), loggedAt: at(n, 9 + k * 2), localDate: date, amountMl: 300, source: 'manual', timeZone: null });
}

// Gym sessions: three a week for the last four weeks.
const LIFTS = [['leg-press', 45, 5], ['chest-press', 15, 2.5], ['seated-row', 20, 2.5], ['lat-pulldown', 22.5, 2.5]];
let seq = 0;
for (let n = 27; n >= 1; n--) {
  const dow = new Date(Date.now() - n * 864e5).getDay();
  if (![1, 3, 5].includes(dow) || n === 9) continue;
  seq++;
  const sets = [];
  for (const [id, start, step] of LIFTS) {
    const w = start + Math.floor(seq / 3) * step;
    sets.push({ exerciseId: id, swapId: null, setIndex: 0, warmup: true, weight: Math.round(w / 5) * 2.5, unit: 'kg', reps: 10, done: true });
    for (let i = 1; i <= 2; i++) sets.push({ exerciseId: id, swapId: null, setIndex: i, warmup: false, weight: w, unit: 'kg', reps: 10 + ((seq + i) % 3), done: true });
  }
  await post('workout-sessions', {
    clientId: uuid(),
    localDate: day(n),
    startedAt: at(n, 18, 0),
    endedAt: at(n, 19, 2),
    sequenceNo: seq,
    planWeek: Math.min(12, Math.ceil(seq / 3)),
    gymId: gym?.documentId ?? null,
    sets,
    cardio: [{ kind: 'warmup', minutes: 5, inclinePct: null, speed: null }, { kind: 'finisher', minutes: 10, inclinePct: null, speed: null }],
    notes: null,
    effort: 5,
  });
}
console.log(failures ? `done with ${failures} failed writes` : 'done: all writes saved');
