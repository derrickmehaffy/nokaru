/**
 * (4a) The plan preview: the next session as Start will open it, before it starts. It runs the
 * same draft builder with the same inputs as initDraft (startInputs: the session number, today's
 * gym, last time's picks at that gym, last weights by gym, and the readiness hold), in memory, and
 * never saves it: no draft, no outbox, no server field. So the preview shows this gym's swaps and
 * the starting weights the gym day will have (startWeight).
 */
import { exerciseLoad, setsFor, weekOf } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import type { GymRow } from '@/features/gyms/schema';
import { copy, fmt, plural } from './copy';
import { lastWeights, nearestLast, nextSequenceNo, type LastWeight, type LastWeightAt } from './data';
import { createDraft, isOpenDraft, liveAdded, loadDraft, parseWeight, possibleSlots, slotOrder, type GymDraft, type SlotDraft } from './draft';
import { gymForSession } from './gymToday';
import { lastUsedBySlot } from './lastUsed';
import { exerciseInfo, FINISHER_MINUTES, WARMUP_MINUTES, type SlotId } from './library';
import { formatWeight, spokenWeight } from './plan';
import { profileToday } from './profileDate';
import { firstTimeLine, todayHint } from './progress';
import { getReadiness, holdsIncrease } from './readiness';
import { recoveryDayFor } from './recoveryDay';

/** What a new session is built from: initDraft and the preview both read these, the same way. */
export interface StartInputs {
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  lastUsed: Record<SlotId, string | null>;
  /** By gym: this gym's last sets when there are any, else any gym's (for "at {gym}"). */
  lastAt: Record<string, LastWeightAt>;
  last: Record<string, LastWeight>;
  holdIncrease: boolean;
  /** "Go lighter today" from the recovery hint, for this date only (recoveryDay.ts). */
  lighter: boolean;
}

export function startInputs(db: Db, now: number = clockNow()): StartInputs {
  // The profile's day, like History and the review (profileDate.ts), not the device's.
  const localDate = profileToday(now);
  const gym = gymForSession(db, localDate);
  const lastAt = lastWeights(db, { gym });
  return {
    sequenceNo: nextSequenceNo(db),
    localDate,
    now,
    gym,
    lastUsed: lastUsedBySlot(db, gym),
    lastAt,
    last: nearestLast(lastAt),
    // A readiness result that says start light: no increase is pre-filled (PM).
    holdIncrease: holdsIncrease(getReadiness()),
    lighter: recoveryDayFor(localDate).lighter,
  };
}

/** A session is open (Resume): the gym day is the plan, so no preview is offered. */
export function draftOpen(db: Db): boolean {
  const d = loadDraft();
  return isOpenDraft(d, nextSequenceNo(db));
}

/** The preview's draft never has a real id: it is never saved. */
export const PREVIEW_ID = 'preview';

export interface Preview {
  draft: GymDraft;
  inputs: StartInputs;
}

/** The next session as Start will create it, in memory only. */
export function previewPlan(db: Db, now: number = clockNow()): Preview {
  const inputs = startInputs(db, now);
  const draft = createDraft({ clientId: PREVIEW_ID, ...inputs });
  return { draft, inputs };
}

/** Minutes per working set (the set and its rest), per warm-up set, and per lift (changeover). */
export const MIN_PER_SET = 2.25;
export const MIN_PER_WARMUP_SET = 1.5;
export const MIN_PER_LIFT = 1;

/**
 * About how long a session takes: the warm-up and the finisher, about 2¼ min per working set,
 * 1½ per warm-up set and 1 per lift for changeovers, rounded to 5. Only the lifts possible at
 * this gym count (a skip adds nothing). Week 1 is about 40, weeks 2 and up about 50.
 */
export function estimateMinutes(d: GymDraft): number {
  let min = WARMUP_MINUTES + FINISHER_MINUTES;
  for (const slot of possibleSlots(d)) {
    const sets = d.exercises[slot].sets;
    const working = sets.filter((s) => !s.warmup).length;
    const warm = sets.length - working;
    min += working * MIN_PER_SET + warm * MIN_PER_WARMUP_SET + MIN_PER_LIFT;
  }
  // Added lifts (lift library) take their time too
  for (const a of liveAdded(d)) {
    const working = a.sets.filter((s) => !s.warmup).length;
    min += working * MIN_PER_SET + (a.sets.length - working) * MIN_PER_WARMUP_SET + MIN_PER_LIFT;
  }
  return Math.round(min / 5) * 5;
}

/**
 * The row's weight in the slot's unit ("90 lb", or "20 lb of help"); none for bodyweight and band,
 * or none typed. `spoken`: as the screen reader says it ("90 pounds").
 */
export function rowWeight(x: Pick<SlotDraft, 'weightText' | 'unit'>, variantId: string, spoken = false): string | null {
  const load = exerciseLoad(variantId);
  if (load === 'bodyweight' || load === 'band' || x.weightText.trim() === '') return null;
  const n = parseWeight(x.weightText);
  const w = spoken ? spokenWeight(n, x.unit) : `${formatWeight(n)} ${x.unit}`;
  // Assisted at 0 is no help at all (QA: never "0 lb of help"), as on the last-time line.
  if (load === 'assisted') return n === 0 ? copy['lift.help.none'] : fmt('lift.help', { weight: w });
  return w;
}

/**
 * A loaded (external) lift whose starting weight is 0: there is nothing to start at, so the
 * preview and Today's card treat it as a first time (QA on #266, PM). Assisted at 0 is "no help",
 * which is a real setting, and stays.
 */
export function zeroLoad(x: Pick<SlotDraft, 'weightText'>, variantId: string): boolean {
  return exerciseLoad(variantId) === 'external' && x.weightText.trim() !== '' && parseWeight(x.weightText) === 0;
}

