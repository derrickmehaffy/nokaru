/**
 * "What it looks like ↗": an image search for each exercise in the library (owner decision, in
 * place of pictures). The engine is DuckDuckGo, which doesn't track. The query is a fixed,
 * curated string per exercise id: a machine by the machine's name, anything else by the move
 * plus "exercise". Never user or gym data (no gym name, no weights): only these strings.
 */
import { Linking } from 'react-native';

export const IMAGE_SEARCH_HOST = 'duckduckgo.com';

/** One query per library id (@nokaru/shared EXERCISE_LIBRARY, 34 ids; a test checks they match). */
export const IMAGE_QUERIES: Readonly<Record<string, string>> = Object.freeze({
  // The plan's machines and their swaps
  'leg-press': 'leg press machine',
  'goblet-squat': 'goblet squat to bench exercise',
  'box-squat-bw': 'bodyweight box squat exercise',
  'chest-press': 'seated chest press machine',
  'db-bench': 'dumbbell bench press exercise',
  'incline-pushup': 'incline push-up exercise',
  'seated-row': 'seated row machine',
  'db-row': 'one arm dumbbell row exercise',
  'cable-row': 'seated cable row machine',
  'band-row': 'resistance band seated row exercise',
  'lat-pulldown': 'lat pulldown machine',
  'assisted-pullup': 'assisted pull-up machine',
  'cable-pulldown-1arm': 'single arm cable pulldown exercise',
  'db-pullover': 'dumbbell pullover exercise',
  'band-pulldown': 'resistance band lat pulldown exercise',
  'seated-leg-curl': 'seated leg curl machine',
  'lying-leg-curl': 'lying leg curl machine',
  'db-rdl': 'dumbbell romanian deadlift exercise',
  'glute-bridge': 'glute bridge exercise',
  'shoulder-press': 'seated shoulder press machine',
  'db-shoulder-press': 'seated dumbbell shoulder press exercise',
  'high-incline-db-press': 'high incline dumbbell press exercise',
  'standing-db-press': 'standing dumbbell shoulder press exercise',
  'band-overhead-press': 'resistance band overhead press exercise',
  // Cardio
  'warmup-bike': 'stationary exercise bike',
  'finisher-easy': 'stationary exercise bike',
  'incline-walk': 'incline treadmill walking',
  // Core and stretches
  'core-stretch-finisher': 'beginner core and stretching exercises',
  'dead-bug': 'dead bug exercise',
  'bird-dog': 'bird dog exercise',
  plank: 'front plank exercise',
  'hip-flexor': 'half kneeling hip flexor stretch',
  'doorway-chest': 'doorway chest stretch',
  hamstring: 'seated hamstring stretch',
});

const BASE = `https://${IMAGE_SEARCH_HOST}/?q=`;
const SUFFIX = '&iax=images&ia=images';

/** The image search URL for a query: a constant base, the query encoded whole into `q`. */
export function searchUrl(query: string): string {
  return `${BASE}${encodeURIComponent(query)}${SUFFIX}`;
}

/** The image search URL for an exercise id, or null for an id without a query. */
export function imageSearchUrl(exerciseId: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(IMAGE_QUERIES, exerciseId)) return null;
  return searchUrl(IMAGE_QUERIES[exerciseId]);
}

/**
 * The cardio cards show the gym's machine (shared selectCardio: bike, elliptical, treadmill, or a
 * brisk walk with no machine), so their link searches for that machine. Fixed strings, keyed by
 * the shared cardio equipment ids (a test checks they cover the cardio preference).
 */
export const MACHINE_QUERIES: Readonly<Record<string, string>> = Object.freeze({
  bike: 'stationary exercise bike',
  elliptical: 'elliptical trainer machine',
  treadmill: 'incline treadmill walking',
  'brisk-walk-or-march': 'marching in place exercise',
});

/** How a cardio machine is named in the link's spoken label ("Search images of exercise bike, opens browser"). */
export const MACHINE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  bike: 'exercise bike',
  elliptical: 'elliptical trainer',
  treadmill: 'treadmill',
  'brisk-walk-or-march': 'brisk walking',
});

/** The image search URL for a cardio machine id, or null for one without a query. */
export function machineSearchUrl(machine: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(MACHINE_QUERIES, machine)) return null;
  return searchUrl(MACHINE_QUERIES[machine]);
}

/** Opens a URL from searchUrl in the browser: only ever https on IMAGE_SEARCH_HOST. */
function openSearch(url: string | null): void {
  if (!url) return;
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.host !== IMAGE_SEARCH_HOST) return;
  void Linking.openURL(url).catch(() => undefined);
}

/** Opens a cardio machine's image search. */
export function openMachineSearch(machine: string): void {
  openSearch(machineSearchUrl(machine));
}

/** Opens the exercise's image search in the browser: only ever an https URL on IMAGE_SEARCH_HOST. */
export function openImageSearch(exerciseId: string): void {
  openSearch(imageSearchUrl(exerciseId));
}
