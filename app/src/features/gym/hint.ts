/**
 * The progression hint, shared by the gym day's card and the session review's "Next time" line:
 * the same rule (@nokaru/shared progressionHint) and the same words (the copy deck "By load").
 */
import { exerciseLoad, progressionHint, type ProgressionHint } from '@nokaru/shared';

import { copy, fmt, type CopyKey } from './copy';
import type { LastWeight } from './data';
import { formatWeight, weightStep } from './plan';

/**
 * The next-session hint for one variant, from @nokaru/shared. No history: null (not []), which
 * the shared rule answers with firstTime (the card shows the first-time copy instead of a hint).
 */
export function hintFor(last: LastWeight | undefined, variantId?: string): ProgressionHint {
  const unit = last?.unit ?? 'lb';
  return progressionHint({
    lastSessionSets: last ? last.sets : null,
    increment: { value: weightStep(unit), unit },
    previousTopWeight: last?.previousTop ?? null,
    // Assisted takes help off; bodyweight and band never get a weight (shared #75).
    load: variantId ? exerciseLoad(variantId) : 'external',
  });
}

/**
 * The copy key for a hint on this variant (copy deck "By load"). The shared rule returns
 * hint.holdWeight / hint.backOff for every load: an assisted move says "help", not a weight, and
 * "no help again" at 0. A bodyweight or band "harder" uses the exercise's own step when the deck
 * has one, else the generic line.
 */
export function hintCopyKey(hint: ProgressionHint, variantId: string): CopyKey {
  const assisted = exerciseLoad(variantId) === 'assisted';
  if (assisted && hint.copyKey === 'hint.holdWeight') {
    return 'nextWeight' in hint && hint.nextWeight === 0 ? 'hint.holdWeight.assistZero' : 'hint.holdWeight.assist';
  }
  if (assisted && hint.copyKey === 'hint.backOff') return 'hint.backOff.assist';
  if (hint.copyKey === 'hint.harder') {
    const own = `harder.${variantId}`;
    if (own in copy) return own as CopyKey;
  }
  return hint.copyKey as CopyKey;
}

/** The hint's line, e.g. "Next time: try 95 lb"; null for the first time (no history to go on). */
export function hintText(hint: ProgressionHint, variantId: string): string | null {
  if (hint.type === 'firstTime') return null;
  return fmt(hintCopyKey(hint, variantId), {
    nextWeight: 'nextWeight' in hint ? `${formatWeight(hint.nextWeight)} ${hint.unit}` : '',
    prevWeight: 'nextWeight' in hint ? `${formatWeight(hint.nextWeight)} ${hint.unit}` : '',
  });
}
