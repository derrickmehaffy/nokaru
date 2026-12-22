import type { Core } from '@strapi/strapi';

import { getFoodProfile } from '../food-profile';
import { PROFILE_READ_FIELDS } from '../profile';
import { LIVE_UIDS } from '../mcp-areas';
import { PER_USER_UIDS } from '../per-user';
import { buildCommit } from '../build-info';
import { ZipWriter } from './zip';

/**
 * The export's contents (docs/contracts/export.md §2–§3), written into a ZipWriter file by file. Every
 * read is the user's own (owner id), live rows only (no tombstones), 500 at a time. Health data end
 * to end: nothing here is logged; the caller records counts only.
 */

export const EXPORT_VERSION = 1;
/** export.md §1: past this many uncompressed bytes the export stops. */
export const EXPORT_MAX_BYTES = 100 * 1024 * 1024;
/** export.md §1: an export that counts more rows than this is refused before the first byte (an estimate of the cap). */
export const EXPORT_MAX_ROWS = 250_000;
const PAGE = 500;

const MEAL_PHOTO = 'api::meal-photo.meal-photo';
const MCP_CHANGE = 'api::mcp-change.mcp-change';
const MCP_GRANT = 'plugin::end-users-mcp.mcp-grant';

/** export.md §3: everything the user owns that isn't in the files, by key, with its plain reason. */
export const EXCLUDED = {
  live_gym: { uids: [...LIVE_UIDS], reason: 'The open-workout summary and Claude’s pending requests are temporary: the summary closes within hours and requests go after 7 days. Your finished workouts are in this export.' },
  phone_only: { uids: [] as string[], reason: 'Kept only on your phone, so the server never has it: the Period day tag, progress photos, the recovery hint’s nightly readings and the phone’s own settings.' },
  meal_photos: { uids: [MEAL_PHOTO], reason: 'Meal photos are only included when you ask for them.' },
  not_yours: { uids: [] as string[], reason: 'The shared recipe library and the food lookup cache aren’t your records.' },
  service_records: { uids: ['api::mcp-confirm.mcp-confirm', 'api::data-export.data-export'], reason: 'Records of the service, not of what you logged: the AI usage ledger, sign-in and session rows, rate limits, audit rows, these exports’ own records and Claude’s two-minute confirm tokens.' },
} as const;

/** Where each owned type lands (export.md §5.1's coverage test reads this with EXCLUDED). */
export const PLACED_ELSEWHERE = { 'api::food-profile.food-profile': 'json/food-profile.json', [MCP_CHANGE]: 'json/claude.json', [MEAL_PHOTO]: 'photos/meals/' } as const;

/** The file name of a per-user type: its plural name ("meal-entries"). */
const fileOf = (strapi: Core.Strapi, uid: string) => `json/${(strapi.contentType(uid as never) as unknown as { info: { pluralName: string } }).info.pluralName}.json`;

/**
 * A type's exported fields: what the sync API answers, so every attribute but relations (the owner)
 * and Strapi-private ones (server bookkeeping the API never returns, Security on #1032), plus the
 * document id and times.
 */
export function fieldsOf(strapi: Core.Strapi, uid: string): string[] {
  const attributes = (strapi.contentType(uid as never) as unknown as { attributes: Record<string, { type: string; private?: boolean }> }).attributes;
  return ['documentId', ...Object.entries(attributes).filter(([, a]) => a.type !== 'relation' && a.private !== true).map(([k]) => k), 'createdAt', 'updatedAt'].filter((k, i, all) => all.indexOf(k) === i && k !== 'deletedAt');
}

/** A zip without ZIP64 holds at most 65,535 entries; the export keeps one for the manifest (QA 3 on #1032). */
export const EXPORT_MAX_ENTRIES = 65_534;

/** The user's rows of a type, a page at a time, oldest first, without the internal id. */
async function* ownPages(strapi: Core.Strapi, uid: string, userId: number, select: string[], where: Record<string, unknown>): AsyncGenerator<Record<string, unknown>[]> {
  let after = 0;
  for (;;) {
    const page = (await strapi.db.query(uid).findMany({ select: ['id', ...select], where: { $and: [{ owner: { id: userId } }, where, { id: { $gt: after } }] }, orderBy: [{ id: 'asc' }], limit: PAGE })) as Array<Record<string, unknown> & { id: number }>;
    yield page.map(({ id: _id, ...row }) => row);
    if (page.length < PAGE) return;
    after = page[page.length - 1].id;
  }
}

/** Every live row of a type the user owns, oldest first, without the internal id. */
async function ownRows(strapi: Core.Strapi, uid: string, userId: number, select: string[], where: Record<string, unknown> = { deletedAt: null }): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const page of ownPages(strapi, uid, userId, select, where)) out.push(...page);
  return out;
}

