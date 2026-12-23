/**
 * In-memory Strapi-5-like server for sync tests. Implements just enough of the
 * Content API for the collections in roadmap §3.4:
 *  - POST /api/<type>            { data }      → { data: entity, meta: {} }; duplicate clientId → 409
 *  - PUT  /api/<type>/:docId     { data }      → { data: entity, meta: {} }; clientId/owner are
 *                                                stripped (and flagged as a violation if sent)
 *  - GET  /api/<type>?filters…&sort…&pagination[start|limit|withCount]…
 *                                              → { data: entity[], meta: { pagination: { start, limit } } }
 * Entities are flat (Strapi 5): id, documentId, createdAt, updatedAt, owner, …fields.
 *
 * Request rules enforced (roadmap §3.6; breaking one records a violation and fails the request):
 *  - every request sends `fields[…]`, and responses are projected to them (+ id, documentId);
 *  - `populate` is never sent;
 *  - list GETs page by keyset only: no pagination[page]/[pageSize], and withCount=false.
 *
 * Failure injection (none of these apply the write unless stated):
 *  - offline = true          → every request throws ApiError('offline')
 *  - failNext(kind, status)  → the next request throws that ApiError
 *  - failNextWrite(kind, status) → the next POST/PUT throws that ApiError (GETs pass);
 *                              calls queue up: two calls fail the next two writes
 *  - crashNextWrite()        → the next POST/PUT IS applied, then throws CrashError
 *                              (the client never sees the response: a kill after send, before ack)
 *  - freezeTime(iso)         → every write gets exactly this updatedAt (same-millisecond ties)
 *
 * Gyms (docs/contracts/gym.md) follow the server's rules:
 *  - one default per owner: a write (POST, PUT, seed, edit) with `isDefault: true` clears
 *    it on the owner's other live gyms and moves their updatedAt; a tombstone clears its own;
 *  - a POST past MAX_GYMS live gyms is 400 `too_many_gyms` (seed() is not capped);
 *  - a `monthlyCost` without a `currency` (on the row as written) is 400 `currency_required`.
 * Workout sessions (server #65): a POST/PUT whose non-null `gymId` names no gym the caller
 * owns (a tombstone still counts as owned) is 400 `gym_not_found`.
 * Check-ins (`check-ins`, S-CI2) are a plain collection, like the server's: no uniqueness on
 * `weekOf` (two rows for one week can coexist; the app merges them on pull). Daily steps
 * (`daily-steps`) are the same: no uniqueness on `localDate`.
 *
 * Meal labels (docs/contracts/photo.md, meal-finetune.md §A), as the server's meal-label.ts: a
 * write with a `label` sets the one exact item and totals, `source: 'label'` and
 * `estimateExact: true`; `label: null`, or a hand edit of the totals or items, sets
 * `estimateExact: false` and keeps the label. A label entry is never estimated.
 * Meal corrections (meal-finetune.md §C, server #222): `correction` on a PUT is stored and
 * re-estimates the meal: fixed rows stay first, the rest becomes one estimated row (420 kcal,
 * 28 g), `source: 'ai'`. `correction: null` clears it with no estimate; the same text again is not
 * re-estimated unless the last estimate failed. 400 `correction_with_numbers` with items, calories
 * or protein in the same PUT, and `label_exact` on a label-exact meal; never echoing the text.
 * `failNextEstimate()` makes the next correction's estimate fail (`model`), keeping the numbers.
 * Owners: requests act as `server.user` ('user-1'). clientId is unique across ALL owners
 * (spec §12 / server #4): a POST with another owner's clientId gets 409, but list GETs
 * only return the caller's rows, so the clientId lookup finds nothing. seedForeign()
 * plants such rows; rows()/liveRows() show only the caller's rows (allRows() shows all).
 */
import { labelTotals, MAX_GYMS, type LabelValues } from '@nokaru/shared';

import { ApiError, type ApiErrorKind } from '../../api/client';
import type { Api } from '../sync';

export class CrashError extends Error {
  constructor() {
    super('simulated crash after the server applied the write');
    this.name = 'CrashError';
  }
}

