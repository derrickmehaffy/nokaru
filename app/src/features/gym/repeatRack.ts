/**
 * #1004: the rack question at a repeat's start, and (#1151) at a custom plan day's start for a plan
 * lift that needs only the rack's safeties. A repeat whose source did a lift-library swap
 * (barbell bench for the chest press) that this gym can do only if its rack catches the bar starts
 * on the slot's own lift, and offers the swap behind the question (draft.ts rackAsk). Only an explicit
 * Yes swaps it in, and marks the session's equipment (the screen marks the gym, as the swap sheet
 * does). No or Not sure keeps the slot's own lift. Nothing ticked meanwhile is ever the swap (QA 2 on
 * #1110): a slot with a done set keeps what was done, and its offer lapses.
 */
import type { LastWeight } from './data';
import { hasDoneSet, takePlanLift, type GymDraft } from './draft';
import { withRackSafeties } from './liftPicker';
import { swapToCatalogue } from './swap';

/** The offers still open: a slot with a done set keeps its lift. */
export function rackAskOffers(d: GymDraft): NonNullable<GymDraft['rackAsk']> {
  return (d.rackAsk ?? []).filter((a) => !hasDoneSet(d.exercises[a.slot]));
}

/** The draft after the user's answer; the question isn't asked again this session. */
export function answerRackAsk(d: GymDraft, yes: boolean, last: Record<string, LastWeight> = {}): GymDraft {
  const offers = rackAskOffers(d);
  const { rackAsk: _asked, ...rest } = d;
  if (!yes) return rest;
  let out: GymDraft = { ...rest, equipment: withRackSafeties(rest.equipment, null) };
  // A plan day's own lift (#1151) is built as Start would have; a repeat's library swap as a swap is
  for (const a of offers) out = out.plan ? takePlanLift(out, a.slot, a.lift, last) : swapToCatalogue(out, a.slot, a.lift, false, last);
  return out;
}
