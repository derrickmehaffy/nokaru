/**
 * Per-area access for a connected app (M7, docs/contracts/mcp-write.md §1–2): each area is
 * `none`, `read` or `write`. `ceiling` is what the user consented to in Claude; the app moves each
 * area anywhere from `none` up to it (above it: "Reconnect in Claude to allow"). Presets never
 * touch the health-sensitive areas, which change only one at a time in Advanced.
 */
import { serverHasMcpRecipes, serverHasMcpRecipesArea, serverHasMcpWater } from '@/features/appConfig/appConfig';

export type Level = 'none' | 'read' | 'write';
export type Levels = Record<string, Level>;

export interface AreaInfo {
  id: string;
  label: string;
  highest: Level;
  health: boolean;
  /** What a raise to read / write lets Claude do, in plain words (the confirm). */
  readWords: string;
  writeWords?: string;
}

/** The fixed table (spec §1), in display order. */
export const AREAS: readonly AreaInfo[] = [
  { id: 'meals', label: 'Meals', highest: 'write', health: false, readWords: 'see your meals', writeWords: 'log meals, and change or delete them' },
  { id: 'weights', label: 'Weights', highest: 'write', health: false, readWords: 'see your weigh-ins', writeWords: 'log weigh-ins' },
  { id: 'days_off', label: 'Days off', highest: 'write', health: false, readWords: 'see your days off', writeWords: 'mark days off' },
  { id: 'gym', label: 'Gym', highest: 'read', health: false, readWords: 'see your gym sessions' },
  { id: 'checkins', label: 'Check-ins', highest: 'read', health: false, readWords: 'see your weekly check-ins' },
  { id: 'steps', label: 'Steps', highest: 'read', health: false, readWords: 'see your steps' },
  // `write` only once the server's connector logs water (app-config `mcpWater`, #578): see live()
  { id: 'water', label: 'Water', highest: 'read', health: false, readWords: 'see your water', writeWords: 'log water' },
  // Write (add, edit, delete your own) only on a server with the recipe write tools: see live()
  { id: 'recipes', label: 'Recipes', highest: 'read', health: false, readWords: 'see your recipes and the recipe library', writeWords: 'add, change and delete your own recipes' },
  { id: 'targets', label: 'Targets', highest: 'read', health: false, readWords: 'see your targets' },
  { id: 'health_connect', label: 'Health Connect data', highest: 'read', health: true, readWords: 'see data from Health Connect' },
  { id: 'hurt_reports', label: 'Hurt reports', highest: 'read', health: true, readWords: 'see when something hurt in a session' },
];

/**
 * The areas this server has: Recipes only when app-config says `mcpRecipesArea: true` (#627). A server
 * without it refuses any levels change carrying a `recipes` key (400 invalid_areas), so presets, the
 * confirm and the rows all go through this list, never through AREAS.
 */
export function shownAreas(): readonly AreaInfo[] {
  return (serverHasMcpRecipesArea() ? AREAS : AREAS.filter((a) => a.id !== 'recipes')).map(live);
}

/**
 * An area as this server has it. Recipes goes up to `write` only when app-config says
 * `mcpRecipes: true` (#650, the recipe write tools), and Water only when it says `mcpWater: true`
 * (mcp-write.md req. 22, #578); before that the server's highest is `read`, and offering Write would
 * only ever show "Reconnect in Claude to allow".
 */
function live(a: AreaInfo): AreaInfo {
  if (a.id === 'recipes' && serverHasMcpRecipes()) return { ...a, highest: 'write' };
  if (a.id === 'water' && serverHasMcpWater()) return { ...a, highest: 'write' };
  return a;
}

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
export const isLevel = (v: unknown): v is Level => v === 'none' || v === 'read' || v === 'write';
const min = (a: Level, b: Level): Level => (RANK[a] <= RANK[b] ? a : b);
export const above = (a: Level, b: Level): boolean => RANK[a] > RANK[b];

const info = (id: string) => {
  const a = AREAS.find((x) => x.id === id);
  return a && live(a);
};
export const levelOf = (levels: Levels, id: string): Level => levels[id] ?? 'none';

/** The levels an area can be set to in the app: up to its highest; those above the ceiling are shown disabled. */
export function choicesFor(id: string, ceiling: Levels): { level: Level; allowed: boolean }[] {
  const highest = info(id)?.highest ?? 'read';
  return (['none', 'read', 'write'] as const)
    .filter((l) => !above(l, highest))
    .map((level) => ({ level, allowed: !above(level, levelOf(ceiling, id)) }));
}

export type Preset = 'read_only' | 'read_write_all';

/** A preset's levels within the ceiling. Health areas are left exactly as they are. */
export function applyPreset(preset: Preset, current: Levels, ceiling: Levels): Levels {
  const next: Levels = { ...current };
  for (const a of shownAreas()) {
    if (a.health) continue;
    const want: Level = preset === 'read_only' ? 'read' : a.highest;
    next[a.id] = min(min(want, a.highest), levelOf(ceiling, a.id));
  }
  return next;
}

/** Which of the three options the levels are: a preset they exactly match, else Custom. */
export function currentOption(levels: Levels, ceiling: Levels): Preset | 'custom' {
  const same = (p: Preset) => shownAreas().filter((a) => !a.health).every((a) => levelOf(applyPreset(p, levels, ceiling), a.id) === levelOf(levels, a.id));
  const anyWrite = shownAreas().some((a) => levelOf(levels, a.id) === 'write');
  if (anyWrite && same('read_write_all')) return 'read_write_all';
  if (same('read_only')) return 'read_only';
  return 'custom';
}

/** Whether a preset would change anything the ceiling allows (no write in the ceiling: "Read & write all" needs a reconnect). */
export function presetReachable(preset: Preset, ceiling: Levels): boolean {
  if (preset === 'read_only') return true;
  return shownAreas().some((a) => !a.health && a.highest === 'write' && levelOf(ceiling, a.id) === 'write');
}

/** The areas that would go up from `from` to `to` (a raise needs a confirm, and maybe step-up). */
export function raisesBetween(from: Levels, to: Levels): { id: string; level: Level }[] {
  return shownAreas().filter((a) => above(levelOf(to, a.id), levelOf(from, a.id))).map((a) => ({ id: a.id, level: levelOf(to, a.id) }));
}

/** The plain-words confirm for raises: "Claude will be able to log meals, and change or delete them, and log weigh-ins." */
export function raiseWords(raises: { id: string; level: Level }[], client: string): string {
  const parts = raises.map((r) => {
    const a = info(r.id);
    if (!a) return null;
    return r.level === 'write' ? (a.writeWords ?? a.readWords) : a.readWords;
  });
  const list = parts.filter((p): p is string => !!p);
  if (!list.length) return '';
  const joined = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  return `${client} will be able to ${joined}.`;
}

/** Parses the server's levels: known areas with valid levels only (unknown ones are kept as read-only "other" by the screen). */
export function parseLevels(v: unknown): Levels {
  const out: Levels = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, l] of Object.entries(v as Record<string, unknown>)) if (isLevel(l)) out[k] = l;
  return out;
}

/** Areas the server sent that this app doesn't know (a newer server): shown, never raised. */
export const unknownAreas = (levels: Levels): string[] => Object.keys(levels).filter((k) => !info(k));
