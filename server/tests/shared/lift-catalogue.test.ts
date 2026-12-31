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
function generate(catalog: Json[], extra: { requirements?: Json; maps?: Json; tierNotes?: Json } = {}): { library?: Json; error?: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nokaru-catalog-'));
  try {
    const base = read('exercise-library.json');
    const lib = { ...base, readiness: { ...base.readiness, ...(extra.tierNotes ? { tierNotes: extra.tierNotes } : {}) }, catalog };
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
  it('today’s fixture: the 136-lift catalogue, with refs, derived loads and the barbell tier note', () => {
    // 124 from #763, the plan tree's 11 (2026-12-17 additions, the table row left out) and the assisted dip (2026-12-30)
    expect(EXERCISE_LIBRARY.catalog).toHaveLength(136);
    expect(catalogEntry('leg-press')).toMatchObject({ id: 'leg-press', bodyArea: 'legs', load: 'external' });
    expect(isCatalogLift('leg-press')).toBe(true);
    expect(isCatalogLift('plank')).toBe(false); // timed holds stay out: a set has reps
    expect(catalogEntry('pullup')).toMatchObject({ load: 'bodyweight' });
    expect(catalogEntry('barbell-back-squat')).toMatchObject({ tierNote: 'tierNotes.barbell-compound' });
    expect(BODY_AREAS).toEqual(['legs', 'glutes-hips', 'chest', 'back', 'shoulders', 'arms', 'core']);
    // Unchanged for the plan's lifts
    expect(exerciseLoad('leg-press')).toBe('external');
    expect(libraryName('leg-press')).toBe('Leg press');
  });

  // Pinned from the committed fixtures (#763 mutation note): a fixture slip that loads a bodyweight lift,
  // or drops a tier note, regenerates cleanly, so the lists are spelled out here.
  const BODYWEIGHT = [
    'box-squat-bw', 'incline-pushup', 'glute-bridge', 'dead-bug', 'bird-dog', 'reverse-lunge-bw', 'bw-calf-raise',
    'single-leg-glute-bridge', 'pushup', 'knee-pushup', 'chest-dip', 'pullup', 'chinup', 'pike-pushup', 'bench-dip',
    'close-grip-pushup', 'hanging-knee-raise', 'captains-chair-knee-raise', 'reverse-crunch', 'crunch', 'lying-leg-raise',
    // The plan tree's additions (2026-12-17): ab-wheel is in NO_LOAD
    'slider-leg-curl', 'hanging-leg-raise', 'ab-wheel-rollout',
  ];
  it.each(BODYWEIGHT)('%s is a bodyweight lift', (id) => {
    expect(catalogEntry(id)).toMatchObject({ load: 'bodyweight' });
  });
  it('the bodyweight lifts are exactly that list', () => {
    const ids = EXERCISE_LIBRARY.catalog.filter((e) => e.load === 'bodyweight').map((e) => e.id);
    expect([...ids].sort()).toEqual([...BODYWEIGHT].sort());
  });

  const BARBELL_COMPOUND = [
    'barbell-back-squat', 'barbell-deadlift', 'barbell-bench-press', 'barbell-overhead-press', 'barbell-row', 'barbell-rdl',
    // The plan tree's additions (2026-12-17)
    'barbell-front-squat', 'close-grip-bench-press', 'trap-bar-deadlift',
  ];
  it.each(BARBELL_COMPOUND)('%s carries the barbell-compound tier note', (id) => {
    expect(catalogEntry(id)).toMatchObject({ tierNote: 'tierNotes.barbell-compound' });
  });
  it('only those lifts carry a tier note, and it resolves in readiness.tierNotes', () => {
    const noted = EXERCISE_LIBRARY.catalog.filter((e) => 'tierNote' in e && e.tierNote).map((e) => e.id);
    expect([...noted].sort()).toEqual([...BARBELL_COMPOUND].sort());
    expect(read('exercise-library.json').readiness.tierNotes['barbell-compound']).toBeDefined();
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

  it('a tierNote may name one note per tier (an object of strings), as Research’s barbell note does', () => {
    const tierNotes = { 'test-compound': { caution: 'Start with the empty bar.', refer: 'Check with a doctor first.' } };
    expect(generate([newLift({ tierNote: 'tierNotes.test-compound' })], { ...NEW, tierNotes }).error).toBeUndefined();
    // A group of groups isn't a note
    expect(generate([newLift({ tierNote: 'tierNotes' })], { ...NEW, tierNotes }).error).toMatch(/tierNote/);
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
    ['a hand-written equipmentFamily on a new lift (QA 3 on #744)', [newLift({ equipmentFamily: ['bogus'] })], NEW, /equipmentFamily is derived/],
    ['a hand-written equipmentFamily on a ref', [{ ref: 'leg-press', bodyArea: 'legs', equipmentFamily: ['bogus'] }], {}, /equipmentFamily is derived/],
    ['a hand-written load', [newLift({ load: 'bodyweight' })], NEW, /load is derived/],
    ['a hand-written muscleMap on a ref', [{ ref: 'leg-press', bodyArea: 'legs', muscleMap: { primary: [], secondary: [] } }], {}, /muscleMap is derived/],
    ['an unknown field (a typo)', [{ ref: 'leg-press', bodyArea: 'legs', tierNotes: 'tierNotes.x' }], {}, /unknown field tierNotes/],
    ['a tierNote that names a group, not a note', [newLift({ tierNote: 'tiers' })], NEW, /tierNote/],
    ['a new lift with id user (Security on #744)', [newLift({ id: 'user', imageId: 'user' })], { requirements: { user: [['dumbbells', {}]] }, maps: { user: { primary: ['back'], secondary: [] } } }, /never user/],
    ['a new lift whose id isn’t a slug', [newLift({ id: 'Test_Lift' })], NEW, /lowercase words/],
    ['an empty name', [newLift({ name: '  ' })], NEW, /name is empty/],
    ['no cues', [newLift({ cues: [] })], NEW, /cues must be/],
    ['no requirements', [newLift()], { maps: NEW.maps }, /no requirements/],
    ['no muscle map', [newLift()], { requirements: NEW.requirements }, /no map/],
    ['a muscle group the map doesn’t have', [newLift()], { ...NEW, maps: { 'test-hinge-lift': { primary: ['neck'], secondary: [] } } }, /unknown group/],
  ])('stops the run on %s', (_, catalog, extra, message) => {
    const { library, error } = generate(catalog, extra);
    expect(library).toBeUndefined();
    expect(error).toMatch(message);
  });
});
