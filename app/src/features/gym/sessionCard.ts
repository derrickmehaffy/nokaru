/**
 * The gym session card (Research 38, item 2; PM 2026-12-19): one ongoing notification while a session
 * is open and the app is in the background, on the lock and cover screens.
 *
 * - Resting: "Chest press · set 2 of 3", "Rest" and a countdown, under "Rest done"'s tag, so "Rest
 *   done" (with its Log as planned) replaces it in place at the end. The card has no action of its
 *   own: the locked action stays exactly today's.
 * - Between sets: "Up next · Chest press · set 3 of 3", no time, no action (a tap opens the app).
 * - Always private, with a public version that names no lift ("Gym session · resting").
 * Nothing polls: it's posted on going to the background and after a Log as planned, and cleared on
 * return, at the session's end, on sign-out and when stale.
 */
import { Platform } from 'react-native';

import RestCountdown from '../../../modules/nokaru-rest-countdown';
import { copy, fmt } from './copy';
import type { GymDraft, RestState } from './draft';
import { liftName } from './library';
import { plannedNextSet } from './restAction';

const native = Platform.OS === 'android' && process.env.NODE_ENV !== 'test' ? RestCountdown : null;

/** "Chest press · set 2 of 3", or "Chest press · warm-up": the set the gym day offers next. Null with none. */
export function cardTitle(d: GymDraft, rest: RestState | null): string | null {
  const next = plannedNextSet(d, rest);
  if (!next) return null;
  const x = d.exercises[next.slot];
  const s = x.sets[next.row];
  if (!s) return null;
  const machine = liftName(x.exercise ?? next.slot);
  if (s.warmup) return fmt('card.warmup', { machine });
  const sets = x.sets.filter((t) => !t.warmup).length;
  return fmt('lift.row.current', { machine, n: s.setIndex, sets });
}

/** Between sets, backgrounded: "Up next", no time and no action. Nothing with no set to name. */
export function showUpNextCard(d: GymDraft): void {
  const title = cardTitle(d, null);
  if (!native || !title) return;
  try {
    native.showUpNext(`${copy['card.upNext']} · ${title}`, '', copy['card.public']);
  } catch {
    // ignore
  }
}
