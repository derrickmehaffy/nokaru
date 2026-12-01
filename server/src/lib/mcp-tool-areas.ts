import { allows, effectiveAreas, type Area } from './mcp-areas';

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
};

/** Whether a grant sees a tool: its areas, as stored on the grant this call verified. */
export function toolVisible(tool: { name: string }, grant: { includeHealthConnect: boolean; areas: unknown }): boolean {
  if (!Object.prototype.hasOwnProperty.call(TOOL_AREAS, tool.name)) return false;
  const needs = TOOL_AREAS[tool.name];
  const areas = effectiveAreas(grant.areas, grant.includeHealthConnect);
  if (needs.all && !needs.all.every((a) => allows(areas, a, 'read'))) return false;
  if (needs.any && !needs.any.some((a) => allows(areas, a, 'read'))) return false;
  if (needs.write && !needs.write.every((a) => allows(areas, a, 'write'))) return false;
  return true;
}
