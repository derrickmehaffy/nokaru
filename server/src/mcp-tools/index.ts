import { dayOffTools } from './days-off';
import { dayTagTools } from './day-tags';
import { gymTools } from './gym';
import { gymEditTools } from './gym-edit';
import { liveGymTools } from './live-gym';
import { mealWriteTools } from './meals-write';
import { monthReviewTools } from './month-review';
import { nutritionTools } from './nutrition';
import { recipeTools } from './recipes';
import { waterTools } from './water';
import { recipeWriteTools } from './recipes-write';
import { foodTools } from './food-tools';
import { foodProfileTools } from './food-profile';
import { goalTools } from './goal';
import { breakTools } from './breaks';
import { weightTools } from './weights';
import { workoutTools } from './workouts';

/**
 * Nokaru's tools for the Claude connector (spec §14, plan D6; writes: M7b). Each reads only the
 * calling user's own rows, and a write tool writes only through its own writer (lib/mcp-write.ts): a handler gets no `strapi`, only the context the registry injects
 * (SEC-034), whose readers src/lib/owned.ts binds to the grant (owner, tombstones, areas, Health
 * Connect). Lint is the backstop. src/index.ts registers them with the plugin's registry.
 */
export function nokaruTools() {
  // The main connector serves every tool; the live ones carry `connector: 'gym'`, so the gym connector
  // serves them too until its cutoff (mcp-one-connector.md §1, §7)
  return [...nutritionTools(), ...weightTools(), ...workoutTools(), ...gymTools(), ...dayOffTools(), ...dayTagTools(), ...mealWriteTools(), ...waterTools(), ...recipeTools(), ...recipeWriteTools(), ...foodTools(), ...foodProfileTools(), ...goalTools(), ...breakTools(), ...liveGymTools(), ...gymEditTools(), ...monthReviewTools()];
}
