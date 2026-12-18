/**
 * Regenerates src/shared/gym/library.ts from the exercise library research data, by default the
 * in-repo fixture tests/fixtures/gym/exercise-library.json (the research file, copied in verbatim).
 * Run: `node scripts/generate-exercise-library.mjs [--src <path>] [--out <path>] [--equipment <path>]
 * [--muscles <path>]` (a test writes to a temporary --out and checks library.ts matches).
 *
 * The output is the research file plus two fields on every main exercise and swap. The first is
 * `muscleMap` ({ primary, secondary } muscle groups, P5), from tests/fixtures/gym/muscle-map.json
 * (docs/reference/muscle-map.md §2); an exercise with no map, or a group the file doesn't list, stops
 * the run. The second is the derived `load`:
 * - `band`: it needs resistance bands;
 * - `assisted`: it needs a counterweight-assisted machine (the weight is assistance: more is easier);
 * - `bodyweight`: it needs nothing beyond the floor, a bench, a chair, a pull-up bar or a dip station
 *   (the body is the load);
 * - `external`: anything else (a machine, a cable, dumbbells).
 * It is derived from the equipment families each exercise needs in tests/fixtures/gym/gym-equipment.json.
 * An exercise with no requirements entry stops the run, so a new one is classified by a person,
 * never by default.
 *
 * The lift catalogue (`catalog[]`, docs/contracts/gym.md "Lift library", 1.9): a `{ ref, bodyArea }`
 * entry copies a lift the file already defines (a strength exercise, a swap or a core move) and may
 * add fields it lacks, never override one; any other entry is a new lift. Every entry also gets
 * `load`, `muscleMap` and `equipmentFamily` (its requirements' families). A duplicate id, an unknown
 * ref, a missing field, a bad bodyArea, tierNote, stop sign or repRange stops the run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SRC = 'tests/fixtures/gym/exercise-library.json';
const EQUIPMENT = 'tests/fixtures/gym/gym-equipment.json';
const MUSCLES = 'tests/fixtures/gym/muscle-map.json';
const at = process.argv.indexOf('--src');
const src = at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : DEFAULT_SRC;
const srcPath = path.resolve(appDir, src);
const outAt = process.argv.indexOf('--out');
const outPath = outAt >= 0 && process.argv[outAt + 1] ? path.resolve(process.argv[outAt + 1]) : path.join(appDir, 'src/shared/gym/library.ts');
// The header names the file as the repo sees it (relative to server/), never a path outside it
const shown = path.relative(appDir, srcPath).startsWith('..') ? path.basename(srcPath) : path.relative(appDir, srcPath);
/** `--equipment` and `--muscles` point at other copies (tests only). */
const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(appDir, fallback);
};
const source = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
const { requirements } = JSON.parse(fs.readFileSync(arg('--equipment', EQUIPMENT), 'utf8'));
const muscles = JSON.parse(fs.readFileSync(arg('--muscles', MUSCLES), 'utf8'));

const muscleMapOf = (id) => {
  const map = muscles.maps[id];
  if (!map) throw new Error(`muscle-map.json has no map for ${id}: map it by hand (docs/reference/muscle-map.md)`);
  for (const group of [...map.primary, ...map.secondary]) {
    if (!muscles.groups.includes(group)) throw new Error(`muscle-map.json: ${id} names an unknown group ${group}`);
  }
  return { primary: map.primary, secondary: map.secondary };
};

/** Families that carry no load of their own: the body is the load (a pull-up bar and a dip station since 1.9). */
// ab-wheel: the kneeling rollout is body weight (Research's additions, Security's condition 2)
const NO_LOAD = new Set(['bench', 'pullup-bar', 'dip-station', 'ab-wheel']);

/** Counterweight-assisted machine families: the weight on the stack is help, not load. */
const ASSISTED = new Set(['assisted-pullup']);

const loadOf = (id) => {
  const needs = requirements[id];
  if (!needs) throw new Error(`gym-equipment.json has no requirements for ${id}: classify it by hand`);
  const families = needs.map(([family]) => family);
  if (families.includes('bands')) return 'band';
  if (families.some((f) => ASSISTED.has(f))) return 'assisted';
  if (families.every((f) => NO_LOAD.has(f))) return 'bodyweight';
  return 'external';
};

const withLoad = (entry) => {
  const out = {};
  // `load` and `muscleMap` go right after `equipment`, where a reader looks for them
  for (const [k, v] of Object.entries(entry)) {
    out[k] = v;
    if (k === 'equipment') {
      out.load = loadOf(entry.id);
      out.muscleMap = muscleMapOf(entry.id);
    }
  }
  return out;
};

const exercises = source.exercises.map((e) => ({ ...withLoad(e), swaps: (e.swaps ?? []).map(withLoad) }));

