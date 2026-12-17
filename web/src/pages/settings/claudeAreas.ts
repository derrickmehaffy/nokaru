/**
 * Per-area access for a connected app (docs/contracts/mcp-one-connector.md §3), ported from
 * app/src/features/claudeAccess/areas.ts and api.ts. Each area is none, read or write, up to the
 * area's highest; the rows (labels, highest levels, lines) come from the server's `areaTable`.
 * Presets never touch the health areas and never raise an area above its `presetHighest`.
 */
import { api, ApiError } from '../../data/api';
import { apiPatch } from './common';

export type Level = 'none' | 'read' | 'write';
export type Levels = Record<string, Level>;
export type Preset = 'read_only' | 'read_write_all';

export interface AreaRow {
  id: string;
  label: string;
  highest: Level;
  presetHighest: Level;
  health: boolean;
  readLine: string;
  writeLine: string | null;
}

export interface ConnectedApp {
  id: string;
  clientHost: string;
  verified: boolean;
  includeHealthConnect: boolean;
  connectedAt: string;
  lastUsedAt: string | null;
  areas: Levels | null;
  connector: 'main' | 'gym';
  stopsAt: string | null;
}

export interface ConnectedApps {
  sharing: boolean;
  apps: ConnectedApp[];
  areaTable: AreaRow[] | null;
}

export const GYM = 'gym';
export const LEVEL_WORD: Record<Level, string> = { none: 'Off', read: 'Read', write: 'Write' };
const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
export const isLevel = (v: unknown): v is Level => v === 'none' || v === 'read' || v === 'write';
const min = (a: Level, b: Level): Level => (RANK[a] <= RANK[b] ? a : b);
export const above = (a: Level, b: Level): boolean => RANK[a] > RANK[b];
export const levelOf = (levels: Levels, id: string): Level => levels[id] ?? 'none';
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** The server's area table, or null when it sends none (no controls then). Malformed rows are dropped. */
export function parseAreaTable(v: unknown): AreaRow[] | null {
  if (!Array.isArray(v)) return null;
  const rows: AreaRow[] = [];
  const seen = new Set<string>();
  for (const raw of v as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, label, highest, presetHighest, health, readLine, writeLine } = raw;
    if (!str(id, 64) || !str(label, 80) || !isLevel(highest) || !isLevel(presetHighest) || typeof health !== 'boolean' || !str(readLine, 300)) continue;
    if (writeLine !== null && !str(writeLine, 300)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({ id, label, highest, presetHighest: min(presetHighest, highest), health, readLine, writeLine: highest === 'write' ? (writeLine as string | null) : null });
  }
  return rows;
}

export function parseLevels(v: unknown): Levels {
  const out: Levels = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, l] of Object.entries(v as Record<string, unknown>)) if (isLevel(l)) out[k] = l;
  return out;
}

export const choicesFor = (row: AreaRow): Level[] => (['none', 'read', 'write'] as const).filter((l) => !above(l, row.highest));

export function presetLevels(preset: Preset, table: readonly AreaRow[], current: Levels): Levels {
  const next: Levels = { ...current };
  for (const a of table) {
    if (a.health) continue;
    next[a.id] = preset === 'read_only' ? min('read', a.highest) : a.presetHighest;
  }
  return next;
}

export function currentOption(levels: Levels, table: readonly AreaRow[]): Preset | 'custom' {
  const same = (p: Preset) => {
    const want = presetLevels(p, table, levels);
    return table.every((a) => a.health || levelOf(want, a.id) === levelOf(levels, a.id));
  };
  if (same('read_only')) return 'read_only';
  if (same('read_write_all')) return 'read_write_all';
  return 'custom';
}

export function changedAreas(from: Levels, to: Levels, table: readonly AreaRow[]): Levels {
  const out: Levels = {};
  for (const a of table) if (levelOf(to, a.id) !== levelOf(from, a.id)) out[a.id] = levelOf(to, a.id);
  return out;
}

export function raisesBetween(from: Levels, to: Levels, table: readonly AreaRow[]): { row: AreaRow; level: Level }[] {
  return table.filter((a) => above(levelOf(to, a.id), levelOf(from, a.id))).map((row) => ({ row, level: levelOf(to, row.id) }));
}

