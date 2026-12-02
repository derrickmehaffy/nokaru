/**
 * Weigh-ins from a smart scale, through Health Connect (backlog P3,
 * docs/superpowers/specs/2026-12-02-hc-weigh-ins-design.md; brief 01).
 *
 * - **One app:** weigh-ins come from one Health Connect origin, the "weight source": the app whose
 *   latest record was recorded automatically (a scale), else the one with the most records. Nokaru's
 *   own package is always skipped. Health Connect doesn't dedupe weight across apps, so two apps
 *   writing the same reading would otherwise count twice.
 * - **Rows are ordinary weigh-ins:** `source: health_connect`, `externalId` = the record id. Two
 *   phones reading the same record converge on the server's one-live-row-per-externalId rule.
 * - **A typed weigh-in wins:** an import within 15 minutes and 0.136 kg of a live typed one is not
 *   imported, and a weigh-in typed next to an import tombstones the import (dropImportedTwins).
 * - **Never brought back:** a record whose row is tombstoned (deleted here, or its twin was typed) is
 *   never imported again; a row that's no longer `health_connect` (edited here) is never overwritten.
 * - **Reads:** the first takes the last 30 days (Health Connect's limit before the first grant) and a
 *   changes token; later ones page through the changes. An expired token re-reads from the last
 *   read minus a day. Foreground and Sync now only (readStepsBeforeSync), never in the background.
 * - **Only for the account whose connection it is** (canReadSteps), with Weight from your scale on
 *   and READ_WEIGHT held. A refused read does nothing and throws nothing.
 */