/** A slot in the preview, in the day's order. */
export type PreviewRow =
  | {
      kind: 'skip';
      slot: SlotId;
      /** "Lat pulldown · not possible here" (muted, never red). */
      text: string;
    }
  | {
      kind: 'lift';
      slot: SlotId;
      /** What the slot is done as: its main exercise or this gym's swap. */
      variantId: string;
      name: string;
      /** "2 × 10–12" */
      sets: string;
      /** "Leg press · 2 × 10–12" */
      title: string;
      /** The starting weight Start pre-fills ("95 lb", "40 lb of help"); null for bodyweight, band or a first time. */
      weight: string | null;
      /** The same, as a screen reader says it ("95 pounds"). */
      weightSaid: string | null;
      /**
       * About today, never "Next time" (PM): why today's weight (todayHint, the gym card's line),
       * "Same as last time: 100 lb" when it isn't changing, or the first-time line by load.
       */
      why: string;
      whySaid: string;
      /** `why` already names the weight ("Same as last time: 100 lb"): the row doesn't repeat it. */
      whyNamesWeight: boolean;
      /** "Instead of Lat pulldown" for a swap. */
      swap: string | null;
      /** "Light warm-up set first, about half weight" where the lift has one. */
      warmup: string | null;
      /** The whole row as a screen reader says it, units in words. */
      label: string;
      last: LastWeight | undefined;
    };

/** End a spoken part with one full stop. */
const sentence = (s: string) => (/[.:]$/.test(s) ? s : `${s}.`);

/**
 * The preview's rows: every slot in the day's order, as the gym day will open it. A lift says its
 * prescription, the weight Start pre-fills and why (the same line as the gym card); a swap names
 * the machine it stands in for; a slot with nothing possible here is a muted skip row.
 */
export function previewRows({ draft, inputs }: Preview): PreviewRow[] {
  const { planWeek } = weekOf(draft.sequenceNo);
  const open = possibleSlots(draft);
  return slotOrder(draft).map((slot): PreviewRow => {
    const main = exerciseInfo(slot)!;
    const x: SlotDraft = draft.exercises[slot];
    if (!open.includes(slot) || x.exercise === null) return { kind: 'skip', slot, text: fmt('lift.skip.row', { machine: main.name }) };
    const variantId = x.exercise;
    const info = exerciseInfo(variantId) ?? main;
    const [lo, hi] = info.repRange;
    // The plan week's sets, or the lighter version's (Go lighter today).
    const n = setsFor({ planWeek, exercise: variantId, lighterWeek: draft.lighter === true }).requiredSets;
    const sets = fmt('plan.sets', { sets: n, lo, hi });
    const last = inputs.last[variantId];
    const hint = { last, variantId, holdIncrease: draft.holdIncrease === true, suggested: draft.suggested === true };
    // A loaded lift at 0 (QA on #266): no "Same as last time: 0 lb" or "Start at 0 lb"; it reads as a first time.
    const zero = zeroLoad(x, variantId);
    const whyOf = (spoken: boolean) =>
      !last || zero
        ? firstTimeLine(variantId, info.repRange, spoken)
        : (todayHint({ ...hint, spoken }) ?? sameAsLast(x, variantId, info.repRange, spoken));
    const why = whyOf(false);
    const whySaid = whyOf(true);
    const whyNamesWeight = last !== undefined && !zero && todayHint(hint) === null && rowWeight(x, variantId) !== null;
    const swap = variantId !== slot ? fmt('lift.swap.instead', { machine: main.name }) : null;
    const warmup = x.sets.some((s) => s.warmup)
      ? copy[exerciseLoad(variantId) === 'external' ? 'lift.warmup' : 'lift.warmup.easy']
      : null;
    const weight = zero ? null : rowWeight(x, variantId);
    const spoken = zero ? null : rowWeight(x, variantId, true);
    const label = [
      fmt('plan.row.a11y', { machine: info.name, sets: n, setsWord: plural(n, 'set', 'sets'), lo, hi }) + (spoken && !whyNamesWeight ? `, ${spoken}` : ''),
      whySaid,
      swap,
      warmup,
    ]
      .filter((p): p is string => p !== null)
      .map(sentence)
      .join(' ');
    return {
      kind: 'lift',
      slot,
      variantId,
      name: info.name,
      sets,
      title: fmt('plan.row', { machine: info.name, sets }),
      weight,
      weightSaid: spoken,
      why,
      whySaid,
      whyNamesWeight,
      swap,
      warmup,
      label,
      last,
    };
  });
}

/**
 * A lift that isn't changing today, as the preview says it (PM: the preview is about today, not
 * next time): "Same as last time: 100 lb", "… 40 lb of help", "… no help", "Same band as last
 * time", and bodyweight aims for its rep range. `spoken` names the unit in words.
 */
function sameAsLast(x: Pick<SlotDraft, 'weightText' | 'unit'>, variantId: string, repRange: readonly [number, number], spoken: boolean): string {
  const load = exerciseLoad(variantId);
  if (load === 'bodyweight') return firstTimeLine(variantId, repRange, spoken);
  if (load === 'band') return copy['plan.today.same.band'];
  if (x.weightText.trim() === '') return firstTimeLine(variantId, repRange, spoken);
  const n = parseWeight(x.weightText);
  const w = spoken ? spokenWeight(n, x.unit) : `${formatWeight(n)} ${x.unit}`;
  if (load === 'assisted') return n === 0 ? copy['plan.today.same.noHelp'] : fmt('plan.today.same.assist', { help: w });
  return fmt('plan.today.same', { weight: w });
}
