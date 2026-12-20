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
import { emaTrend, isManualWeighIn, localDateOf } from '@nokaru/shared';
import { isNotNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { weightEntries } from '@/data/schema';
import { canReadSteps } from './connection';
import { isOwnPackage } from './ownPackage';
import { hasWeightPermission, isHcId, weightChanges, weightRecords, type HcWeight } from './hc';
import { readHealthState, setHealthState, WEIGHT_PENDING_CAP, WEIGHT_REJECTED_CAP, type PendingWeighIn } from './healthState';

/** A typed weigh-in and an imported one this close are the same weigh-in (design §2). */
export const SAME_WINDOW_MS = 15 * 60_000;
export const SAME_KG = 0.136;
/** The first read's window (Health Connect's limit before the first grant). */
export const FIRST_READ_DAYS = 30;
/** The shared WeightKg bounds (exclusive). */
const KG_MIN = 20;
const KG_MAX = 400;
/** "Is this you?" (the PM, 2026-12-02): an import further from the trend than this, whichever is smaller. */
export const ODD_KG = 3;
export const ODD_SHARE = 0.05;
export const isOdd = (kg: number, trendKg: number | null) => trendKg != null && Math.abs(kg - trendKg) > Math.min(ODD_KG, ODD_SHARE * trendKg);

/** A record dated further ahead than this is a wrong clock, never a weigh-in (Security on P3). */
export const FUTURE_SLACK_MS = 5 * 60_000;
/** Change pages read in one pass. */
const MAX_PAGES = 50;
const DAY_MS = 86_400_000;

/** Nokaru itself (release and qa builds): never imported, even once Nokaru writes weight. */
export { isOwnPackage };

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
  /** `localDate`: the day the held reading was given when it was held (Yes saves it on that day). */
  | { kind: 'create'; w: HcWeight; localDate?: string }
  | { kind: 'update'; clientId: string; w: HcWeight }
  | { kind: 'delete'; clientId: string }
  /** Far from the trend: held for "Is this you?" on this device, not saved until Yes. */
  | { kind: 'hold'; w: HcWeight }
  /** Deleted in the source app while held: drop it from the held list. */
  | { kind: 'unhold'; id: string };

/**
 * A live weigh-in this close to `w`, other than this record's own row: a typed one (design §2: the
 * typed one wins), or one imported from the app chosen before (after the user switches "Weight
 * from", the new app's copy of the same reading is never a second weigh-in).
 */
const liveTwin = (rows: readonly WeightRowLite[], id: string, at: number, kg: number) =>
  rows.find(
    (r) => r.deletedAt == null && r.externalId !== id && Math.abs(Date.parse(r.measuredAt) - at) <= SAME_WINDOW_MS && Math.abs(r.weightKg - kg) <= SAME_KG + 1e-9,
  );

/**
 * What to do with a batch of Health Connect records and deletions, against the rows here (live and
 * tombstoned). Pure, so every rule is pinned by tests.
 */
export function planWeights(a: {
  upserts: readonly HcWeight[];
  deletions: readonly string[];
  rows: readonly WeightRowLite[];
  origin: string | null;
  now: number;
  /** The current trend (kg); null with no weigh-ins yet, then nothing is held. */
  trendKg?: number | null;
  /** Held already, or answered No: never imported here. */
  held?: ReadonlySet<string>;
  rejected?: ReadonlySet<string>;
}): WeightAction[] {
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
    if (a.rejected?.has(w.id)) continue;
    if (liveTwin(a.rows, w.id, Date.parse(w.time), kg)) continue;
    const odd = isOdd(kg, a.trendKg ?? null);
    // Held already: an update refreshes the held copy (QA 2 on #446); one no longer far from the
    // trend is imported like any other and leaves the held list
    if (a.held?.has(w.id)) {
      out.push(...(odd ? [{ kind: 'hold' as const, w }] : [{ kind: 'unhold' as const, id: w.id }, { kind: 'create' as const, w }]));
      continue;
    }
    out.push(odd ? { kind: 'hold', w } : { kind: 'create', w });
  }
  for (const id of deleted) {
    if (a.held?.has(id)) out.push({ kind: 'unhold', id });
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

/**
 * Updates the held list for hold and unhold actions: a hold replaces any held copy of the same record
 * (an update refreshes it), each with the day this read gives it; newest WEIGHT_PENDING_CAP, by time.
 */
function applyHolds(actions: readonly WeightAction[], tz: string): void {
  const holds = actions.filter((a): a is Extract<WeightAction, { kind: 'hold' }> => a.kind === 'hold');
  const unholds = new Set(actions.filter((a): a is Extract<WeightAction, { kind: 'unhold' }> => a.kind === 'unhold').map((a) => a.id));
  if (!holds.length && !unholds.size) return;
  const replaced = new Set(holds.map((h) => h.w.id));
  const next = [
    ...readHealthState().weightPending.filter((p) => !unholds.has(p.id) && !replaced.has(p.id)),
    ...holds.map(({ w }): PendingWeighIn => ({ id: w.id, time: w.time, offsetSeconds: w.offsetSeconds, kg: w.kg, localDate: localDateOfWeight(w, tz) })),
  ]
    .sort((x, y) => Date.parse(x.time) - Date.parse(y.time))
    .slice(-WEIGHT_PENDING_CAP);
  setHealthState({ weightPending: next });
}

async function apply(db: Db, actions: readonly WeightAction[], tz: string): Promise<number> {
  applyHolds(actions, tz);
  let n = 0;
  for (const a of actions) {
    if (a.kind === 'hold' || a.kind === 'unhold') continue;
    try {
      if (a.kind === 'delete') {
        await enqueue(db, { entity: 'weight_entries', clientId: a.clientId, op: 'delete' });
      } else {
        const localDate = a.kind === 'create' && a.localDate ? a.localDate : localDateOfWeight(a.w, tz);
        const fields = { measuredAt: new Date(Date.parse(a.w.time)).toISOString(), localDate, weightKg: round3(a.w.kg) };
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

/** The current trend from the live weigh-ins here, each day's by the shared pick (A2: manual first, then the earliest; #1036). */
export function trendNow(rows: readonly WeightRowLite[], tz: string): number | null {
  const live = rows.filter((r) => r.deletedAt == null);
  const t = emaTrend(
    live.map((r) => ({ localDate: localDateOf(new Date(r.measuredAt), tz), weightKg: r.weightKg, measuredAt: r.measuredAt, manual: isManualWeighIn(r.source) })),
  );
  return t.length ? t[t.length - 1].trendKg : null;
}

const context = (rows: readonly WeightRowLite[], tz: string) => {
  const s = readHealthState();
  return { trendKg: trendNow(rows, tz), held: new Set(s.weightPending.map((p) => p.id)), rejected: new Set(s.weightRejected) };
};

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
        const rows = rowsHere(db);
        const written = await apply(db, planWeights({ upserts, deletions, rows, origin, now: a.now.getTime(), ...context(rows, a.tz) }), a.tz);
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
    const rows = rowsHere(db);
    const written = await apply(db, planWeights({ upserts: records, deletions: [], rows, origin, now: a.now.getTime(), ...context(rows, a.tz) }), a.tz);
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

/** "Is this you?" Yes: the held reading is saved like any import, and leaves the held list. */
export async function confirmHeldWeighIn(db: Db, id: string, tz: string): Promise<void> {
  const p = readHealthState().weightPending.find((x) => x.id === id);
  setHealthState({ weightPending: readHealthState().weightPending.filter((x) => x.id !== id) });
  // Belt and braces (Security on #446): only a Health Connect id and a possible weight are ever saved
  if (!p || !isHcId(p.id) || !Number.isFinite(p.kg) || !(round3(p.kg) > KG_MIN && round3(p.kg) < KG_MAX) || !Number.isFinite(Date.parse(p.time))) return;
  // The day the read gave it when it was held (QA 2 on #446); `tz` only for entries held before that
  await apply(db, [{ kind: 'create', w: { id: p.id, origin: '', time: p.time, offsetSeconds: p.offsetSeconds, kg: p.kg, automatic: true }, localDate: p.localDate }], tz);
}

/** "Is this you?" No: it's dropped, and that record is never held or imported again. */
export function rejectHeldWeighIn(id: string): void {
  const s = readHealthState();
  setHealthState({ weightPending: s.weightPending.filter((x) => x.id !== id), weightRejected: [...s.weightRejected.filter((x) => x !== id), id].slice(-WEIGHT_REJECTED_CAP) });
}

/** Choosing "Weight from" another app: its last 30 days are read on the next pass (twins of what's in are skipped). */
export function chooseWeightOrigin(origin: string): void {
  const s = readHealthState();
  if (origin === s.weightOrigin) return;
  setHealthState({ weightOrigin: origin, weightToken: null, lastWeightReadAt: null, weightPending: [] });
}