// ——— The lift catalogue (docs/contracts/gym.md "Lift library") ———

/** The fields every catalogue entry has once its ref is resolved. */
const CATALOG_FIELDS = ['id', 'name', 'equipment', 'category', 'pattern', 'muscles', 'warmupSet', 'cues', 'commonMistake', 'stopSigns', 'imageId', 'bodyArea'];
const BODY_AREAS = ['legs', 'glutes-hips', 'chest', 'back', 'shoulders', 'arms', 'core'];

/** Every id the research file defines, wherever it is: a catalogue id may not reuse one. */
const definedIds = [
  source.program?.id,
  ...source.exercises.flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)]),
  ...(source.cardio ?? []).map((c) => c.id),
  ...(source.accessory ?? []).flatMap((a) => [a.id, ...(a.core ?? []).map((m) => m.id), ...(a.stretches ?? []).map((m) => m.id)]),
].filter((id) => typeof id === 'string');
const seen = new Set();
for (const id of definedIds) {
  if (seen.has(id)) throw new Error(`exercise-library.json defines ${id} twice`);
  seen.add(id);
}

/** The lifts a ref may point at: strength mains, their swaps, and the finisher's core moves (never cardio or stretches). */
const LIFTS = new Map([
  ...exercises.filter((e) => e.category === 'strength').flatMap((e) => {
    const { swaps, ...main } = e;
    return [[e.id, main], ...swaps.map((s) => [s.id, s])];
  }),
  ...(source.accessory ?? []).flatMap((a) => (a.core ?? []).map((m) => [m.id, m])),
]);

/**
 * A path like `tierNotes.barbell-compound` inside `readiness` (two parts at least) that ends at a note:
 * a string, or one note per tier (an object of strings). A whole section (`tiers`) isn't a note.
 */
const inReadiness = (key) => {
  const parts = key.split('.');
  if (parts.length < 2) return false;
  const value = parts.reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), source.readiness);
  if (typeof value === 'string') return value.trim().length > 0;
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).length > 0 && Object.values(value).every((v) => typeof v === 'string');
};

/** The keys a catalogue entry may carry (a ref: `ref` plus additions): the main-exercise fields and the optional ones. */
const CATALOG_INPUT_KEYS = new Set([...CATALOG_FIELDS, 'repRange', 'startingLoad', 'tierNote']);
/** A new lift's id: lowercase words joined by hyphens, never `user` (the user-exercise sentinel, Security on #744). */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The families an exercise needs, in requirement order, each once. */
const familiesOf = (id) => [...new Set(requirements[id].map(([family]) => family))];

const catalogEntry = (raw, i) => {
  const where = `catalog[${i}]`;
  // `load`, `muscleMap` and `equipmentFamily` are derived, never written (QA 3 on #744); any key
  // outside the allow-list is a typo (`tierNotes`) or a field the contract doesn't offer
  for (const k of Object.keys(raw)) {
    if (k === 'ref') continue;
    if (k === 'load' || k === 'muscleMap' || k === 'equipmentFamily') throw new Error(`${where}: ${k} is derived by the generator, never written`);
    if (!CATALOG_INPUT_KEYS.has(k)) throw new Error(`${where}: unknown field ${k}`);
  }
  let entry;
  if ('ref' in raw) {
    const def = LIFTS.get(raw.ref);
    if (!def) throw new Error(`${where}: ref ${raw.ref} isn't a lift the library defines (a strength exercise, a swap or a core move)`);
    const { ref, ...adds } = raw;
    for (const k of Object.keys(adds)) if (k !== 'bodyArea' && Object.hasOwn(def, k)) throw new Error(`${where}: ref ${ref} may add fields, never override ${k}`);
    // A core move's single `cue` and `dose` belong to the finisher, not to the lift
    const { cue: _cue, dose: _dose, ...base } = def;
    entry = { ...base, ...adds };
  } else {
    if (typeof raw.id !== 'string' || !SLUG.test(raw.id) || raw.id === 'user') throw new Error(`${where}: id must be lowercase words joined by hyphens (and never user)`);
    if (seen.has(raw.id)) throw new Error(`${where}: ${raw.id} is already defined`);
    entry = raw;
  }
  for (const f of CATALOG_FIELDS) if (!Object.hasOwn(entry, f)) throw new Error(`${where} (${entry.id}): missing ${f}`);
  if (typeof entry.name !== 'string' || !entry.name.trim()) throw new Error(`${where} (${entry.id}): name is empty`);
  if (!Array.isArray(entry.cues) || entry.cues.length === 0 || entry.cues.some((c) => typeof c !== 'string' || !c.trim())) throw new Error(`${where} (${entry.id}): cues must be one or more lines`);
  if (!BODY_AREAS.includes(entry.bodyArea)) throw new Error(`${where} (${entry.id}): bodyArea must be one of ${BODY_AREAS.join(', ')}`);
  if (entry.tierNote !== undefined && !(typeof entry.tierNote === 'string' && inReadiness(entry.tierNote))) throw new Error(`${where} (${entry.id}): tierNote isn't a path in readiness`);
  for (const s of entry.stopSigns) if (!Object.hasOwn(source.stopSigns, s)) throw new Error(`${where} (${entry.id}): unknown stop sign ${s}`);
  if (entry.repRange !== undefined) {
    const [lo, hi] = entry.repRange;
    if (entry.repRange.length !== 2 || !Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || lo > hi) throw new Error(`${where} (${entry.id}): repRange must be [low, high]`);
  }
  // load and muscleMap again (a ref to a main already has them: they are recomputed the same)
  const { load: _load, muscleMap: _muscleMap, ...rest } = entry;
  const out = {};
  for (const [k, v] of Object.entries(withLoad(rest))) {
    out[k] = v;
    if (k === 'muscleMap') out.equipmentFamily = familiesOf(entry.id);
  }
  return out;
};