export type ServerRow = Record<string, unknown> & {
  id: number;
  documentId: string;
  updatedAt: string;
  clientId?: string;
  deletedAt?: string | null;
};

export interface RecordedRequest {
  method: string;
  /** Path without the query string, e.g. /api/meal-entries/abc. */
  path: string;
  /** Decoded query parameters (key → value), e.g. { 'filters[clientId][$eq]': '…' }. */
  query: Record<string, string>;
  body?: { data: Record<string, unknown> };
  /** A multipart photo create (`POST /api/meal-entries/photo`): its mode, and whether an image came. */
  photo?: { mode: string; image: boolean };
}

const BASE_MS = Date.parse('2026-11-28T00:00:00.000Z');

// --- tiny qs-style parser: a[b][0][c]=v → { a: { b: { 0: { c: v } } } } ---
type Tree = { [k: string]: Tree | string };
function parseNested(query: Record<string, string>): Tree {
  const root: Tree = {};
  for (const [key, value] of Object.entries(query)) {
    const parts = key.replace(/\]/g, '').split('[');
    let node = root;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) node[p] = value;
      else node = (node[p] ??= {}) as Tree;
    });
  }
  return root;
}

function cmp(a: unknown, b: unknown): number {
  const x = String(a ?? '');
  const y = String(b ?? '');
  return x < y ? -1 : x > y ? 1 : 0;
}

function matches(row: ServerRow, filter: Tree): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return Object.values(cond as Tree).some((f) => matches(row, f as Tree));
    if (key === '$and') return Object.values(cond as Tree).every((f) => matches(row, f as Tree));
    return Object.entries(cond as Tree).every(([op, v]) => {
      const c = cmp(row[key], v);
      switch (op) {
        case '$eq':
          return String(row[key] ?? '') === v;
        case '$gt':
          return c > 0;
        case '$lt':
          return c < 0;
        default:
          throw new Error(`fakeServer: unsupported operator ${op}`);
      }
    });
  });
}

/** Deterministic, non-monotonic 24-char ids (so documentId order ≠ insertion order). */
function makeDocumentId(n: number): string {
  let h = (n * 2654435761) >>> 0;
  let out = '';
  for (let i = 0; i < 24; i++) {
    h = (Math.imul(h ^ (h >>> 15), 2246822507) + i) >>> 0;
    out += 'abcdefghijklmnopqrstuvwxyz0123456789'[h % 36];
  }
  return out;
}

/** Server #84's per-owner natural keys (live rows only; a null key never clashes). */
const NATURAL_KEYS: Record<string, string | readonly string[]> = {
  'day-offs': 'localDate',
  'weight-entries': 'externalId',
  'check-ins': 'weekOf',
  // The server has no unique index for daily steps today; enforced only when a test asks.
  'daily-steps': 'localDate',
  // activity.md §1: one live row per owner and hcRecordId, on POST and on PUT
  'activity-sessions': 'hcRecordId',
  // sleep.md §1: one live night per owner and localDate
  'sleep-nights': 'localDate',
  // body-measurements.md §1: one live row per owner and localDate
  'body-measurements': 'localDate',
  // gym.md "Kept lifts": one live row per owner and exerciseId
  'kept-lifts': 'exerciseId',
  // day-tags.md §1: one live row per owner, localDate and tag
  'day-tags': ['localDate', 'tag'],
  // warmup-templates.md §2: one live row per owner and exerciseId
  'warmup-templates': 'exerciseId',
};

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** The server's ValidationError, as the client sees it (a 400 with zod-style issues). */
function validationError(message: string, code: string, path: string): ApiError {
  const issues = [{ path: [path], message, code: 'custom' }];
  return new ApiError('invalid', {
    status: 400,
    message,
    issues,
    body: { error: { status: 400, name: 'ValidationError', message, details: { code, issues } } },
  });
}