import { localDateOf } from '@nokaru/shared';
import { isNotNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { weightEntries } from '@/data/schema';
import { canReadSteps } from './connection';
import { hasWeightPermission, weightChanges, weightRecords, type HcWeight } from './hc';
import { readHealthState, setHealthState } from './healthState';

/** A typed weigh-in and an imported one this close are the same weigh-in (design §2). */
export const SAME_WINDOW_MS = 15 * 60_000;
export const SAME_KG = 0.136;
/** The first read's window (Health Connect's limit before the first grant). */
export const FIRST_READ_DAYS = 30;
/** The shared WeightKg bounds (exclusive). */
const KG_MIN = 20;
const KG_MAX = 400;
/** A record dated further ahead than this is a wrong clock, never a weigh-in (Security on P3). */
export const FUTURE_SLACK_MS = 5 * 60_000;
/** Change pages read in one pass. */
const MAX_PAGES = 50;
const DAY_MS = 86_400_000;

/** Nokaru itself (release and qa builds): never imported, even once Nokaru writes weight. */
export const isOwnPackage = (origin: string) => origin === 'app.nokaru' || origin.startsWith('app.nokaru.');

/**
 * The one place the own-package skip has an exception: a developer sample (hc.ts marks one only in a
 * __DEV__ build, by its clientRecordId prefix). Every other record of ours is skipped.
 */
export const importable = (w: Pick<HcWeight, 'origin' | 'devSample'>) => !isOwnPackage(w.origin) || w.devSample === true;

const round3 = (kg: number) => Math.round(kg * 1000) / 1000;

/** The weight source when none is chosen yet: a scale's app (latest automatic record), else the most records. */
export function chooseOrigin(records: readonly HcWeight[]): string | null {
  const theirs = records.filter(importable);
  const automatic = theirs.filter((r) => r.automatic).sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  if (automatic.length) return automatic[0].origin;
  const counts = new Map<string, number>();
  for (const r of theirs) counts.set(r.origin, (counts.get(r.origin) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return ranked[0]?.[0] ?? null;
}

/** The record's own civil date: its offset when it has one, else the phone's zone. */
export function localDateOfWeight(w: Pick<HcWeight, 'time' | 'offsetSeconds'>, tz: string): string {
  const t = Date.parse(w.time);
  if (w.offsetSeconds != null) return new Date(t + w.offsetSeconds * 1000).toISOString().slice(0, 10);
  return localDateOf(new Date(t), tz);
}

export interface WeightRowLite {
  clientId: string;
  externalId: string | null;
  source: string;
  measuredAt: string;
  weightKg: number;
  deletedAt: string | null;
}

export type WeightAction =
  | { kind: 'create'; w: HcWeight }
  | { kind: 'update'; clientId: string; w: HcWeight }
  | { kind: 'delete'; clientId: string };

/** A live typed weigh-in this close to `w` (design §2: the typed one wins). */
const typedTwin = (rows: readonly WeightRowLite[], at: number, kg: number) =>
  rows.find(
    (r) => r.deletedAt == null && r.source !== 'health_connect' && Math.abs(Date.parse(r.measuredAt) - at) <= SAME_WINDOW_MS && Math.abs(r.weightKg - kg) <= SAME_KG + 1e-9,
  );

/**
 * What to do with a batch of Health Connect records and deletions, against the rows here (live and
 * tombstoned). Pure, so every rule is pinned by tests.
 */
export function planWeights(a: { upserts: readonly HcWeight[]; deletions: readonly string[]; rows: readonly WeightRowLite[]; origin: string | null; now: number }): WeightAction[] {
  const out: WeightAction[] = [];
  const byExternal = new Map<string, WeightRowLite>();
  for (const r of a.rows) if (r.externalId && (!byExternal.has(r.externalId) || r.deletedAt == null)) byExternal.set(r.externalId, r);
  // The last version of each record in the batch
  const latest = new Map<string, HcWeight>();
  for (const w of a.upserts) latest.set(w.id, w);
  const deleted = new Set(a.deletions);
  for (const w of latest.values()) {
    if (deleted.has(w.id)) continue;
    if (!a.origin || w.origin !== a.origin || !importable(w)) continue;
    const kg = round3(w.kg);
    if (!(kg > KG_MIN && kg < KG_MAX)) continue;
    if (!(Date.parse(w.time) <= a.now + FUTURE_SLACK_MS)) continue;
    const mine = byExternal.get(w.id);
    if (mine) {
      // Deleted here (or its typed twin won): never brought back. Edited here: the edit stands.
      if (mine.deletedAt != null || mine.source !== 'health_connect') continue;
      if (round3(mine.weightKg) === kg && Date.parse(mine.measuredAt) === Date.parse(w.time)) continue;
      out.push({ kind: 'update', clientId: mine.clientId, w });
      continue;
    }
    if (typedTwin(a.rows, Date.parse(w.time), kg)) continue;
    out.push({ kind: 'create', w });
  }
  for (const id of deleted) {
    const mine = byExternal.get(id);
    if (mine && mine.deletedAt == null && mine.source === 'health_connect') out.push({ kind: 'delete', clientId: mine.clientId });
  }
  return out;
}

function rowsHere(db: Db): WeightRowLite[] {
  // Imports (live and tombstoned) and every weigh-in a typed twin could be: the table is small
  return db
    .select({
      clientId: weightEntries.clientId,
      externalId: weightEntries.externalId,
      source: weightEntries.source,
      measuredAt: weightEntries.measuredAt,
      weightKg: weightEntries.weightKg,
      deletedAt: weightEntries.deletedAt,
    })
    .from(weightEntries)
    .all();
}

async function apply(db: Db, actions: readonly WeightAction[], tz: string): Promise<number> {
  let n = 0;
  for (const a of actions) {
    try {
      if (a.kind === 'delete') {
        await enqueue(db, { entity: 'weight_entries', clientId: a.clientId, op: 'delete' });
      } else {
        const fields = { measuredAt: new Date(Date.parse(a.w.time)).toISOString(), localDate: localDateOfWeight(a.w, tz), weightKg: round3(a.w.kg) };
        if (a.kind === 'create') {
          await enqueue(db, { entity: 'weight_entries', clientId: newClientId(), op: 'create', payload: { ...fields, source: 'health_connect', externalId: a.w.id } });
        } else {
          await enqueue(db, { entity: 'weight_entries', clientId: a.clientId, op: 'update', payload: fields });
        }
      }
      n += 1;
    } catch {
      // One bad record never stops the rest. Never logs the record (Security on P3: no weights,
      // times, ids or packages in logs)
      console.warn('health: could not save a weigh-in');
    }
  }
  return n;
}

const seen = (before: readonly string[], ws: readonly HcWeight[]) => [...new Set([...before, ...ws.filter(importable).map((w) => w.origin)])].sort().slice(0, 20);

/** One read: the first (or after an expired token) by time, later ones by changes. */
export async function readWeights(db: Db, a: { now: Date; tz: string }): Promise<{ written: number }> {
  if (!canReadSteps()) return { written: 0 };
  const state = readHealthState();
  if (!state.weightOn) return { written: 0 };
  if (!(await hasWeightPermission())) return { written: 0 };
  try {
    if (state.weightToken) {
      const upserts: HcWeight[] = [];
      const deletions: string[] = [];
      let token = state.weightToken;
      let expired = false;
      for (let page = 0; page < MAX_PAGES; page++) {
        const c = await weightChanges(token);
        if (c.expired) {
          expired = true;
          break;
        }
        upserts.push(...c.upserts);
        deletions.push(...c.deletions);
        token = c.nextToken;
        if (!c.hasMore) break;
      }
      if (!expired) {
        const origins = seen(state.weightOrigins, upserts);
        // No app picked yet (the first read found no weigh-ins, or only Nokaru's): pick it now, the
        // same way the first read does, or nothing would ever be imported (QA 2 on #426)
        const origin = state.weightOrigin ?? chooseOrigin(upserts);
        const written = await apply(db, planWeights({ upserts, deletions, rows: rowsHere(db), origin, now: a.now.getTime() }), a.tz);
        setHealthState({ weightToken: token, weightOrigin: origin, weightOrigins: origins, lastWeightReadAt: a.now.toISOString() });
        return { written };
      }
    }
    // First read, or an expired token: by time. The token is taken first, so nothing written during
    // the read is missed (a change already read is a no-op: the plan dedupes by record id)
    const token = (await weightChanges(null)).nextToken;
    const last = state.weightToken && state.lastWeightReadAt ? Date.parse(state.lastWeightReadAt) - DAY_MS : NaN;
    const from = Number.isFinite(last) ? Math.max(last, a.now.getTime() - FIRST_READ_DAYS * DAY_MS) : a.now.getTime() - FIRST_READ_DAYS * DAY_MS;
    const records = await weightRecords(new Date(from).toISOString(), a.now.toISOString());
    const origin = state.weightOrigin ?? chooseOrigin(records);
    const written = await apply(db, planWeights({ upserts: records, deletions: [], rows: rowsHere(db), origin, now: a.now.getTime() }), a.tz);
    setHealthState({ weightToken: token || null, weightOrigin: origin, weightOrigins: seen(state.weightOrigins, records), lastWeightReadAt: a.now.toISOString() });
    return { written };
  } catch (e) {
    // A permission revoked between the check and the read (a SecurityException), or a quota: stop
    // quietly, keep what's stored, try again next time. The error's name only, never its text
    console.warn('health: could not read weigh-ins', e instanceof Error ? e.name : 'error');
    return { written: 0 };
  }
}

/**
 * A weigh-in typed at `at`: an import within 15 minutes and 0.136 kg is the same weigh-in, and the
 * typed one wins (design §2), so the import is tombstoned (its externalId stays, so it's never read
 * back in).
 */
export async function dropImportedTwins(db: Db, typed: { at: number; weightKg: number; clientId: string }): Promise<void> {
  const twins = db
    .select({ clientId: weightEntries.clientId, measuredAt: weightEntries.measuredAt, weightKg: weightEntries.weightKg, source: weightEntries.source, deletedAt: weightEntries.deletedAt })
    .from(weightEntries)
    .where(isNotNull(weightEntries.externalId))
    .all()
    .filter(
      (r) =>
        r.clientId !== typed.clientId &&
        r.deletedAt == null &&
        r.source === 'health_connect' &&
        Math.abs(Date.parse(r.measuredAt) - typed.at) <= SAME_WINDOW_MS &&
        Math.abs(r.weightKg - typed.weightKg) <= SAME_KG + 1e-9,
    );
  for (const t of twins) await enqueue(db, { entity: 'weight_entries', clientId: t.clientId, op: 'delete' });
}
