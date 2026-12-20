import { EXERCISE_LIBRARY, isCatalogLift } from './library';

const MAIN_AND_SWAP_IDS: ReadonlySet<string> = new Set(
  (EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((s) => s.id)]),
);

/** A closed set: a library exercise's id, one of its swaps', or a catalogue lift's (gym.md "Setup notes"). */
export const isLiftId = (id: string): boolean => MAIN_AND_SWAP_IDS.has(id) || isCatalogLift(id);