const catalogIds = new Set();
const catalog = (source.catalog ?? []).map((raw, i) => {
  const e = catalogEntry(raw, i);
  if (catalogIds.has(e.id)) throw new Error(`catalog[${i}]: ${e.id} is in the catalogue twice`);
  catalogIds.add(e.id);
  return e;
});

const library = { ...source, exercises, catalog };

const out = `/**
 * The bundled exercise library (${shown}, schemaVersion ${source.schemaVersion},
 * ${source.updated}), the single source the app and the server share (phase 2, D6), plus \`load\`
 * (derived from the equipment data) and \`muscleMap\` (from muscle-map.json, P5) on every main
 * exercise, swap and catalogue lift, and \`equipmentFamily\` on catalogue lifts; see the
 * generator. Generated by scripts/generate-exercise-library.mjs: do not edit by hand. Copy a new
 * research version into tests/fixtures/gym/ and regenerate; a test checks the generated file is
 * current.
 */
export const EXERCISE_LIBRARY = ${JSON.stringify(library, null, 2)} as const;

export type ExerciseLibrary = typeof EXERCISE_LIBRARY;

/**
 * How an exercise is loaded: a weight you pick (\`external\`), your own body, a resistance band, or
 * your body with counterweight help (\`assisted\`: more weight on the stack makes it easier).
 */
export type ExerciseLoad = 'external' | 'bodyweight' | 'band' | 'assisted';

export const EXERCISE_LOADS: readonly ExerciseLoad[] = ['external', 'bodyweight', 'band', 'assisted'];

const LOAD_BY_ID: ReadonlyMap<string, ExerciseLoad> = new Map(
  EXERCISE_LIBRARY.exercises.flatMap((e) => [e, ...e.swaps]).map((e) => [e.id, e.load] as const),
);

/** The load of a main exercise, swap or catalogue lift; \`external\` for an id the library doesn't have. */
export const exerciseLoad = (id: string): ExerciseLoad => LOAD_BY_ID.get(id) ?? CATALOG_BY_ID.get(id)?.load ?? 'external';

/** Where a catalogue lift trains (docs/contracts/gym.md "Lift library"). */
export type BodyArea = 'legs' | 'glutes-hips' | 'chest' | 'back' | 'shoulders' | 'arms' | 'core';

export const BODY_AREAS: readonly BodyArea[] = [${BODY_AREAS.map((a) => `'${a}'`).join(', ')}];

export type CatalogLift = ExerciseLibrary['catalog'][number];

const CATALOG_BY_ID: ReadonlyMap<string, { readonly load: ExerciseLoad }> = new Map(
  (EXERCISE_LIBRARY.catalog as ReadonlyArray<{ readonly id: string; readonly load: ExerciseLoad }>).map((e) => [e.id, e] as const),
);

/** The catalogue entry for an id, or null. */
export const catalogEntry = (id: string): CatalogLift | null => (CATALOG_BY_ID.get(id) as CatalogLift | undefined) ?? null;

/** True for every id in the lift catalogue: the ids an added slot or a kept lift may use. */
export const isCatalogLift = (id: string): boolean => CATALOG_BY_ID.has(id);
`;
fs.writeFileSync(outPath, out);
const all = library.exercises.flatMap((e) => [e, ...e.swaps]);
const count = (l) => all.filter((e) => e.load === l).length;
console.log(`[exercise-library] ${all.length} exercises: ${['external', 'bodyweight', 'band', 'assisted'].map((l) => `${count(l)} ${l}`).join(', ')}; catalogue: ${catalog.length}`);
