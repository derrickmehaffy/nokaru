/**
 * The progression hint and the weight a new session starts at, from the same inputs: one
 * variant's last sets (nearestLast: this gym's when it has any, else any gym's; a swap has its
 * own history). The card's hint and the draft's pre-fill both come from here, so they agree.
 */
import { DEFAULT_REP_RANGE, exerciseLoad, lighterWeight, progressionHint, type ProgressionHint, type RepRange, type WeightUnit } from '@nokaru/shared';

import { copy, fmt, type CopyKey } from './copy';
import type { LastWeight } from './data';
import { fitsWhole } from './lineFit';
import { formatWeight, MAX_WEIGHT, stepWeight, weightStep } from './plan';
import { holdsFor, type IncreaseHold } from './hurtHold';
import { isProgressSet } from './setCount';
import { emptyBarWeight, sledWeight, type Sleds } from './weightBasis';
import { liftSpoken, liftText } from '@/units/lift';

const EPS = 1e-9;

/**
 * A custom plan lift's progression (training-plans.md §6): its rep range, which every number in the
 * rule takes, and its progression. `reps` never suggests more weight (or less help); `none` gives no
 * hint. Absent: the built-in plan's 8–12 and `double`, today's rule exactly.
 */
export interface HintOpts {
  repRange?: RepRange;
  progression?: 'double' | 'reps' | 'none';
  /** A scheduled lighter week's load (plan-week-values.md §2; planDraft lighterPct): the weight drops. */
  lighterPct?: number;
  /** At a block change (§2a; planDraft previousRange): the range last time was done under. */
  previousRange?: RepRange;
  /** The gym's known sled weights, from Start (#1164): a lighter week's drop stops at the lift's sled. */
  sleds?: Sleds;
}

/**
 * plan-week-values.md §2: a scheduled lighter week's weight, stepped down from the working weight `W` in
 * whole steps (shared `lighterWeight`), and `W` itself, which a saved set below it is eased against.
 * `W` is the plain hint's weight (without the lighter week, an earned add included). Null: no lighter
 * week, no history, not an external-load lift, a hint with no weight, or the floor (W at most one step).
 */
export function lighterFor(last: LastWeight | undefined, variantId: string, opts: HintOpts = {}): { weight: number; unit: WeightUnit; W: number } | null {
  if (!last || opts.lighterPct === undefined || exerciseLoad(variantId) !== 'external') return null;
  const { lighterPct, sleds, ...plain } = opts;
  const hint = hintFor(last, variantId, plain);
  if (!('nextWeight' in hint)) return null;
  // A barbell lift never goes below its empty bar (QA 2 on #1155), nor a plate-loaded machine below
  // its known sled (#1164): at or under it, no drop at all (sets only, nothing eased, as the §2
  // floor); above it, the drop stops there
  const floor = Math.max(emptyBarWeight(variantId, hint.unit), sledWeight(variantId, sleds, hint.unit));
  if (floor > 0 && hint.nextWeight <= floor) return null;
  const weight = lighterWeight(hint.nextWeight, lighterPct, weightStep(hint.unit));
  return weight === null ? null : { weight: Math.max(weight, floor), unit: hint.unit, W: hint.nextWeight };
}
const to2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A weight on the plate grid, rounded toward the easier side: down for a loaded move, up for an
 * assisted one (more help is easier). The same rounding as stepWeight (its tolerance included).
 */
function easierOnGrid(weight: number, unit: WeightUnit, assisted: boolean): number {
  const step = weightStep(unit);
  const units = weight / step;
  return to2((assisted ? Math.ceil(units - EPS) : Math.floor(units + EPS)) * step);
}

/**
 * The next-session hint for one variant, from @nokaru/shared. No history: null (not []), which
 * the shared rule answers with firstTime (the card shows the first-time copy instead of a hint).
 *
 * A suggested weight is put on the plate grid (#210), so the hint names what the field starts
 * at: an increase is one press of the weight stepper from last time's top (stepWeight: 12 lb
 * goes to 15, not 17), less help one press down, and a back-off goes to the grid on the easier
 * side of the earlier weight.
 */
