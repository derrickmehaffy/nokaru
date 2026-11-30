/**
 * The 59 equipment vectors (docs/research/library/gym-equipment.json), read from the server's
 * fixture by relative path (no third copy) and run through the app's @nokaru/shared alias. Each
 * selected exercise must also resolve in the app's library view, in the slot asked for.
 */
import { PRESETS, selectCardio, selectExercise, type EquipmentProfileValue, type PresetId } from '@nokaru/shared';
import fixture from '../../../../../server/tests/fixtures/gym/gym-equipment.json';
import { exerciseInfo } from '../library';

type Vec<I> = { name?: string; input: I; expected: unknown };
const v = fixture.vectors as unknown as {
  presetSelection: Vec<{ preset: PresetId; slot: string }>[];
  busySwap: Vec<{ preset: PresetId; slot: string; busy: string[] }>[];
  lastUsed: Vec<{ preset: PresetId; slot: string; lastUsed: string }>[];
  partialEquipment: Vec<{ equipment: EquipmentProfileValue; slot: string }>[];
  cardio: Vec<{ preset: PresetId; kind: 'warmup' | 'finisher' | 'incline-walk' }>[];
};

/** The selection matches, and a picked exercise is one the app can show for that slot. */
function check(got: ReturnType<typeof selectExercise>, expected: unknown, slot: string) {
  expect(got).toEqual(expected);
  if (got.exercise !== null) expect(exerciseInfo(got.exercise)?.slot).toBe(slot);
}

it('there are 59 vectors: 30 presets, 5 busy, 4 last used, 5 partial, 15 cardio', () => {
  expect(v.presetSelection).toHaveLength(30);
  expect(v.busySwap).toHaveLength(5);
  expect(v.lastUsed).toHaveLength(4);
  expect(v.partialEquipment).toHaveLength(5);
  expect(v.cardio).toHaveLength(15);
});

it.each(v.presetSelection.map((c) => [`${c.input.preset} ${c.input.slot}`, c] as const))('presetSelection: %s', (_n, c) => {
  check(selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot }), c.expected, c.input.slot);
});

it.each(v.busySwap.map((c) => [`${c.input.slot} busy ${c.input.busy.join('+')}`, c] as const))('busySwap: %s', (_n, c) => {
  check(selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot, busy: c.input.busy }), c.expected, c.input.slot);
});

it.each(v.lastUsed.map((c) => [`${c.input.preset} ${c.input.slot} last ${c.input.lastUsed}`, c] as const))('lastUsed: %s', (_n, c) => {
  check(
    selectExercise({ equipment: PRESETS[c.input.preset], slot: c.input.slot, lastUsed: c.input.lastUsed }),
    c.expected,
    c.input.slot,
  );
});

it.each(v.partialEquipment.map((c) => [c.name ?? c.input.slot, c] as const))('partialEquipment: %s', (_n, c) => {
  check(selectExercise({ equipment: c.input.equipment, slot: c.input.slot }), c.expected, c.input.slot);
});

it.each(v.cardio.map((c) => [`${c.input.preset} ${c.input.kind}`, c] as const))('cardio: %s', (_n, c) => {
  expect(selectCardio({ equipment: PRESETS[c.input.preset], kind: c.input.kind })).toEqual(c.expected);
});
