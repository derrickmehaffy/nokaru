/**
 * The desk break (gym-extras.md §2, option A, without the push-up ladder or a "breaks today" count):
 * a short walk first, then three optional extras that open the extra's one-move screen.
 *
 * - The incline push-up: the library's chest-press swap (`incline-pushup`), its cues as written. No
 *   ladder and no rep target: the dose is words in copy ("1–2 sets, stop with a few left"), the
 *   plan's own idea of ending a set with reps in reserve.
 * - The hip-flexor and doorway chest stretches: the core and stretch extra's moves, doses and cues,
 *   from the same library block (a per-side hold for the hip flexor).
 *
 * Nothing here is stored: no kv, no table, no outbox. The one notification is the walk's end:
 * DeskBreakScreen schedules "Walk done" at Start (notify.ts setWalkNotification) when notifications
 * are already allowed, for a locked screen, and cancels it however the walk ends.
 */
import { copy } from './copy';
import { extraMoves, type ExtraMove } from './extra';
import { exerciseInfo } from './library';

/** The walk's timer ("Start 3 min"): the middle of the row's 2–5 min, a walk away and back. */
export const BREAK_WALK_MINUTES = 3;

/** The extras, in the order the screen lists them. */
export const BREAK_EXTRA_IDS = ['incline-pushup', 'hip-flexor', 'doorway-chest'] as const;

/** The incline push-up's sets on its screen: "Set 1 of 2", "Set 2 of 2" (the dose says 1–2). */
const PUSHUP_SETS = 2;

function pushup(): ExtraMove {
  const info = exerciseInfo('incline-pushup');
  if (!info) throw new Error('incline-pushup is missing from the library');
  return {
    id: info.id,
    name: info.name,
    dose: copy['break.pushup.dose'],
    doseA11y: copy['break.pushup.dose.a11y'],
    cue: info.cues.join(' '),
    imageId: info.imageId,
    kind: 'reps',
    sets: PUSHUP_SETS,
    perSide: false,
    holdSeconds: null,
    reps: copy['break.pushup.set'],
    setWords: copy['break.pushup.set'],
  };
}

/**
 * The desk break's extras: the incline push-up, then the two stretches from the extra. The push-up
 * is left out (`pushups: false`) until the readiness check clears the user, as for the gym plan
 * (isCleared): held or unanswered, the walk and the stretches stay.
 */
export function deskBreakMoves({ pushups = true }: { pushups?: boolean } = {}): ExtraMove[] {
  const stretches = new Map(extraMoves().map((m) => [m.id, m]));
  return BREAK_EXTRA_IDS.filter((id) => pushups || id !== 'incline-pushup').map((id) => {
    if (id === 'incline-pushup') return pushup();
    const m = stretches.get(id);
    if (!m) throw new Error(`${id} is missing from the core and stretch block`);
    return m;
  });
}
