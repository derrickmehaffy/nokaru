import { AREA_TABLE, allows, breakWritesOn, connectorOf, effectiveAreas, type Area, type Areas, type Connector } from './mcp-areas';

type Need = { all?: Area[]; any?: Area[]; write?: Area[] };

/**
 * The areas each Nokaru connector tool needs (mcp-write.md §1, §2.4; mcp-one-connector.md §4). Kept
 * out of src/mcp-tools: tool code never sees the areas (SEC-034); the readers and this list enforce
 * them.
 * - `all`: every one at `read`.
 * - `any`: a tool that combines areas runs when at least one is at `read`, and leaves the others'
 *   parts out.
 * - `write` (M7b): every one at `write`.
 * - `onGym`: what the gym connector needs instead, until its cutoff (it keeps its own rules).
 * Every tool is listed whatever the levels; one missing here is refused for every grant.
 */
export const TOOL_AREAS: Record<string, Need & { onGym?: Need }> = {
  get_today: { any: ['meals', 'targets', 'weights', 'gym', 'days_off', 'steps', 'day_tags', 'sensitive_tags'] },
  get_days: { any: ['meals', 'targets', 'days_off', 'steps'] },
  list_meals: { all: ['meals'] },
  get_targets: { all: ['targets'] },
  get_weights: { all: ['weights'] },
  // #961: workouts and bests from gym, the trend from weights; a part that's off is left out
  get_month_review: { any: ['gym', 'weights'] },
  list_workouts: { all: ['gym'] },
  get_next_session: { all: ['gym'] },
  get_gym: { all: ['gym'] },
  log_weight: { write: ['weights'] },
  mark_day_off: { write: ['days_off'] },
  // day-tags.md §4: either tag area reads (the rows are filtered to its keys); writes are neutral only
  get_day_tags: { any: ['day_tags', 'sensitive_tags'] },
  tag_day: { write: ['day_tags'] },
  untag_day: { write: ['day_tags'] },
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
  // mcp-one-connector.md §1: the live tools, at gym write on the main connector; what's open right
  // now is presence, so even reading it needs write there. The gym connector keeps read for it
  workout_status: { write: ['gym'], onGym: { all: ['gym'] } },
  log_set: { write: ['gym'] },
  do_later: { write: ['gym'] },
  rate_set: { write: ['gym'] },
  undo_last: { write: ['gym'] },
  // mcp-voice-control.md: more voice control, at gym write; find_lift reads only the public library
  start_workout: { write: ['gym'] },
  end_workout: { write: ['gym'] },
  skip_lift: { write: ['gym'] },
  set_next_weight: { write: ['gym'] },
  add_lift: { write: ['gym'] },
  find_lift: { all: ['gym'] },
  // profile.md `pushupRung`
  get_pushup_rung: { all: ['gym'] },
  set_pushup_rung: { write: ['gym'] },
  // #960
  set_recipe_favorite: { write: ['recipes'] },
  set_recipe_hidden: { write: ['recipes'] },
  // gym.md "Setup notes"
  set_setup_note: { write: ['gym'] },
  // mcp-past-sets.md: editing a finished session's sets
  add_past_set: { write: ['gym'] },
  update_past_set: { write: ['gym'] },
  remove_past_set: { write: ['gym'] },
  // mcp-past-sets.md §7: a past session's lift changed, or a lift added
  change_past_lift: { write: ['gym'] },
  add_past_lift: { write: ['gym'] },
  // mcp-food-tools.md §1: usuals are meal data; My foods their own opt-in area; logging a My food
  // needs meals write and foods read
  list_usuals: { all: ['meals'] },
  save_usual: { write: ['meals'] },
  update_usual: { write: ['meals'] },
  delete_usual: { write: ['meals'] },
  log_usual: { write: ['meals'] },
  list_foods: { all: ['foods'] },
  create_food: { write: ['foods'] },
  update_food: { write: ['foods'] },
  delete_food: { write: ['foods'] },
  log_food: { write: ['meals'], all: ['foods'] },
  // mcp-food-profile.md §3–§4: a health area, opt-in, masked while the eating-disorder setting is on
  get_food_profile: { all: ['food_profile'] },
  update_food_profile: { write: ['food_profile'] },
  // mcp-set-goal.md §3: its own opt-in health area; reading the goal stays on targets
  set_goal: { write: ['goal'] },
  // mcp-plan-break.md §1: days off; plan_break behind BREAK_WRITES_LIVE (below)
  list_breaks: { all: ['days_off'] },
  plan_break: { write: ['days_off'] },
};

