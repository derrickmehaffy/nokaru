import { allows, connectorOf, effectiveAreas, type Area } from './mcp-areas';
import { pushupRungOn } from './pushup-rung';

/**
 * The areas each Nokaru connector tool reads (mcp-write.md §1, §2.4). Kept out of src/mcp-tools:
 * tool code never sees the areas (SEC-034); the readers and this list enforce them.
 * - `all`: every one must be granted at `read` for the tool to be listed.
 * - `any`: a tool that combines areas is listed when at least one is granted, and leaves the
 *   others' parts out.
 * - `write` (M7b): every one must be granted at `write`.
 * A tool missing here is never listed.
 */
export const TOOL_AREAS: Record<string, { all?: Area[]; any?: Area[]; write?: Area[] }> = {
  get_today: { any: ['meals', 'targets', 'weights', 'gym', 'days_off', 'steps'] },
  get_days: { any: ['meals', 'targets', 'days_off', 'steps'] },
  list_meals: { all: ['meals'] },
  get_targets: { all: ['targets'] },
  get_weights: { all: ['weights'] },
  list_workouts: { all: ['gym'] },
  get_next_session: { all: ['gym'] },
  get_gym: { all: ['gym'] },
  log_weight: { write: ['weights'] },
  mark_day_off: { write: ['days_off'] },
  log_meal: { write: ['meals'] },
  update_meal: { write: ['meals'] },
  delete_meal: { write: ['meals'] },
  list_water: { all: ['water'] },
  log_water: { write: ['water'] },
  // mcp-recipes.md §2: "made before" from meals is added only when meals is granted too
  find_recipes: { all: ['recipes'] },
  get_recipe: { all: ['recipes'] },
  // mcp-recipes.md §4: the user's own recipes, at write
  create_recipe: { write: ['recipes'] },
  update_recipe: { write: ['recipes'] },
  delete_recipe: { write: ['recipes'] },
  // mcp-live-gym.md §6: the gym connector's tools (the registry lists them only there)
  workout_status: { all: ['gym'] },
  log_set: { write: ['gym'] },
  do_later: { write: ['gym'] },
  undo_last: { write: ['gym'] },
  // profile.md `pushupRung`: main connector only, and only while NOKARU_PUSHUP_RUNG is on (FLAGGED_TOOLS)
  get_pushup_rung: { all: ['gym'] },
  set_pushup_rung: { write: ['gym'] },
};

/** Tools listed only while their feature's flag is on: off, no grant sees or can call them. */
const FLAGGED_TOOLS: Record<string, () => boolean> = { get_pushup_rung: () => pushupRungOn(), set_pushup_rung: () => pushupRungOn() };

/** Whether a grant sees a tool: its areas, as stored on the grant this call verified. */
export function toolVisible(tool: { name: string }, grant: { includeHealthConnect: boolean; areas: unknown; connector?: string }): boolean {
  if (!Object.prototype.hasOwnProperty.call(TOOL_AREAS, tool.name)) return false;
  if (Object.prototype.hasOwnProperty.call(FLAGGED_TOOLS, tool.name) && !FLAGGED_TOOLS[tool.name]()) return false;
  const needs = TOOL_AREAS[tool.name];
  // The levels on the grant's own connector: gym write exists only on the gym one (mcp-live-gym.md §7)
  const areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connectorOf(grant.connector));
  if (needs.all && !needs.all.every((a) => allows(areas, a, 'read'))) return false;
  if (needs.any && !needs.any.some((a) => allows(areas, a, 'read'))) return false;
  if (needs.write && !needs.write.every((a) => allows(areas, a, 'write'))) return false;
  return true;
}