/** export.md §2: a text cell that a spreadsheet would read as a formula gets a leading quote; numbers stay numbers. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  let text = value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csv = (header: string[], rows: unknown[][]) => [header.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';

const README = `Nokaru export

This file holds your health data. Share it with care.

manifest.json    what's in this export, with row counts, and what isn't (and why)
json/            everything you logged, one file per kind, as the app syncs it
json/profile.json   your profile, targets and preferences. "hideSomeFoodFeatures" is the setting
                 that hides some food features (the API calls it eatingDisorderSafe).
json/food-profile.json   your food preferences, exactly as the app shows them (null if none)
json/claude.json your Claude connections and the changes Claude made (no tokens)
csv/             the same data for spreadsheets. Units are in the column names (weight_kg, amount_ml);
                 a gym set's weight is in its own unit column. On an assisted lift (assisted-pullup)
                 the weight is help (a counterweight): more help is easier.
photos/meals/    your meal photos (512 px), only if you asked for them

Only what's on the server is here: sync the app first. What's left out is listed in manifest.json.
`;

export interface ExportResult {
  files: Array<{ name: string; rows: number }>;
  bytes: number;
}

/** Rows the export will read, for the size check before the first byte (export.md §1). */
export async function countRows(strapi: Core.Strapi, userId: number, photos: boolean): Promise<number> {
  let total = 0;
  for (const uid of PER_USER_UIDS) total += await strapi.db.query(uid).count({ where: { owner: { id: userId }, deletedAt: null } });
  if (photos) total += await strapi.db.query(MEAL_PHOTO).count({ where: { owner: { id: userId } } });
  return total;
}

