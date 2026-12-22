/**
 * Per-area access for a connected app (docs/contracts/mcp-one-connector.md §3): each area is
 * `none`, `read` or `write`, up to the area's highest, set here in the app at any time with no
 * reconnect. The rows come from the server's `areaTable` (labels, highest levels and the one line
 * under each toggle), so a new area needs no app release. Presets never touch the health areas and
 * never raise an area above its `presetHighest` (Gym stops at read).
 */
import { z } from 'zod';

export type Level = 'none' | 'read' | 'write';
export type Levels = Record<string, Level>;
export type Preset = 'read_only' | 'read_write_all';

/** One row of the server's area table, in display order. */
export interface AreaRow {
  id: string;
  label: string;
  highest: Level;
  /** The most `read_write_all` sets: none for health areas, read for Gym, highest elsewhere. */
  presetHighest: Level;
  health: boolean;
  /** What read lets Claude do. */
  readLine: string;
  /** What write lets Claude do; null where the highest is read. */
  writeLine: string | null;
}

/** The area Claude's presence data needs a shown line to raise (§3 "Raising Gym needs the 1.9 line"). */
export const GYM = 'gym';

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
export const isLevel = (v: unknown): v is Level => v === 'none' || v === 'read' || v === 'write';
const min = (a: Level, b: Level): Level => (RANK[a] <= RANK[b] ? a : b);
export const above = (a: Level, b: Level): boolean => RANK[a] > RANK[b];
export const levelOf = (levels: Levels, id: string): Level => levels[id] ?? 'none';

const LevelSchema = z.enum(['none', 'read', 'write']);
const RowSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  highest: LevelSchema,
  presetHighest: LevelSchema,
  health: z.boolean(),
  readLine: z.string().min(1).max(300),
  writeLine: z.string().min(1).max(300).nullable(),
});

/**
 * The server's area table, or null when it sends none (a server from before the one connector:
 * the screen then shows the levels without controls). A malformed row is dropped, and a
 * `presetHighest` above `highest` is held to it.
 */
export function parseAreaTable(v: unknown): AreaRow[] | null {
  if (!Array.isArray(v)) return null;
  const rows: AreaRow[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    const r = RowSchema.safeParse(raw);
    if (!r.success || seen.has(r.data.id)) continue;
    seen.add(r.data.id);
    const row = r.data;
    rows.push({ ...row, presetHighest: min(row.presetHighest, row.highest), writeLine: row.highest === 'write' ? row.writeLine : null });
  }
  return rows;
}

/**
 * Areas with no read level: a write-only tool and nothing to read (mcp-set-goal.md §1, `goal`: none
 * or write). The table can't say so yet, so the app knows these by id.
 */
export const WRITE_ONLY_AREAS: ReadonlySet<string> = new Set(['goal']);

/** The levels an area's toggle offers: none up to its highest (none and write only, for a write-only area). */
export const choicesFor = (row: AreaRow): Level[] =>
  (['none', 'read', 'write'] as const).filter((l) => !above(l, row.highest) && !(l === 'read' && WRITE_ONLY_AREAS.has(row.id)));

/**
 * A preset's levels for every non-health area: read, capped at the area's `presetHighest`, for
 * `read_only`; the `presetHighest` for `read_write_all`. Health areas keep their level.
 */
export function presetLevels(preset: Preset, table: readonly AreaRow[], current: Levels): Levels {
  const next: Levels = { ...current };
  for (const a of table) {
    if (a.health) continue;
    // Every preset stops at the area's presetHighest (mcp-food-tools.md §1): My foods' is none, so no preset raises it
    next[a.id] = preset === 'read_only' ? min('read', a.presetHighest) : a.presetHighest;
  }
  return next;
}

/** Which preset the levels exactly match among the non-health areas, else custom. */
export function currentOption(levels: Levels, table: readonly AreaRow[]): Preset | 'custom' {
  const same = (p: Preset) => {
    const want = presetLevels(p, table, levels);
    return table.every((a) => a.health || levelOf(want, a.id) === levelOf(levels, a.id));
  };
  // Where no area goes above read, the two presets are the same levels: call it read only
  if (same('read_only')) return 'read_only';
  if (same('read_write_all')) return 'read_write_all';
  return 'custom';
}

/** Only the areas whose level differs (the PATCH is a merge, §3: send only what changes). */
export function changedAreas(from: Levels, to: Levels, table: readonly AreaRow[]): Levels {
  const out: Levels = {};
  for (const a of table) if (levelOf(to, a.id) !== levelOf(from, a.id)) out[a.id] = levelOf(to, a.id);
  return out;
}

/** The areas that would go up, in table order, with the level they'd go to. */
export function raisesBetween(from: Levels, to: Levels, table: readonly AreaRow[]): { row: AreaRow; level: Level }[] {
  return table.filter((a) => above(levelOf(to, a.id), levelOf(from, a.id))).map((row) => ({ row, level: levelOf(to, row.id) }));
}

/** The line for an area at a level: its write line at write (falling back to read), its read line at read. */
export const lineFor = (row: AreaRow, level: Level): string | null => (level === 'write' ? (row.writeLine ?? row.readLine) : level === 'read' ? row.readLine : null);

/** Parses the server's levels: valid levels only. */
export function parseLevels(v: unknown): Levels {
  const out: Levels = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, l] of Object.entries(v as Record<string, unknown>)) if (isLevel(l)) out[k] = l;
  return out;
}

/** Areas a connection has that the table doesn't list (no toggle: shown as they are, never changed). */
export const unknownAreas = (levels: Levels, table: readonly AreaRow[]): string[] =>
  Object.keys(levels).filter((k) => !table.some((a) => a.id === k) && levels[k] !== 'none');
