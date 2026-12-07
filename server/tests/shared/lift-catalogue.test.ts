/** The lift catalogue in the exercise library generator (docs/contracts/gym.md "Lift library"). Synthetic entries only. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BODY_AREAS, EXERCISE_LIBRARY, catalogEntry, exerciseLoad, isCatalogLift } from '../../src/shared/gym';
import { libraryName } from '../../src/lib/mcp-live';

const SERVER = path.resolve(__dirname, '..', '..');
const FIX = path.join(SERVER, 'tests', 'fixtures', 'gym');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));

type Json = Record<string, unknown>;
const STOPS = ['stop.cardiac', 'see.joint'];
/** A new lift with every required field. */
const newLift = (over: Json = {}): Json => ({
  id: 'test-hinge-lift',
  name: 'Test hinge lift',
  equipment: 'dumbbells',
  category: 'strength',
  pattern: 'hinge',
  muscles: ['back of thighs'],
  warmupSet: true,
  cues: ['A cue.'],
  commonMistake: 'A mistake.',
  stopSigns: STOPS,
  imageId: 'test-hinge-lift',
  bodyArea: 'glutes-hips',
  ...over,
});
/** What a swap or core-move ref must add. */
const swapAdds = { category: 'strength', pattern: 'row', muscles: ['upper back'], warmupSet: false, stopSigns: STOPS };
const coreAdds = { ...swapAdds, equipment: 'floor', pattern: 'brace', cues: ['A cue.'], commonMistake: 'A mistake.' };