/** Writes the whole export into `zip` (not finishing it). Throws `ExportTooLarge` past EXPORT_MAX_BYTES. */
export async function buildExport(strapi: Core.Strapi, user: { id: number; documentId: string }, zip: ZipWriter, opts: { photos: boolean; now?: Date; maxBytes?: number }): Promise<ExportResult> {
  const maxBytes = opts.maxBytes ?? EXPORT_MAX_BYTES;
  const files: ExportResult['files'] = [];
  let bytes = 0;
  const put = async (name: string, data: Buffer | string, rows: number) => {
    const size = typeof data === 'string' ? Buffer.byteLength(data) : data.length;
    if (bytes + size > maxBytes || files.length >= EXPORT_MAX_ENTRIES) throw new ExportTooLarge();
    bytes += size;
    await zip.add(name, data);
    files.push({ name, rows });
  };
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  const byUid = new Map<string, Record<string, unknown>[]>();

  for (const uid of PER_USER_UIDS) {
    const rows = await ownRows(strapi, uid, user.id, fieldsOf(strapi, uid));
    byUid.set(uid, rows);
    await put(fileOf(strapi, uid), json(rows), rows.length);
  }

  // The profile: exactly PROFILE_READ_FIELDS; the eating-disorder setting under its neutral key (Security on #1029)
  const profile = (await strapi.plugin('end-users').service('profile').findForUser(user.documentId, { fields: PROFILE_READ_FIELDS })) as Record<string, unknown> | null;
  const profileOut = profile ? Object.fromEntries(PROFILE_READ_FIELDS.map((k) => [k === 'eatingDisorderSafe' ? 'hideSomeFoodFeatures' : k, profile[k] ?? null])) : null;
  await put('json/profile.json', json(profileOut), profileOut ? 1 : 0);

  // food-profile.md §8.5: exactly what GET answers
  const food = await getFoodProfile(strapi, user.id);
  await put('json/food-profile.json', json(food ?? null), food ? 1 : 0);

  // Claude: the connections and the changes, never tokens, codes or snapshots
  const grants = (await strapi.db.query(MCP_GRANT).findMany({ where: { user: { id: user.id } }, select: ['clientHost', 'connector', 'areas', 'includeHealthConnect', 'createdAt', 'revokedAt', 'lastUsedAt'], orderBy: [{ id: 'asc' }] })) as Record<string, unknown>[];
  const changes = (await ownRows(strapi, MCP_CHANGE, user.id, ['createdAt', 'tool', 'type', 'entryDocumentId', 'entryClientId', 'byClient', 'undoneAt'], {})) as Record<string, unknown>[];
  await put('json/claude.json', json({ connections: grants, changes }), grants.length + changes.length);

  // The spreadsheets (export.md §2)
  const rows = (uid: string) => byUid.get(uid) ?? [];
  const meals = rows('api::meal-entry.meal-entry');
  await put('csv/meals.csv', csv(['documentId', 'localDate', 'eatenAt', 'slot', 'description', 'calories', 'protein_g', 'source'], meals.map((m) => [m.documentId, m.localDate, m.eatenAt, m.slot, m.description, m.calories, m.proteinG, m.source])), meals.length);
  const items = meals.flatMap((m) => (Array.isArray(m.items) ? (m.items as Array<Record<string, unknown>>) : []).map((i) => [m.documentId, i?.name, i?.portion, i?.calories, i?.proteinG]));
  await put('csv/meal-items.csv', csv(['mealDocumentId', 'name', 'portion', 'calories', 'protein_g'], items), items.length);
  const simple: Array<[string, string, string[], (r: Record<string, unknown>) => unknown[]]> = [
    ['csv/weights.csv', 'api::weight-entry.weight-entry', ['documentId', 'localDate', 'measuredAt', 'weight_kg', 'source'], (r) => [r.documentId, r.localDate, r.measuredAt, r.weightKg, r.source]],
    ['csv/water.csv', 'api::water-entry.water-entry', ['documentId', 'localDate', 'loggedAt', 'amount_ml', 'source'], (r) => [r.documentId, r.localDate, r.loggedAt, r.amountMl, r.source]],
    ['csv/steps.csv', 'api::daily-step.daily-step', ['documentId', 'localDate', 'steps', 'source'], (r) => [r.documentId, r.localDate, r.steps, r.source]],
    ['csv/sleep.csv', 'api::sleep-night.sleep-night', ['documentId', 'localDate', 'minutes_asleep', 'minutes_in_bed', 'sleepStart', 'staged'], (r) => [r.documentId, r.localDate, r.minutesAsleep, r.minutesInBed, r.sleepStart, r.staged]],
    ['csv/body-measurements.csv', 'api::body-measurement.body-measurement', ['documentId', 'localDate', 'measuredAt', 'waist_cm', 'hips_cm', 'chest_cm', 'arm_cm', 'thigh_cm', 'armSide'], (r) => [r.documentId, r.localDate, r.measuredAt, r.waistCm, r.hipsCm, r.chestCm, r.armCm, r.thighCm, r.armSide]],
    ['csv/activities.csv', 'api::activity-session.activity-session', ['documentId', 'localDate', 'type', 'startedAt', 'endedAt', 'moving_seconds', 'distance_m', 'source'], (r) => [r.documentId, r.localDate, r.type, r.startedAt, r.endedAt, r.movingSeconds, r.distanceM, r.source]],
  ];
  for (const [name, uid, header, map] of simple) await put(name, csv(header, rows(uid).map(map)), rows(uid).length);
  const sets = rows('api::workout-session.workout-session').flatMap((s) =>
    (Array.isArray(s.sets) ? (s.sets as Array<Record<string, unknown>>) : []).map((x) => [s.documentId, s.localDate, x?.exerciseId, x?.swapId, x?.setIndex, x?.warmup, x?.weight, x?.unit, x?.reps, x?.done, x?.eased, x?.effort, x?.tag])
  );
  await put('csv/gym-sets.csv', csv(['sessionDocumentId', 'localDate', 'exerciseId', 'swapId', 'setIndex', 'warmup', 'weight', 'unit', 'reps', 'done', 'eased', 'effort', 'tag'], sets), sets.length);

  // Meal photos, only when asked for: the owner's own thumbnails, named by their meal's documentId
  if (opts.photos) {
    // A page at a time: photos are the bulk of an export, so they're never all in memory at once
    for await (const page of ownPages(strapi, MEAL_PHOTO, user.id, ['mealEntry', 'data', 'mime'], {})) {
      for (const p of page) {
        if (typeof p.mealEntry !== 'string' || !/^[a-z0-9]{1,64}$/.test(p.mealEntry) || typeof p.data !== 'string') continue;
        await put(`photos/meals/${p.mealEntry}.jpg`, Buffer.from(p.data, 'base64'), 1);
      }
    }
  }

  const excluded = Object.fromEntries(
    Object.entries(EXCLUDED)
      .filter(([key]) => !(key === 'meal_photos' && opts.photos))
      .map(([key, v]) => [key, v.reason])
  );
  await put('README.txt', README, 0);
  const manifest = { exportVersion: EXPORT_VERSION, createdAt: (opts.now ?? new Date()).toISOString(), server: buildCommit(strapi.dirs.app.root) ?? null, files: [...files], excluded };
  await put('manifest.json', json(manifest), 0);
  return { files, bytes };
}

export class ExportTooLarge extends Error {
  constructor() {
    super('export too large');
    this.name = 'ExportTooLarge';
  }
}