export function hintFor(last: LastWeight | undefined, variantId?: string, opts: HintOpts = {}): ProgressionHint {
  const unit = last?.unit ?? 'lb';
  // Assisted takes help off; bodyweight and band never get a weight (shared #75).
  const load = variantId ? exerciseLoad(variantId) : 'external';
  const repRange = opts.repRange ?? DEFAULT_REP_RANGE;
  const hint = progressionHint({
    lastSessionSets: last ? last.sets : null,
    increment: { value: weightStep(unit), unit },
    previousTopWeight: last?.previousTop ?? null,
    load,
    // Only a custom plan lift passes its range: the built-in call stays exactly as before
    ...(opts.repRange ? { repRange: opts.repRange } : {}),
    ...(opts.previousRange ? { previousRange: opts.previousRange } : {}),
  });
  if (!last) return hint;
  // `reps` (a custom plan lift): never more weight or less help; the same weight, aiming for the top
  if (opts.progression === 'reps' && (hint.type === 'addWeight' || hint.type === 'reduceAssist' || hint.type === 'unassisted')) {
    return { type: 'hold', nextWeight: last.weight, unit: last.unit, targetReps: repRange.max, copyKey: 'hint.holdWeight' };
  }
  // The hint answers in the increment's unit, which is last time's (its top set's) unit.
  if (hint.type === 'addWeight' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, 1, unit, MAX_WEIGHT) };
  if (hint.type === 'reduceAssist' && hint.unit === last.unit) return { ...hint, nextWeight: stepWeight(last.weight, -1, unit, MAX_WEIGHT) };
  if (hint.type === 'backOff') return { ...hint, nextWeight: easierOnGrid(hint.nextWeight, hint.unit, load === 'assisted') };
  return hint;
}

/** A hint that makes the move harder by changing the weight: more weight, or less help. */
export function raisesWeight(hint: ProgressionHint): hint is Extract<ProgressionHint, { type: 'addWeight' | 'reduceAssist' }> {
  return hint.type === 'addWeight' || hint.type === 'reduceAssist';
}

/**
 * The weight a new session starts `variantId` at (its weight field's pre-fill), or null with no
 * history (the field starts blank):
 *  - the hint's weight when it has one to change to: addWeight, reduceAssist and backOff;
 *  - else last time's weight (hold, repsTo15, bodyweight, band, unassisted).
 * With `holdIncrease` (a readiness result that says start light, see holdsIncrease, or a hurt hold
 * on this lift, #994) an increase is never pre-filled: last time's weight instead. A back-off still
 * applies, and a hold never lowers anything.
 */
export function startWeight(
  last: LastWeight | undefined,
  variantId: string,
  holdIncrease: IncreaseHold = false,
  opts: HintOpts = {},
): { weight: number; unit: WeightUnit } | null {
  if (!last) return null;
  // `none` (a custom plan lift): no suggestion, last time's weight
  if (opts.progression === 'none') return { weight: last.weight, unit: last.unit };
  // A scheduled lighter week (#1003): the reduced weight
  const lighter = lighterFor(last, variantId, opts);
  if (lighter) return { weight: lighter.weight, unit: lighter.unit };
  const hint = hintFor(last, variantId, opts);
  if (hint.type === 'backOff' || (raisesWeight(hint) && !holdsFor(holdIncrease, variantId))) return { weight: hint.nextWeight, unit: hint.unit };
  return { weight: last.weight, unit: last.unit };
}