export function createFakeServer() {
  const tables = new Map<string, ServerRow[]>();
  const requests: RecordedRequest[] = [];
  const violations: string[] = [];
  let seq = 0;
  let ms = BASE_MS;
  let frozen: string | null = null;
  let pendingFailure: { kind: ApiErrorKind; status?: number; issues?: unknown[] } | null = null;
  let crashWrite = false;
  const pendingWriteFailures: ({ kind: ApiErrorKind; status?: number; issues?: unknown[] } | ApiError)[] = [];

  const table = (type: string) => {
    let t = tables.get(type);
    if (!t) tables.set(type, (t = []));
    return t;
  };
  const stamp = () => frozen ?? new Date(++ms).toISOString();

  function insert(type: string, data: Record<string, unknown>, owner: string = server.user): ServerRow {
    const id = ++seq;
    const ts = stamp();
    const row: ServerRow = {
      ...data,
      id,
      // seed() may pin a documentId (clash-order tests); every other write gets a generated one.
      documentId: typeof data.documentId === 'string' ? data.documentId : makeDocumentId(id),
      createdAt: ts,
      updatedAt: ts,
      owner,
      deletedAt: (data.deletedAt as string | null | undefined) ?? null,
    };
    if (type === 'meal-entries') applyMealLabel(row, data, String(row.description ?? ''));
    // Server-side meal estimate (§3.4): calories null + description → estimate inline.
    if (type === 'meal-entries' && row.calories == null && row.description && !row.label) {
      Object.assign(row, {
        calories: 480,
        proteinG: 32,
        items: [{ name: String(row.description), portion: '1 bowl', calories: 480, proteinG: 32 }],
        estimateStatus: 'done',
        estimateError: null,
      });
    }
    table(type).push(row);
    applyGymDefault(type, row);
    // meal-finetune §G: a meal naming the owner's live leftover uses it up (tombstoned now)
    if (type === 'meal-entries' && row.source === 'saved' && typeof row.savedMeal === 'string') {
      const l = table('saved-meals').find((r) => r.documentId === row.savedMeal && r.owner === owner && !r.deletedAt && r.kind === 'leftover');
      if (l) Object.assign(l, { deletedAt: ts, updatedAt: stamp() });
    }
    return row;
  }

  /** meal-estimate.ts with a correction (#222): see the header. */
  function applyCorrection(row: ServerRow, data: Record<string, unknown>): ServerRow {
    const correction = data.correction as string | null;
    if (['items', 'calories', 'proteinG'].some((k) => k in data)) {
      throw validationError('A correction comes on its own', 'correction_with_numbers', 'correction');
    }
    if (correction != null && row.estimateExact === true) throw validationError('This meal is exact from its label', 'label_exact', 'correction');
    const { correction: _c, ...rest } = data;
    Object.assign(row, rest, { updatedAt: stamp() });
    const same = correction != null && correction === row.correction && row.estimateStatus !== 'failed';
    row.correction = correction;
    if (correction == null || same) return row;
    correctionsEstimated++;
    if (estimateFails > 0) {
      estimateFails--;
      Object.assign(row, { estimateStatus: 'failed', estimateError: 'model' });
      return row;
    }
    const fixed = ((row.items as Record<string, unknown>[] | null) ?? []).filter((it) => it.fixed);
    // The model's estimate is for one serving: × servings (the amount eaten), fixed rows unscaled (#222)
    const servings = typeof row.servings === 'number' ? row.servings : 1;
    const estimate = { calories: Math.round(420 * servings), proteinG: Math.round(28 * servings * 10) / 10 };
    const items = [...fixed, { name: String(row.description), portion: '1 serving', ...estimate }];
    Object.assign(row, {
      items,
      calories: items.reduce((a, it) => a + Number(it.calories), 0),
      proteinG: Math.round(items.reduce((a, it) => a + Number(it.proteinG), 0) * 10) / 10,
      source: 'ai',
      estimateStatus: 'done',
      estimateError: null,
    });
    return row;
  }

  /** meal-label.ts: a label sets exact numbers; removing it or editing the numbers makes it inexact. */
  function applyMealLabel(row: ServerRow, data: Record<string, unknown>, name: string): void {
    row.estimateExact ??= false;
    if (data.label) {
      Object.assign(row, labelTotals(data.label as LabelValues, name), {
        source: 'label',
        estimateExact: true,
        estimateStatus: 'done',
        estimateError: null,
      });
    } else if ('label' in data || ['calories', 'proteinG', 'items'].some((k) => k in data)) {
      row.estimateExact = false;
    }
  }

  /** Gyms: a tombstone is never default; a default clears the owner's other live defaults. */
  function applyGymDefault(type: string, row: ServerRow): void {
    if (type !== 'gyms') return;
    if (row.deletedAt) row.isDefault = false;
    if (row.isDefault !== true) return;
    for (const other of table(type)) {
      if (other !== row && other.owner === row.owner && !other.deletedAt && other.isDefault === true) {
        Object.assign(other, { isDefault: false, updatedAt: stamp() });
      }
    }
  }

  function checkGymWrite(type: string, row: Record<string, unknown>, isCreate: boolean): void {
    if (type !== 'gyms') return;
    if (row.monthlyCost != null && !row.currency) {
      throw validationError('A monthly cost needs a currency', 'currency_required', 'currency');
    }
    if (isCreate && table(type).filter((r) => r.owner === server.user && !r.deletedAt).length >= MAX_GYMS) {
      throw validationError(`At most ${MAX_GYMS} gyms`, 'too_many_gyms', 'clientId');
    }
  }

  function checkSessionGym(type: string, data: Record<string, unknown>): void {
    if (type !== 'workout-sessions' || data.gymId == null) return;
    const held = table('gyms').some((g) => g.documentId === data.gymId && g.owner === server.user);
    if (!held) throw validationError('Unknown gym', 'gym_not_found', 'gymId');
  }

  function violate(msg: string): never {
    violations.push(msg);
    throw new Error(`fakeServer violation: ${msg}`);
  }

  function project(row: ServerRow, fields: string[]): ServerRow {
    const out: Record<string, unknown> = { id: row.id, documentId: row.documentId };
    for (const f of fields) if (f in row) out[f] = row[f];
    return out as ServerRow;
  }

  function handle(method: string, path: string, query: Record<string, string>, body?: { data: Record<string, unknown> }) {
    const m = /^\/api\/([a-z-]+)(?:\/([^/]+))?$/.exec(path);
    if (!m) throw new ApiError('server', { status: 404 });
    const [, type, docId] = m;
    const rows = table(type);
    const nested = parseNested(query);
    if (nested.populate !== undefined) violate(`${method} ${path} sent populate`);
    const fields = Object.values((nested.fields as Tree | undefined) ?? {}) as string[];
    if (fields.length === 0) violate(`${method} ${path} sent no fields[]`);
    // A stored session without a setsRev reads 0 (gym.md workout-sessions) on a server that has it
    const withRev = (r: ServerRow): ServerRow => (type === 'workout-sessions' && server.setsPrecondition && r.setsRev === undefined ? { ...r, setsRev: 0 } : r);
    const respond = (data: ServerRow | ServerRow[], meta: Record<string, unknown> = {}) => ({
      data: Array.isArray(data) ? data.map((r) => project(withRev(r), fields)) : project(withRev(data), fields),
      meta,
    });

    if (method === 'GET' && !docId) {
      let result = rows.filter((r) => r.owner === server.user && (!nested.filters || matches(r, nested.filters as Tree)));
      const sorts = Object.values((nested.sort as Tree | undefined) ?? {}) as string[];
      result = [...result].sort((a, b) => {
        for (const s of sorts) {
          const [field, dir] = s.split(':');
          const c = cmp(a[field], b[field]) * (dir === 'desc' ? -1 : 1);
          if (c) return c;
        }
        return a.id - b.id;
      });
      const pag = (nested.pagination as Tree | undefined) ?? {};
      if ('page' in pag || 'pageSize' in pag) violate(`GET ${path} used page-based pagination`);
      if (pag.withCount !== 'false') violate(`GET ${path} did not send withCount=false`);
      if (pag.limit === undefined) violate(`GET ${path} did not send pagination[limit]`);
      const start = Number(pag.start ?? 0);
      const limit = Number(pag.limit ?? 25);
      return respond(result.slice(start, start + limit), { pagination: { start, limit } });
    }

    if (method === 'POST' && !docId) {
      const data = body?.data ?? {};
      if (typeof data.clientId !== 'string') {
        throw new ApiError('invalid', { status: 400, issues: [{ path: ['clientId'], message: 'Required' }] });
      }
      if (rows.some((r) => r.clientId === data.clientId)) throw new ApiError('conflict', { status: 409 });
      // Server #84 (opt-in): one live row per owner and natural key → 409 already_exists.
      const key = server.enforceNaturalKeys ? NATURAL_KEYS[type] : undefined;
      const fields: readonly string[] = key === undefined ? [] : typeof key === 'string' ? [key] : key;
      // A composite key reports its last field (day-tags.md: 'tag'; the date is implied by the scope)
      const field = fields[fields.length - 1];
      if (fields.length > 0 && fields.every((f) => data[f] != null)) {
        const taken = rows.find((r) => r.owner === server.user && !r.deletedAt && fields.every((f) => r[f] === data[f]));
        if (taken) {
          const details = { code: 'already_exists', field, documentId: taken.documentId, clientId: taken.clientId };
          throw new ApiError('conflict', {
            status: 409,
            message: 'already_exists',
            body: { error: { status: 409, name: 'ConflictError', message: 'already_exists', details } },
          });
        }
      }
      const { owner: _ignored, ...rest } = data;
      checkGymWrite(type, rest, true);
      checkSessionGym(type, rest);
      return respond(insert(type, rest));
    }

    if (method === 'PUT' && docId) {
      const row = rows.find((r) => r.documentId === docId && r.owner === server.user);
      if (!row) throw new ApiError('server', { status: 404 });
      const data = { ...(body?.data ?? {}) };
      for (const k of ['clientId', 'owner']) {
        if (k in data) {
          violations.push(`PUT ${path} sent immutable field ${k}`);
          delete data[k];
        }
      }
      checkGymWrite(type, { ...row, ...data }, false);
      checkSessionGym(type, data);
      // activity.md §2: the heart-rate patch, applied onto the stored sets and blocks (write-only)
      const patched = type === 'workout-sessions' && ('setHeartRates' in data || 'cardioEnrichment' in data);
      if (patched) {
        if ('sets' in data || 'cardio' in data) {
          throw new ApiError('invalid', { status: 400, message: 'heart_rate_patch_with_arrays', issues: [{ path: ['setHeartRates'], message: 'heart_rate_patch_with_arrays' }] });
        }
        const sets = ((row.sets as Record<string, unknown>[] | undefined) ?? []).map((x) => ({ ...x }));
        for (const p of (data.setHeartRates as { exerciseId: string; setIndex: number; hr: unknown }[] | undefined) ?? []) {
          const target = sets.find((x) => x.exerciseId === p.exerciseId && x.setIndex === p.setIndex && x.done);
          if (target) target.hr = p.hr;
        }
        const cardio = ((row.cardio as Record<string, unknown>[] | undefined) ?? []).map((x) => ({ ...x }));
        for (const p of (data.cardioEnrichment as { index: number; kind: string; enrichment: unknown }[] | undefined) ?? []) {
          if (cardio[p.index]?.kind === p.kind) cardio[p.index].enrichment = p.enrichment;
        }
        delete data.setHeartRates;
        delete data.cardioEnrichment;
        data.sets = sets;
        data.cardio = cardio;
      }
      // activity.md §1: a PUT that would make a second live row hold an hcRecordId is 409 too
      if (server.enforceNaturalKeys && type === 'activity-sessions') {
        const next = { ...row, ...data };
        const taken = next.hcRecordId != null && !next.deletedAt
          ? rows.find((r) => r !== row && r.owner === server.user && !r.deletedAt && r.hcRecordId === next.hcRecordId)
          : undefined;
        if (taken) {
          const details = { code: 'already_exists', field: 'hcRecordId', documentId: taken.documentId, clientId: taken.clientId };
          throw new ApiError('conflict', { status: 409, message: 'already_exists', body: { error: { status: 409, name: 'ConflictError', message: 'already_exists', details } } });
        }
      }
      if (type === 'workout-sessions') {
        if ('setsRev' in data) {
          violations.push(`PUT ${path} sent the server's setsRev`);
          delete data.setsRev;
        }
        if ('ifSetsRev' in data && !server.setsPrecondition) violations.push(`PUT ${path} sent ifSetsRev to a server without it`);
        const base = data.ifSetsRev;
        delete data.ifSetsRev;
        if (server.setsPrecondition && 'sets' in data) {
          const current = typeof row.setsRev === 'number' ? row.setsRev : 0;
          if (typeof base === 'number' && base !== current) {
            const details = { code: 'stale_sets', field: 'sets', setsRev: current };
            throw new ApiError('conflict', { status: 409, message: 'stale_sets', body: { error: { status: 409, name: 'ConflictError', message: 'stale_sets', details } } });
          }
          // Not for a heart-rate patch (turned into sets above): only a real sets write bumps it
          if (!patched) data.setsRev = current + 1;
        }
      }
      if (type === 'meal-entries' && 'correction' in data) return respond(applyCorrection(row, data));
      const wasLive = !row.deletedAt;
      Object.assign(row, data, { updatedAt: stamp() });
      if (type === 'meal-entries') applyMealLabel(row, data, String(row.description ?? ''));
      // meal-finetune §G: deleting a meal logged from a leftover restores it, unless it expired
      if (type === 'meal-entries' && wasLive && row.deletedAt && row.source === 'saved' && typeof row.savedMeal === 'string') {
        const now = stamp();
        const l = table('saved-meals').find((r) => r.documentId === row.savedMeal && r.owner === server.user && r.deletedAt && r.kind === 'leftover');
        if (l && typeof l.expiresAt === 'string' && Date.parse(l.expiresAt) > Date.parse(now)) Object.assign(l, { deletedAt: null, updatedAt: now });
      }
      applyGymDefault(type, row);
      return respond(row);
    }

    throw new ApiError('server', { status: 405 });
  }

  /**
   * `POST /api/meal-entries/photo` (camera contract): `data` is the entry as JSON text, `image` a
   * part. Created as a JSON create would be (estimated when calories are null), with `hasPhoto`;
   * the answer is the whole entry. A taken clientId is 409.
   */
  async function photoCreate<T>(method: string, path: string, query: Record<string, string>, form: FormData): Promise<T> {
    const data = JSON.parse(String(form.get('data'))) as Record<string, unknown>;
    requests.push({ method, path, query, body: { data: clone(data) }, photo: { mode: String(form.get('mode')), image: form.has('image') } });
    await Promise.resolve();
    if (server.offline) throw new ApiError('offline');
    if (pendingWriteFailures.length > 0) {
      const f = pendingWriteFailures.shift()!;
      if (f instanceof ApiError) throw f;
      throw new ApiError(f.kind, { status: f.status, issues: f.issues });
    }
    if (method !== 'POST' || path !== '/api/meal-entries/photo') throw new ApiError('server', { status: 404 });
    if (typeof data.clientId !== 'string') throw new ApiError('invalid', { status: 400 });
    if (table('meal-entries').some((r) => r.clientId === data.clientId)) throw new ApiError('conflict', { status: 409 });
    const { owner: _o, hasPhoto: _h, estimateStatus: _s, ...rest } = data;
    return clone({ data: insert('meal-entries', { ...rest, hasPhoto: true }) }) as T;
  }

  const api: Api = async <T,>(rawPath: string, init: RequestInit = {}): Promise<T> => {
    const method = (init.method ?? 'GET').toUpperCase();
    const [path, qs = ''] = rawPath.split('?');
    const query: Record<string, string> = {};
    new URLSearchParams(qs).forEach((v, k) => (query[k] = v));
    if (init.body instanceof FormData) return photoCreate<T>(method, path, query, init.body);
    const body = init.body ? (JSON.parse(String(init.body)) as { data: Record<string, unknown> }) : undefined;
    requests.push({ method, path, query, body: clone(body) });
    await Promise.resolve(); // responses are always async, like fetch

    if (server.offline) throw new ApiError('offline');
    if (pendingFailure) {
      const f = pendingFailure;
      pendingFailure = null;
      throw new ApiError(f.kind, { status: f.status, issues: f.issues });
    }
    if (pendingWriteFailures.length > 0 && method !== 'GET') {
      const f = pendingWriteFailures.shift()!;
      if (f instanceof ApiError) throw f;
      throw new ApiError(f.kind, { status: f.status, issues: f.issues });
    }
    const result = handle(method, path, query, body);
    if (crashWrite && method !== 'GET') {
      crashWrite = false;
      throw new CrashError();
    }
    return clone(result) as T;
  };

  let estimateFails = 0;
  let correctionsEstimated = 0;
  const server = {
    /** The next correction's estimate fails (`model`): the meal keeps its numbers. */
    failNextEstimate() {
      estimateFails++;
    },
    /** How many corrections reached the (fake) model. */
    get correctionsEstimated() {
      return correctionsEstimated;
    },
    /** Emulate server #84: a second live row per owner and natural key is 409 already_exists. */
    enforceNaturalKeys: false,
    /**
     * Emulate the sets precondition (gym.md workout-sessions): a session's `setsRev` (0 when unset)
     * goes up with every write that changes `sets` (not a heart-rate patch); a PUT with `sets` and an
     * `ifSetsRev` that isn't the current one is 409 `stale_sets`, writing nothing. Off: `ifSetsRev`
     * or `setsRev` in a body is a violation (an older server refuses the unknown key).
     */
    setsPrecondition: false,
    api,
    requests,
    /** PUT bodies that contained clientId/owner. Tests assert this stays empty. */
    violations,
    offline: false,
    /** The account requests act as. */
    user: 'user-1',
    failNext(kind: ApiErrorKind, status?: number, issues?: unknown[]) {
      pendingFailure = { kind, status, issues };
    },
    /** The next POST/PUT throws this ApiError without being applied (GETs pass). Calls queue up. */
    failNextWrite(kind: ApiErrorKind, status?: number, issues?: unknown[]) {
      pendingWriteFailures.push({ kind, status, issues });
    },
    /** The next POST/PUT gets the server's 400 `gym_not_found` (details.code), not applied. Queues with failNextWrite. */
    failNextWriteGymNotFound() {
      pendingWriteFailures.push(validationError('Unknown gym', 'gym_not_found', 'gymId'));
    },
    /** The next POST/PUT throws exactly this ApiError, not applied. Queues with failNextWrite. */
    failNextWriteWith(err: ApiError) {
      pendingWriteFailures.push(err);
    },
    crashNextWrite() {
      crashWrite = true;
    },
    disarmCrash() {
      crashWrite = false;
      pendingWriteFailures.length = 0;
    },
    freezeTime(iso: string | null) {
      frozen = iso;
      if (iso) ms = Math.max(ms, Date.parse(iso));
    },
    /** Insert a row as if created elsewhere (another device / admin). */
    seed(type: string, data: Record<string, unknown>): ServerRow {
      return clone(insert(type, data));
    },
    /** Insert a row owned by another account (its clientId then collides globally). */
    seedForeign(type: string, data: Record<string, unknown>, owner = 'user-2'): ServerRow {
      return clone(insert(type, data, owner));
    },
    /** Update a row as if edited elsewhere. */
    edit(type: string, documentId: string, data: Record<string, unknown>): ServerRow {
      const row = table(type).find((r) => r.documentId === documentId);
      if (!row) throw new Error(`fakeServer: no ${type} ${documentId}`);
      // Claude's past-set tools or another phone: a sets write moves the revision
      const rev = type === 'workout-sessions' && 'sets' in data && server.setsPrecondition ? { setsRev: (typeof row.setsRev === 'number' ? row.setsRev : 0) + 1 } : {};
      Object.assign(row, data, rev, { updatedAt: stamp() });
      applyGymDefault(type, row);
      return clone(row);
    },
    /** The caller's rows (server.user). */
    rows(type: string): ServerRow[] {
      return clone(table(type).filter((r) => r.owner === server.user));
    },
    liveRows(type: string): ServerRow[] {
      return clone(table(type).filter((r) => r.owner === server.user && !r.deletedAt));
    },
    /** Every owner's rows. */
    allRows(type: string): ServerRow[] {
      return clone(table(type));
    },
    clearRequests() {
      requests.length = 0;
    },
  };
  return server;
}

export type FakeServer = ReturnType<typeof createFakeServer>;