export const lineFor = (row: AreaRow, level: Level): string | null => (level === 'write' ? (row.writeLine ?? row.readLine) : level === 'read' ? row.readLine : null);

export const unknownAreas = (levels: Levels, table: readonly AreaRow[]): string[] =>
  Object.keys(levels).filter((k) => !table.some((a) => a.id === k) && levels[k] !== 'none');

/* ---------- the wire (app/src/features/claudeAccess/api.ts) ---------- */

export async function fetchConnectedApps(): Promise<ConnectedApps> {
  const body = await api<{ sharing: boolean; apps: unknown[]; areaTable?: unknown }>('GET', '/api/me/connected-apps');
  const apps: ConnectedApp[] = [];
  for (const raw of Array.isArray(body.apps) ? (body.apps as Record<string, unknown>[]) : []) {
    if (!raw || !str(raw.id, 200) || !str(raw.clientHost, 253) || typeof raw.connectedAt !== 'string') continue;
    apps.push({
      id: raw.id,
      clientHost: raw.clientHost,
      verified: raw.verified === true,
      includeHealthConnect: raw.includeHealthConnect === true,
      connectedAt: raw.connectedAt,
      lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt : null,
      areas: raw.areas === undefined ? null : parseLevels(raw.areas),
      connector: raw.connector === 'gym' ? 'gym' : 'main',
      stopsAt: typeof raw.stopsAt === 'string' ? raw.stopsAt.slice(0, 40) : null,
    });
  }
  return { sharing: body.sharing === true, apps, areaTable: parseAreaTable(body.areaTable) };
}

export const setSharing = (enabled: boolean) => api<{ sharing: boolean; revoked: number }>('PUT', '/api/me/mcp-sharing', { enabled });
export const disconnectApp = (id: string) => api('DELETE', `/api/me/connected-apps/${encodeURIComponent(id)}`);
export const disconnectAll = () => api<{ revoked: number }>('POST', '/api/me/connected-apps/revoke-all');

export type AccessResult = { ok: true; areas: Levels } | { ok: false; reason: 'gym_line_required' | 'invalid_areas' | 'too_many_tries' };

/** PATCH /api/me/connected-apps/:id: only the areas that change; a Gym raise carries gymLineShown. */
export async function setAccess(id: string, body: { areas?: Levels; preset?: Preset; gymLineShown?: true }): Promise<AccessResult> {
  try {
    const res = await apiPatch<{ areas: unknown }>(`/api/me/connected-apps/${encodeURIComponent(id)}`, body);
    return { ok: true, areas: parseLevels(res.areas) };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.code === 'gym_line_required') return { ok: false, reason: 'gym_line_required' };
      if (e.code === 'invalid_areas') return { ok: false, reason: 'invalid_areas' };
      if (e.status === 429) return { ok: false, reason: 'too_many_tries' };
    }
    throw e;
  }
}

export interface AccessChange {
  at: string;
  area: string;
  from: Level;
  to: Level;
  reason: string;
}

export async function fetchAccessHistory(id: string, before?: string): Promise<{ history: AccessChange[]; nextBefore: string | null }> {
  const q = new URLSearchParams({ limit: '50', ...(before ? { before } : {}) });
  const body = await api<{ history: unknown[]; nextBefore: string | number | null }>('GET', `/api/me/connected-apps/${encodeURIComponent(id)}/access-history?${q}`);
  const history: AccessChange[] = [];
  for (const h of (Array.isArray(body.history) ? body.history : []) as Record<string, unknown>[]) {
    if (h && typeof h.at === 'string' && str(h.area, 64) && isLevel(h.from) && isLevel(h.to) && typeof h.reason === 'string') {
      history.push({ at: h.at, area: h.area, from: h.from, to: h.to, reason: h.reason });
    }
  }
  return { history, nextBefore: body.nextBefore == null ? null : String(body.nextBefore) };
}

/** "just now", "5 min ago", "2 h ago", "3 days ago", or the date past a week. */
export function relativeWhen(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(t));
}
