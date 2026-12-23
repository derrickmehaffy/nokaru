/**
 * (4a) The plan preview: the next session as Start will open it, before it starts. It runs the
 * same draft builder with the same inputs as initDraft (startInputs: the session number, today's
 * gym, last time's picks at that gym, last weights by gym, and the readiness hold), in memory, and
 * never saves it: no draft, no outbox, no server field. So the preview shows this gym's swaps and
 * the starting weights the gym day will have (startWeight).
 */
import { exerciseLoad } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import type { GymRow } from '@/features/gyms/schema';
import { copy, fmt, plural } from './copy';
import { lastWeights, nearestLast, nextSequenceNo, type LastWeight, type LastWeightAt } from './data';
import { holdOf, latestHurtHold, type HurtHold } from './hurtHold';
import { addedRequired, createDraft, createPlanDraft, isOpenDraft, liveAdded, loadDraft, parseWeight, possibleSlots, slotOrder, slotSets, type GymDraft, type SlotDraft } from './draft';
import { gymForSession } from './gymToday';
import { lastUsedBySlot } from './lastUsed';
import { exerciseInfo, FINISHER_MINUTES, liftInfo, WARMUP_MINUTES, type SlotId } from './library';
import { liveKeptLifts } from './keptLifts';
import { serverHasLiftLibrary, serverHasPlanWeekReps, serverHasSupersets } from '@/features/appConfig/appConfig';
import { profileToday } from './profileDate';
import { firstTimeLine, todayHint } from './progress';
import { getReadiness, holdsIncrease } from './readiness';
import { recoveryDayFor } from './recoveryDay';
import { dayExercise, draftPlanOf, planHintOpts } from './planDraft';
import { groupsFromPlanDay } from './supersets';
import { activePlan, planPosition } from './trainingPlans';
import { liftSpoken, liftText } from '@/units/lift';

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
  /** #994: the latest "Did anything hurt?" yes: increases hold on that area's lifts only. */
  hurtHold?: HurtHold | null;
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
    hurtHold: latestHurtHold(db),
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

/**
 * The session Start creates now (initDraft) and the preview shows (previewPlan), from the same
 * inputs: the active custom plan's next day when there is one (training-plans.md §7: from the next
 * Start, numbered as a repeat is, so the built-in plan never moves), else the built-in plan's next
 * session. Kept lifts are appended either way, only while the server takes added lifts.
 */
export function startDraft(db: Db, clientId: string, inputs: StartInputs): GymDraft {
  const { lastAt: _byGym, ...rest } = inputs;
  const kept = serverHasLiftLibrary() ? liveKeptLifts(db).map((r) => r.exerciseId) : [];
  const plan = activePlan(db);
  if (plan) {
    const position = planPosition(db, plan);
    const day = draftPlanOf(plan, position, { weekReps: serverHasPlanWeekReps(), lastWeekOf: (id) => rest.last[id]?.planWeekNo });
    const draft = createPlanDraft({ ...rest, clientId, sequenceNo: Math.max(1, inputs.sequenceNo - 1), plan: day, kept });
    // supersets.md §1: the day's groups, only while the server takes them (an older one strips them)
    const groups = serverHasSupersets() ? groupsFromPlanDay(position.day) : [];
    return groups.length > 0 ? { ...draft, groups } : draft;
  }
  return createDraft({ clientId, ...rest, kept });
}

