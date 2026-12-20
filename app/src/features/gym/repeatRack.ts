/**
 * #1004: the rack question at a repeat's start. A repeat keeps a library swap (barbell bench for the
 * chest press) when its only gap is safeties on this gym's rack (draft.ts rackSafetiesOnly). Yes: the
 * session's equipment says the rack catches the bar (the gym is marked by the screen, as the swap
 * sheet does). No or Not sure: each such slot goes back to its own lift, as a repeat did before.
 */
import { selectExercise } from '@nokaru/shared';

import type { LastWeight } from './data';
import { hasDoneSet, type GymDraft } from './draft';
import type { SlotId } from './library';
import { withRackSafeties } from './liftPicker';
import { swapTo } from './swap';

/** The slots waiting on the question; none once any of them has a done set (it's been answered by doing it). */
export function rackAskSlots(d: GymDraft): SlotId[] {
  return (d.rackAsk ?? []).filter((s) => !hasDoneSet(d.exercises[s]));
}

/** The draft after the user's answer; the question isn't asked again this session. */
export function answerRackAsk(d: GymDraft, yes: boolean, last: Record<string, LastWeight> = {}): GymDraft {
  const slots = rackAskSlots(d);
  const { rackAsk: _asked, ...rest } = d;
  let out: GymDraft = rest;
  if (yes) return { ...out, equipment: withRackSafeties(out.equipment, null) };
  for (const slot of slots) {
    const own = selectExercise({ equipment: out.equipment, slot, busy: [...out.busy], lastUsed: null });
    out = swapTo(out, slot, own.exercise ?? slot, last);
  }
  return out;
}
