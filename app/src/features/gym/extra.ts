/**
 * The optional core and stretch extra (gym-extras.md §1, option A): the library's
 * `accessory[0]` (`core-stretch-finisher`), read through @nokaru/shared, as the guided flow walks
 * it. One move per screen, in library order (the core moves, then the stretches).
 *
 * Nothing here is stored: no kv, no table, no outbox. The flow keeps its progress in memory and
 * forgets it when it closes (step B adds an optional `extras` field with Server).
 */
import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { copy, fmt } from './copy';

const BLOCK = EXERCISE_LIBRARY.accessory[0];

/** The library block's id (`accessory[0]`). */
export const EXTRA_ID: string = BLOCK.id;

/**
 * "About 8 min" on the gym day's row: the library gives no duration for the block, so the PM's
 * figure (the moves at their lower doses, plus moving between them).
 */
export const EXTRA_MINUTES = 8;

export type ExtraSide = 'left' | 'right';

export interface ExtraMove {
  id: string;
  name: string;
  /** The library's dose, as written ("2 × 20–30 s", "2 × 6–8 per side", "30–60 s per side"). */
  dose: string;
  cue: string;
  imageId: string;
  /** A hold (plank, the stretches) has a timer; a rep move has a Done per set. */
  kind: 'hold' | 'reps';
  sets: number;
  perSide: boolean;
  /** A hold's time, at the dose's lower bound (the Start button's "Start 30 s"). Null for reps. */
  holdSeconds: number | null;
  /** A rep move's reps as the dose says them ("6–8"). Null for a hold. */
  reps: string | null;
  /**
   * A rep set's own words when the dose isn't "N × reps" (the desk break's push-ups: "stop with a few
   * left"). Without it, perSet reads them from the dose.
   */
  setWords?: string;
  /** The dose for a screen reader when doseSpoken can't derive it from the dose. */
  doseA11y?: string;
}

/** One thing to do in a move: a set, or one side of a set. */
export interface ExtraStep {
  set: number;
  side: ExtraSide | null;
}

/**
 * The dose in parts. Holds end in "s" ("2 × 20–30 s", "30–60 s per side"); anything else counts
 * reps ("2 × 6–8 per side"). No "N ×" means one set.
 */
export function parseDose(dose: string): Pick<ExtraMove, 'kind' | 'sets' | 'perSide' | 'holdSeconds' | 'reps'> {
  const perSide = /per side/.test(dose);
  const setsMatch = /^\s*(\d+)\s*×\s*/.exec(dose);
  const sets = setsMatch ? Number(setsMatch[1]) : 1;
  const rest = (setsMatch ? dose.slice(setsMatch[0].length) : dose).replace(/per side/, '').trim();
  const hold = /^(\d+)(?:\s*[–-]\s*(\d+))?\s*s$/.exec(rest);
  if (hold) return { kind: 'hold', sets, perSide, holdSeconds: Number(hold[1]), reps: null };
  return { kind: 'reps', sets, perSide, holdSeconds: null, reps: rest };
}

/** The block's moves in library order: the core moves, then the stretches. */
export function extraMoves(): ExtraMove[] {
  return [...BLOCK.core, ...BLOCK.stretches].map((m) => ({
    id: m.id,
    name: m.name,
    dose: m.dose,
    cue: m.cue,
    imageId: m.imageId,
    ...parseDose(m.dose),
  }));
}

/**
 * What a move asks for, in order. A per-side hold is two countdowns per set, the left side then
 * the right. A rep move is one Done per set ("per side" is in its words).
 */
export function stepsOf(m: ExtraMove): ExtraStep[] {
  const sides: (ExtraSide | null)[] = m.kind === 'hold' && m.perSide ? ['left', 'right'] : [null];
  const out: ExtraStep[] = [];
  for (let set = 1; set <= m.sets; set++) for (const side of sides) out.push({ set, side });
  return out;
}

/** One set of a move in the dose's own words, without the set count: "6–8 per side", "20–30 s". */
export function perSet(m: ExtraMove): string {
  if (m.setWords !== undefined) return m.setWords;
  return m.dose.replace(/^\s*\d+\s*×\s*/, '');
}

/** Hyphen and en-dash ranges as words for a screen reader: "20–30" → "20 to 30". */
const spokenRange = (s: string) => s.replace(/(\d+)\s*[–-]\s*(\d+)/g, '$1 to $2');

/** The dose for a screen reader: "2 sets of 20 to 30 seconds", "30 to 60 seconds per side". */
export function doseSpoken(m: ExtraMove): string {
  if (m.doseA11y !== undefined) return m.doseA11y;
  const one = spokenRange(perSet(m).replace(/(\d)\s*s\b/, `$1 ${copy['extra.seconds.a11y']}`));
  return m.sets > 1 ? fmt('extra.dose.sets.a11y', { n: m.sets, dose: one }) : one;
}

/** The library block's rules, as written (the stop rule's words are copy's `extra.hurt`; a test pins them). */
export const EXTRA_RULES: readonly string[] = BLOCK.rules;