/** startWeight as the field's text and unit ('' and null with no history). */
export function startWeightText(
  last: LastWeight | undefined,
  variantId: string,
  holdIncrease: IncreaseHold = false,
  opts: HintOpts = {},
): { weightText: string; unit: WeightUnit | null } {
  const w = startWeight(last, variantId, holdIncrease, opts);
  return w ? { weightText: formatWeight(w.weight), unit: w.unit } : { weightText: '', unit: null };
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

/** Last time's done working sets in a row at one weight: "90 lb × 12/12". */
export interface LastGroup {
  weight: number;
  unit: WeightUnit;
  reps: (number | null)[];
}

/**
 * Last time's done working sets (warm-ups and eased sets never count), in set order, with the sets in a row at the
 * same weight together. One group: every working set had one weight. Empty when `sets` has none
 * (the line then reads from `weight` and `reps` alone, as before per-set weights).
 */
export function lastGroups(last: Pick<LastWeight, 'sets'>): LastGroup[] {
  const working = last.sets.filter(isProgressSet).sort((a, b) => a.setIndex - b.setIndex);
  const out: LastGroup[] = [];
  for (const x of working) {
    const g = out[out.length - 1];
    if (g && g.weight === x.weight && g.unit === x.unit) g.reps.push(x.reps);
    else out.push({ weight: x.weight, unit: x.unit, reps: [x.reps] });
  }
  return out;
}

/** "Last time" as a list of each weight (`sets`), or only the top weight's sets (`top`). */
export type LastForm = 'sets' | 'top';

/**
 * "Last time" for this variant, by its load: a weight for external moves, help for assisted
 * ("{w} of help", "no help" at 0), and reps only for bodyweight and band (never "0 lb").
 *
 * One weight for every working set: "Last time: 90 lb × 12/12". Different weights (PM ruling,
 * per-set weights): each weight with its unit and its sets' reps, in set order, "Last time: 90 lb ×
 * 12/12, 80 lb × 10" (`form` 'sets'); or, where that doesn't fit the line (lastLineFit), the top
 * weight's sets only, "Last time: top 90 lb × 12/12" (`form` 'top'). Each weight names its unit, so
 * no number is read as reps or as the other set's weight.
 */
export function lastLine(last: LastWeight, variantId: string, atGym: string | null, spoken = false, form: LastForm = 'sets'): string {
  const repsText = (reps: (number | null)[]) => reps.map((r) => r ?? '–').join('/');
  const reps = repsText(last.reps);
  const load = exerciseLoad(variantId);
  if (load === 'bodyweight' || load === 'band') {
    return fmt(atGym ? 'lift.last.reps.otherGym' : 'lift.last.reps', { reps, gym: atGym ?? '' });
  }
  // `spoken`: the screen reader's words, "90 pounds" for "90 lb".
  const weightOf = (n: number, unit: WeightUnit) => {
    const w = spoken ? liftSpoken(n, unit, { storedFirst: true }) : liftText(n, unit, { storedFirst: true });
    return load === 'assisted' ? (n === 0 ? copy['lift.help.none'] : fmt('lift.help', { weight: w })) : w;
  };
  const groups = lastGroups(last);
  if (groups.length > 1) {
    const gym = atGym ?? '';
    if (form === 'top') {
      const top = last.sets
        .filter((x) => isProgressSet(x) && x.weight === last.weight && x.unit === last.unit)
        .sort((a, b) => a.setIndex - b.setIndex)
        .map((x) => x.reps);
      return fmt(atGym ? 'lift.last.top.otherGym' : 'lift.last.top', { weight: weightOf(last.weight, last.unit), reps: repsText(top), gym });
    }
    const sets = groups.map((g) => fmt('lift.last.group', { weight: weightOf(g.weight, g.unit), reps: repsText(g.reps) })).join(', ');
    return fmt(atGym ? 'lift.last.sets.otherGym' : 'lift.last.sets', { sets, gym });
  }
  return fmt(atGym ? 'lift.last.otherGym' : 'lift.last', { weight: weightOf(last.weight, last.unit), reps, gym: atGym ?? '' });
}

/**
 * The "Last time" line for the room it has (dp, one line of the card): the list of each weight
 * when it fits whole on one line, else the top weight's sets (PM ruling). `measured` gives a
 * line's laid-out width at the current text size (the card measures both, unseen); until both are
 * measured, the LABEL_CHAR_DP estimate decides (the Today card's fitLine does the same).
 */
export function lastLineFit(
  last: LastWeight,
  variantId: string,
  atGym: string | null,
  roomDp: number,
  fontScale = 1,
  measured?: (line: string) => number | undefined,
): LastForm {
  const lines = [lastLine(last, variantId, atGym), lastLine(last, variantId, atGym, false, 'top')];
  if (lines[0] === lines[1]) return 'sets';
  return fitsWhole(lines[0], lines, roomDp, fontScale, measured) ? 'sets' : 'top';
}

/**
 * The line that explains today's starting weight, when there is one to explain (the gym card and
 * the plan preview share it). Null with no history, and when nothing about today's weight needs
 * explaining (the gym card then says what to aim for next time; the preview says it's the same).
 *  - A held increase (start light): says the weight stayed, and why.
 *  - A draft that started at the suggestion (`suggested`): explains today's number. The normal
 *    step (5 lb, 2.5 kg, one help step) says the change; a snap to the grid that makes it another
 *    amount names today's weight ("Up to 42.5 kg", never "Up 1.5 kg"); no change at all (the
 *    2000 cap) says the same weight. A back-off always names the weight.
 * `spoken`: the screen reader's words ("pounds", never "lb").
 */
export function todayHint(a: {
  last: LastWeight | undefined;
  variantId: string;
  /** Readiness (true, every lift) or a hurt hold (#994, the lifts for its area). */
  holdIncrease?: IncreaseHold;
  suggested?: boolean;
  spoken?: boolean;
  /** A custom plan lift's rep range and progression (HintOpts); absent: the built-in plan's. */
  plan?: HintOpts;
}): string | null {
  const { last, variantId, spoken = false } = a;
  if (!last || a.plan?.progression === 'none') return null;
  const hint = hintFor(last, variantId, a.plan);
  const range = a.plan?.repRange ?? DEFAULT_REP_RANGE;
  const r = { reps: range.max, min: range.min };
  const weight = (n: number, unit: WeightUnit) => (spoken ? liftSpoken(n, unit, { storedFirst: true }) : liftText(n, unit, { storedFirst: true }));
  const assisted = exerciseLoad(variantId) === 'assisted';
  // The weight field started at last time's weight instead of this increase: say so, in its place.
  if (a.holdIncrease === true && raisesWeight(hint)) return copy[assisted ? 'hint.startLight.assist' : 'hint.startLight'];
  // A hurt hold on this lift (#994): the weight stays, and the card says why with no advice. Never
  // the area: the cover is read at the gym (Security, the PM on #1167); it shows only on the review
  if (a.holdIncrease && a.holdIncrease !== true && holdsFor(a.holdIncrease, variantId) && raisesWeight(hint)) {
    return copy[assisted ? 'hint.hurtHold.assist' : 'hint.hurtHold'];
  }
  // The field started at this suggestion: say why today's number is what it is.
  if (a.suggested && (raisesWeight(hint) || hint.type === 'backOff')) {
    const change = Math.round(Math.abs(hint.nextWeight - last.weight) * 100) / 100;
    const step = weight(change, hint.unit);
    const today = weight(hint.nextWeight, hint.unit);
    // The normal step (5 lb, 2.5 kg) says the change; a snap to the grid (41 to 42.5 kg) names
    // today's weight instead (PM: never "Up 1.5 kg").
    const normal = hint.unit === last.unit && change === weightStep(hint.unit);
    // No change after all (the 2000 cap): the field kept last time's weight, so say the same.
    if (hint.unit === last.unit && change === 0) return fmt(assisted ? 'hint.holdWeight.assist' : 'hint.holdWeight', r);
    if (hint.type === 'addWeight') return normal ? fmt('lift.today.addWeight', { step, ...r }) : fmt('lift.today.addWeight.to', { weight: today, ...r });
    if (hint.type === 'reduceAssist') return normal ? fmt('lift.today.reduceAssist', { step, ...r }) : fmt('lift.today.reduceAssist.to', { weight: today, ...r });
    return fmt(assisted ? 'lift.today.backOff.assist' : 'lift.today.backOff', { weight: today, ...r });
  }
  return null;
}

/**
 * The line under "Last time" on the gym card: todayHint when today's weight needs explaining, else
 * the "Next time" hint. Null with no history (the first-time copy shows instead).
 */
export function hintLine(a: Parameters<typeof todayHint>[0]): string | null {
  if (!a.last || a.plan?.progression === 'none') return null;
  // A scheduled lighter week (#1003): "Lighter week: 8 at 90 lb", the week's top reps
  const lighter = lighterFor(a.last, a.variantId, a.plan);
  if (lighter) {
    const weight = a.spoken ? liftSpoken(lighter.weight, lighter.unit, { storedFirst: true }) : liftText(lighter.weight, lighter.unit, { storedFirst: true });
    return fmt('hint.lighter', { reps: (a.plan?.repRange ?? DEFAULT_REP_RANGE).max, weight });
  }
  return todayHint(a) ?? nextTimeText(hintFor(a.last, a.variantId, a.plan), a.variantId, a.spoken === true);
}

/**
 * A first time with no history, by the exercise's load (PM): a loaded move picks a weight, an
 * assisted one picks its help, a band picks a band, and bodyweight aims for the rep range.
 * `spoken`: "10 to 12" for "10–12".
 */
export function firstTimeLine(variantId: string, repRange: readonly [number, number], spoken = false): string {
  const load = exerciseLoad(variantId);
  if (load === 'bodyweight') {
    const [lo, hi] = repRange;
    const line = fmt('lift.firstTime.bodyweight', { lo, hi });
    return spoken ? line.replace(`${lo}–${hi}`, `${lo} to ${hi}`) : line;
  }
  if (load === 'assisted') return copy['lift.firstTime.assisted'];
  if (load === 'band') return copy['lift.firstTime.band'];
  return copy['lift.firstTime.loaded'];
}

/**
 * The hint's "Next time…" line (the card's words, and the session review's): `spoken` names the
 * unit for a screen reader ("95 pounds"), else "95 lb".
 */
export function nextTimeText(hint: ProgressionHint, variantId: string, spoken = false): string {
  const w = 'nextWeight' in hint ? (spoken ? liftSpoken(hint.nextWeight, hint.unit, { storedFirst: true }) : liftText(hint.nextWeight, hint.unit, { storedFirst: true })) : '';
  // {reps}: the hint's own target (the range's top, or top + 3 for repsTo15)
  const reps = 'targetReps' in hint ? hint.targetReps : DEFAULT_REP_RANGE.max;
  return fmt(hintCopyKey(hint, variantId), { nextWeight: w, prevWeight: w, reps });
}
