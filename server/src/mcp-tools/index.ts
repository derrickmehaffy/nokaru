import { gymTools } from './gym';
import { nutritionTools } from './nutrition';
import { weightTools } from './weights';
import { workoutTools } from './workouts';

/**
 * Nokaru's read-only tools for the Claude connector (spec §14, plan D6). Each reads only the
 * calling user's own rows: a handler gets no `strapi`, only the context the registry injects
 * (SEC-034), whose readers src/lib/owned.ts binds to the grant (owner, tombstones, areas, Health
 * Connect). Lint is the backstop. src/index.ts registers them with the plugin's registry.
 */
export function nokaruTools() {
  return [...nutritionTools(), ...weightTools(), ...workoutTools(), ...gymTools()];
}
