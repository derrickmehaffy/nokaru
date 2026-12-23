/**
 * What the export's `phone-only/` folder holds (#1028): a closed list, each read from this phone's
 * own store and never sent anywhere; it goes only into the user's export file (export.md §4).
 *
 * - `README.txt`: what the folder is.
 * - `recovery-nights.csv` / `.json`: per night, resting heart rate, HRV (ln rMSSD) and the app each
 *   came from (its name), from the recovery hint's store.
 * - `settings.json`: an **allowlist** of this phone's own settings. A key not on it never leaves,
 *   whatever it holds: never the sign-in token, the server address, ids, drafts, caches or queues.
 * - `progress-photos/` and `progress-photos.json`: only when the user switches them on (like meal
 *   photos), each `YYYY-MM-DD-<pose>-<n>.jpg`; the JSON lists date and pose.
 * - `period-days.csv` / `.json`: the Period day tag's dates, and nothing else (day-tags.md §2: kept
 *   only on the phone, at most PERIOD_KEEP_DAYS of them). None: no file.
 *
 * Never logged: no dates, values, names or paths.
 */
import { asc } from 'drizzle-orm';
import { File } from 'expo-file-system';
import Storage from 'expo-sqlite/kv-store';

import type { Db } from '@/data/db';
import { usePeriodDays } from '@/features/daytags/periodStore';
import { readRecoveryState } from '@/features/health/recovery/store';
import { photoUri } from '@/features/progress/body/photos/data';
import { BODY_POSES, bodyPhotos } from '@/features/progress/body/photos/schema';

import type { Entry, Handle } from './zipWrite';

export const PHONE_ONLY_DIR = 'phone-only';

/**
 * This phone's settings that go into `settings.json`: preferences only, each checked to hold no
 * secret (PR review). Adding one is a reviewed change; a test pins the list.
 */
export const SETTINGS_KEYS = [
  'activity.gps.byType',
  'activity.importOn',
  'body.photosOn',
  'checkin.sleepBedtime',
  'checkin.stepsAuto',
  'gym.musicButtons',
  'gym.numberPad',
  'gym.onePage',
  'gym.tickVibrate',
  'gym.warmupSets',
  'gym.workoutLayout',
  'hr.maxHr',
  'prefs.showBothUnits',
  'recipes.browse.sort',
  'reminders.v1',
  'water.settings',
  'widget.mode',
] as const;

const README = `This folder holds what Nokaru keeps only on your phone, added to your export by the app.
None of it was ever sent to Nokaru.

recovery-nights.csv / .json  Resting heart rate and HRV per night, from Health Connect, for the recovery hint.
period-days.csv / .json      The days you tagged Period (dates only).
settings.json                This phone's own settings.
progress-photos/             Your progress photos, when you chose to include them.
`;

const enc = (s: string) => new TextEncoder().encode(s);
const json = (v: unknown) => enc(`${JSON.stringify(v, null, 2)}\n`);
const csvCell = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = (head: readonly string[], rows: readonly unknown[][]) => enc(`${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')}\n`);

/** The allowlisted settings, parsed where they're JSON; a key with nothing stored is left out. */
export function settingsOf(read: (key: string) => string | null = (k) => Storage.getItemSync(k)): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SETTINGS_KEYS) {
    let raw: string | null = null;
    try {
      raw = read(key);
    } catch {
      raw = null;
    }
    if (raw == null) continue;
    try {
      out[key] = JSON.parse(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

/** Recovery nights: date, resting heart rate, HRV and their apps (names only). */
export function recoveryEntries(): Entry[] {
  const nights = readRecoveryState().nights;
  if (nights.length === 0) return [];
  const rows = nights.map((n) => ({ localDate: n.localDate, restingBpm: n.restingBpm, restingFrom: n.restingOrigin, hrvLn: n.hrvLn, hrvFrom: n.hrvOrigin }));
  return [
    { name: `${PHONE_ONLY_DIR}/recovery-nights.json`, bytes: json(rows) },
    { name: `${PHONE_ONLY_DIR}/recovery-nights.csv`, bytes: csv(['localDate', 'restingBpm', 'restingFrom', 'hrvLn', 'hrvFrom'], rows.map((r) => [r.localDate, r.restingBpm, r.restingFrom, r.hrvLn, r.hrvFrom])) },
  ];
}

/** The Period day tag's dates (phone-only, day-tags.md §2), oldest first; none: nothing. */
export function periodEntries(days: readonly string[] = usePeriodDays.getState().days): Entry[] {
  if (days.length === 0) return [];
  return [
    { name: `${PHONE_ONLY_DIR}/period-days.json`, bytes: json(days) },
    { name: `${PHONE_ONLY_DIR}/period-days.csv`, bytes: csv(['localDate'], days.map((d) => [d])) },
  ];
}

/** Progress photos, oldest first, with a JSON of date and pose; files are read in chunks. */
export function photoEntries(db: Db, open: (uri: string) => Handle = (uri) => new File(uri).open(), sizeOf: (uri: string) => number = (uri) => new File(uri).size ?? 0): Entry[] {
  const rows = db.select().from(bodyPhotos).orderBy(asc(bodyPhotos.localDate), asc(bodyPhotos.id)).all();
  const seen = new Map<string, number>();
  const list: { name: string; localDate: string; pose: string; uri: string }[] = [];
  for (const r of rows) {
    const uri = photoUri(r.file);
    // One odd row (an unknown pose, a malformed date, a bad name) skips only that photo, never the
    // whole phone-only part (QA 2 on #1121): the pose is part of the entry name
    if (!uri || !/^\d{4}-\d{2}-\d{2}$/.test(r.localDate) || !(BODY_POSES as readonly string[]).includes(r.pose)) continue;
    const base = `${r.localDate}-${r.pose}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    list.push({ name: `${base}-${n}.jpg`, localDate: r.localDate, pose: r.pose, uri });
  }
  if (list.length === 0) return [];
  return [
    { name: `${PHONE_ONLY_DIR}/progress-photos.json`, bytes: json(list.map((p) => ({ file: `progress-photos/${p.name}`, localDate: p.localDate, pose: p.pose }))) },
    ...list.map((p) => ({ name: `${PHONE_ONLY_DIR}/progress-photos/${p.name}`, open: () => open(p.uri), size: sizeOf(p.uri) })),
  ];
}

/** Whether this phone has progress photos to offer (the switch shows only then). */
export const hasProgressPhotos = (db: Db): boolean => db.select({ id: bodyPhotos.id }).from(bodyPhotos).limit(1).all().length > 0;

/** Everything the folder holds, for this export. */
export function phoneOnlyEntries(db: Db, o: { photos: boolean }): Entry[] {
  return [
    { name: `${PHONE_ONLY_DIR}/README.txt`, bytes: enc(README) },
    ...recoveryEntries(),
    ...periodEntries(),
    { name: `${PHONE_ONLY_DIR}/settings.json`, bytes: json(settingsOf()) },
    ...(o.photos ? photoEntries(db) : []),
  ];
}