/** The next session as Start will create it, in memory only. */
export function previewPlan(db: Db, now: number = clockNow()): Preview {
  const inputs = startInputs(db, now);
  // The kept lifts too, as Start appends them (initDraft): the preview is what Start will give (PM)
  const draft = startDraft(db, PREVIEW_ID, inputs);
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
  const w = spoken ? liftSpoken(n, x.unit, { storedFirst: true }) : liftText(n, x.unit, { storedFirst: true });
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

/** A slot in the preview, in the day's order, then the added (kept) lifts. `slot` is the row's key: a plan slot, or an added lift's id. */
export type PreviewRow =
  | {
      kind: 'skip';
      slot: string;
      /** "Lat pulldown · not possible here" (muted, never red). */
      text: string;
    }
  | {
      kind: 'lift';
      slot: string;
      /** "Kept" (or "Added") under the name, for a lift that isn't the plan's, as its gym day card says. */
      badge: string | null;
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
  const open = possibleSlots(draft);
  const lift = (key: string, x: SlotDraft, variantId: string, mainName: string, n: number, badge: string | null): PreviewRow => {
    const info = exerciseInfo(variantId) ?? liftInfo(variantId)!;
    // A custom plan lift's own rep range, else the library's
    const range = planHintOpts(draft, key)?.repRange;
    const [lo, hi] = range ? [range.min, range.max] : info.repRange;
    const sets = fmt('plan.sets', { sets: n, lo, hi });
    const last = inputs.last[variantId];
    // A custom plan lift's rep range and progression (planHintOpts): its hint follows them
    const hint = { last, variantId, holdIncrease: holdOf(draft), suggested: draft.suggested === true, plan: planHintOpts(draft, key) };
    // A loaded lift at 0 (QA on #266): no "Same as last time: 0 lb" or "Start at 0 lb"; it reads as a first time.
    const zero = zeroLoad(x, variantId);
    const whyOf = (spoken: boolean) =>
      !last || zero
        ? firstTimeLine(variantId, info.repRange, spoken)
        : (todayHint({ ...hint, spoken }) ?? sameAsLast(x, variantId, info.repRange, spoken));
    const why = whyOf(false);
    const whySaid = whyOf(true);
    const whyNamesWeight = last !== undefined && !zero && todayHint(hint) === null && rowWeight(x, variantId) !== null;
    const swap = variantId !== key && badge === null ? fmt('lift.swap.instead', { machine: mainName }) : null;
    const warmup = x.sets.some((s) => s.warmup)
      ? copy[exerciseLoad(variantId) === 'external' ? 'lift.warmup' : 'lift.warmup.easy']
      : null;
    const weight = zero ? null : rowWeight(x, variantId);
    const spoken = zero ? null : rowWeight(x, variantId, true);
    const label = [
      fmt('plan.row.a11y', { machine: info.name, sets: n, setsWord: plural(n, 'set', 'sets'), lo, hi }) + (spoken && !whyNamesWeight ? `, ${spoken}` : ''),
      badge,
      whySaid,
      swap,
      warmup,
    ]
      .filter((p): p is string => p !== null)
      .map(sentence)
      .join(' ');
    return {
      kind: 'lift',
      slot: key,
      badge,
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
  };
  const plan = slotOrder(draft).map((slot): PreviewRow => {
    // A custom plan day's lift by its library or catalogue name (dayExercise), else the slot's machine
    const main = dayExercise(draft, slot)!;
    const x: SlotDraft = draft.exercises[slot];
    if (!open.includes(slot) || x.exercise === null) return { kind: 'skip', slot, text: fmt('lift.skip.row', { machine: main.name }) };
    // The plan week's sets, or the lighter version's (Go lighter today); a custom plan's own count
    const n = slotSets(draft, slot).requiredSets;
    return lift(slot, x, x.exercise, main.name, n, null);
  });
  // The kept lifts Start appends, in the gym day's order (QA 1 on #797): the lifts done today first,
  // each a lift row with its badge, then those this gym can't do, each its "Not set up at {gym}" row
  // (muted, as a skip)
  const shown = (draft.added ?? []).filter((a) => !a.skipped && liftInfo(a.id));
  const added = [...shown.filter((a) => !a.notSetUp), ...shown.filter((a) => a.notSetUp)].flatMap((a): PreviewRow[] => {
    const info = liftInfo(a.id)!;
    if (a.notSetUp) {
      // No gym: "Not set up at this gym", the picker's own words (picker.gym.none, PM)
      const where = fmt('lift.notSetUp', { gym: inputs.gym?.name ?? copy['picker.gym.none'] });
      return [{ kind: 'skip', slot: a.id, text: `${info.name} · ${where}` }];
    }
    const badge = copy[a.kept ? 'lift.added.kept.badge' : 'lift.added.badge'];
    return [lift(a.id, { ...a, exercise: a.id, status: 'main' }, a.id, info.name, addedRequired(draft, a.id), badge)];
  });
  return [...plan, ...added];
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
  const w = spoken ? liftSpoken(n, x.unit, { storedFirst: true }) : liftText(n, x.unit, { storedFirst: true });
  if (load === 'assisted') return n === 0 ? copy['plan.today.same.noHelp'] : fmt('plan.today.same.assist', { help: w });
  return fmt('plan.today.same', { weight: w });
}