/** Runs the generator on the fixtures plus `catalog`, with extra requirements and maps; returns the library or the error. */
function generate(catalog: Json[], extra: { requirements?: Json; maps?: Json } = {}): { library?: Json; error?: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-catalog-'));
  try {
    const lib = { ...read('exercise-library.json'), catalog };
    const eq = read('gym-equipment.json');
    eq.requirements = { ...eq.requirements, ...extra.requirements };
    const mm = read('muscle-map.json');
    mm.maps = { ...mm.maps, ...extra.maps };
    const f = (name: string, v: unknown) => {
      fs.writeFileSync(path.join(dir, name), JSON.stringify(v));
      return path.join(dir, name);
    };
    const out = path.join(dir, 'library.ts');
    try {
      execFileSync(process.execPath, ['scripts/generate-exercise-library.mjs', '--src', f('lib.json', lib), '--equipment', f('eq.json', eq), '--muscles', f('mm.json', mm), '--out', out], { cwd: SERVER, stdio: 'pipe' });
    } catch (e) {
      return { error: String((e as { stderr?: Buffer }).stderr ?? e) };
    }
    const ts = fs.readFileSync(out, 'utf8');
    const body = ts.slice(ts.indexOf('export const EXERCISE_LIBRARY = ') + 'export const EXERCISE_LIBRARY = '.length, ts.indexOf(' as const;'));
    return { library: JSON.parse(body) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const NEW = { requirements: { 'test-hinge-lift': [['dumbbells', {}]] }, maps: { 'test-hinge-lift': { primary: ['hamstrings', 'glutes'], secondary: ['back'] } } };
const CORE = { requirements: { 'dead-bug': [] }, maps: { 'dead-bug': { primary: ['core'], secondary: [] } } };

describe('the lift catalogue (generator)', () => {
  it('today’s fixture has no catalogue: an empty catalog, and the lookups answer nothing', () => {
    expect(EXERCISE_LIBRARY.catalog).toEqual([]);
    expect(catalogEntry('leg-press')).toBeNull();
    expect(isCatalogLift('leg-press')).toBe(false);
    expect(BODY_AREAS).toEqual(['legs', 'glutes-hips', 'chest', 'back', 'shoulders', 'arms', 'core']);
    // Unchanged for the plan's lifts
    expect(exerciseLoad('leg-press')).toBe('external');
    expect(libraryName('leg-press')).toBe('Leg press');
  });

  it('resolves refs (a main, a swap, a core move) and adds load, muscleMap and equipmentFamily to every entry', () => {
    const { library, error } = generate(
      [
        { ref: 'leg-press', bodyArea: 'legs' },
        { ref: 'db-row', bodyArea: 'back', ...swapAdds },
        { ref: 'dead-bug', bodyArea: 'core', ...coreAdds },
        newLift({ repRange: [6, 10], tierNote: 'tiers.caution' }),
      ],
      { requirements: { ...NEW.requirements, ...CORE.requirements }, maps: { ...NEW.maps, ...CORE.maps } },
    );
    expect(error).toBeUndefined();
    const [press, row, bug, hinge] = (library!.catalog as Json[]);
    // A main's ref copies the main (no swaps), plus bodyArea
    expect(press).toMatchObject({ id: 'leg-press', name: 'Leg press', bodyArea: 'legs', load: 'external', muscleMap: { primary: ['quads'] }, equipmentFamily: ['leg-press'] });
    expect(press).not.toHaveProperty('swaps');
    // A swap's ref keeps the swap's fields and adds the missing ones
    expect(row).toMatchObject({ id: 'db-row', cues: expect.any(Array), pattern: 'row', equipmentFamily: ['dumbbells', 'bench'], load: 'external' });
    // A core move: its name and image, without the finisher's single cue and dose; no equipment is bodyweight
    expect(bug).toMatchObject({ id: 'dead-bug', name: 'Dead bug', imageId: 'dead-bug', load: 'bodyweight', equipmentFamily: [], muscleMap: { primary: ['core'], secondary: [] } });
    expect(bug).not.toHaveProperty('cue');
    expect(bug).not.toHaveProperty('dose');
    expect(hinge).toMatchObject({ id: 'test-hinge-lift', repRange: [6, 10], load: 'external', equipmentFamily: ['dumbbells'] });
    // load, muscleMap and equipmentFamily sit right after equipment
    expect(Object.keys(hinge).slice(2, 6)).toEqual(['equipment', 'load', 'muscleMap', 'equipmentFamily']);
    // The plan's library is untouched
    expect((library!.exercises as Json[]).map((e) => e.id)).toEqual(EXERCISE_LIBRARY.exercises.map((e) => e.id));
  });

  it('a lift needing only a pull-up bar or a dip station (and a bench) is bodyweight', () => {
    const { library, error } = generate(
      [newLift({ id: 'test-hang', imageId: 'test-hang' }), newLift({ id: 'test-dip', imageId: 'test-dip' }), newLift({ id: 'test-bar-row', imageId: 'test-bar-row' })],
      {
        requirements: { 'test-hang': [['pullup-bar', {}]], 'test-dip': [['dip-station', {}], ['bench', {}]], 'test-bar-row': [['pullup-bar', {}], ['dumbbells', {}]] },
        maps: Object.fromEntries(['test-hang', 'test-dip', 'test-bar-row'].map((id) => [id, { primary: ['back'], secondary: [] }])),
      },
    );
    expect(error).toBeUndefined();
    expect((library!.catalog as Json[]).map((e) => e.load)).toEqual(['bodyweight', 'bodyweight', 'external']);
  });

  it('an empty primary is allowed (a muscle with no group is left out, never mapped elsewhere)', () => {
    const { error } = generate([newLift()], { ...NEW, maps: { 'test-hinge-lift': { primary: [], secondary: [] } } });
    expect(error).toBeUndefined();
  });

  it.each<[string, Json[], { requirements?: Json; maps?: Json }, RegExp]>([
    ['an unknown ref', [{ ref: 'no-such-lift', bodyArea: 'legs' }], {}, /isn't a lift/],
    ['a ref to cardio', [{ ref: 'incline-walk', bodyArea: 'legs' }], {}, /isn't a lift/],
    ['a ref to a stretch', [{ ref: 'hamstring', bodyArea: 'legs' }], {}, /isn't a lift/],
    ['a ref that overrides a field', [{ ref: 'leg-press', bodyArea: 'legs', name: 'Other' }], {}, /never override name/],
    ['a swap ref missing a field', [{ ref: 'db-row', bodyArea: 'back' }], {}, /missing category/],
    ['the same ref twice', [{ ref: 'leg-press', bodyArea: 'legs' }, { ref: 'leg-press', bodyArea: 'legs' }], {}, /twice/],
    ['a new lift reusing a library id', [newLift({ id: 'leg-press' })], {}, /already defined/],
    ['a new lift reusing a cardio id', [newLift({ id: 'incline-walk' })], {}, /already defined/],
    ['a new lift missing a field', [newLift({ cues: undefined })].map((e) => JSON.parse(JSON.stringify(e))), NEW, /missing cues/],
    ['a bad bodyArea', [newLift({ bodyArea: 'calves' })], NEW, /bodyArea/],
    ['a tierNote not in readiness', [newLift({ tierNote: 'tier.nope' })], NEW, /tierNote/],
    ['an unknown stop sign', [newLift({ stopSigns: ['stop.nope'] })], NEW, /stop sign/],
    ['a bad repRange', [newLift({ repRange: [10, 6] })], NEW, /repRange/],
    ['no requirements', [newLift()], { maps: NEW.maps }, /no requirements/],
    ['no muscle map', [newLift()], { requirements: NEW.requirements }, /no map/],
    ['a muscle group the map doesn’t have', [newLift()], { ...NEW, maps: { 'test-hinge-lift': { primary: ['calves'], secondary: [] } } }, /unknown group/],
  ])('stops the run on %s', (_, catalog, extra, message) => {
    const { library, error } = generate(catalog, extra);
    expect(library).toBeUndefined();
    expect(error).toMatch(message);
  });
});