/**
 * Tools not listed at all while an area is at `none` (mcp-food-tools.md §1): nothing a grant without
 * My foods sees, a tool list or an off sentence, says they exist. Every other tool is listed whatever
 * the levels (mcp-one-connector.md §4).
 */
export const HIDDEN_AT_NONE: Record<string, Area> = {
  list_foods: 'foods',
  create_food: 'foods',
  update_food: 'foods',
  delete_food: 'foods',
  log_food: 'foods',
  get_food_profile: 'food_profile',
  update_food_profile: 'food_profile',
  set_goal: 'goal',
};

/** Whether a grant's tool list shows a tool (registry.setListCheck). */
/** Tools behind a code switch that's off: not listed, so not served (a call is an unknown tool). */
export const SWITCHED_OFF_NOW = (name: string): boolean => name === 'plan_break' && !breakWritesOn();

export function toolListed(tool: { name: string }, grant: { includeHealthConnect: boolean; areas: unknown; connector?: string }): boolean {
  // mcp-plan-break.md §1: unlisted (so not served) until BREAK_WRITES_LIVE
  if (SWITCHED_OFF_NOW(tool.name)) return false;
  const area = HIDDEN_AT_NONE[tool.name];
  if (!area) return true;
  const connector = connectorOf(grant.connector);
  return allows(effectiveAreas(grant.areas, grant.includeHealthConnect, connector), area, 'read');
}

/** An area's fixed display name (the app's toggle label), for the off answer and the descriptions. */
const nameOf = (area: Area): string => AREA_TABLE.find((row) => row.id === area)?.label ?? area.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The fixed sentences of an off area (mcp-one-connector.md §4): no user data, never a raise offered. */
export const offWrite = (area: Area) => `${nameOf(area)} changes are off. Turn them on in Nokaru › Settings › Claude access.`;
export const offRead = (area: Area) => `${nameOf(area)} is off for Claude. Turn it on in Nokaru › Settings › Claude access.`;

const needOn = (tool: string, connector: Connector): Need | null => {
  if (!Object.prototype.hasOwnProperty.call(TOOL_AREAS, tool)) return null;
  const need = TOOL_AREAS[tool];
  return connector === 'gym' && need.onGym ? need.onGym : need;
};

/**
 * Whether a grant may call a tool (mcp-one-connector.md §4): null when it may, else the first area
 * that's off and its fixed sentence. Its areas as stored on the grant this call verified, on its own
 * connector (mcp-live-gym.md §7). The registry lists every tool and runs this before anything else.
 */
export function toolAreaOff(tool: { name: string }, grant: { includeHealthConnect: boolean; areas: unknown; connector?: string }): { area: string; say: string } | null {
  const connector = connectorOf(grant.connector);
  const need = needOn(tool.name, connector);
  if (!need) return { area: 'none', say: 'This is off for Claude.' };
  const areas: Areas = effectiveAreas(grant.areas, grant.includeHealthConnect, connector);
  const write = need.write?.find((a) => !allows(areas, a, 'write'));
  if (write) return { area: write, say: offWrite(write) };
  const all = need.all?.find((a) => !allows(areas, a, 'read'));
  if (all) return { area: all, say: offRead(all) };
  if (need.any && !need.any.some((a) => allows(areas, a, 'read'))) return { area: need.any[0], say: offRead(need.any[0]) };
  return null;
}

/** What a tool needs, said in its description so Claude can name the toggle ("Needs Gym: write in Nokaru."). */
export function needsLine(tool: string): string {
  const need = needOn(tool, 'main');
  if (!need) return '';
  if (need.write?.length) return `Needs ${need.write.map((a) => `${nameOf(a)}: write`).join(' and ')} in Nokaru.`;
  if (need.all?.length) return `Needs ${need.all.map((a) => `${nameOf(a)}: read`).join(' and ')} in Nokaru.`;
  if (need.any?.length) return `Needs at least one of ${need.any.map(nameOf).join(', ')} at read in Nokaru; the parts that are off are left out.`;
  return '';
}
