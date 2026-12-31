/**
 * The in-progress gym session. Persisted to the SQLite kv-store on every
 * change so it survives an app kill and the fold/unfold remount.
 * Timers store their end timestamp, never a tick count.
 */
import Storage from 'expo-sqlite/kv-store';

import { isoWithOffset } from '@/data/clock';
import {
  MAX_SETS_PER_LIFT,
  PRESETS,
  SLOTS,
  exerciseLoad,
  isCatalogLift,
  selectExercise,
  setsFor,
  topWorkingWeight,
  weekOf,
  type PresetId,
  type Selection,
  type SlotOutcome,
  type WeightUnit,
  canDo,
  hasFamily,
  pruneSupersets,
  CARDIO_SPEED_UNITS,
  type CardioSpeedUnit,
} from '@nokaru/shared';

import type { EquipmentProfileValue, GymRow } from '@/features/gyms/schema';
import { doneWorkingSets } from './setCount';
import { groupOf, groupStep, lastTickedInGroup, storedGroups, type DraftGroup } from './supersets';
import type { LastWeight, SessionDraftInput } from './data';
import { copy } from './copy';
import { candidatesFor, exerciseInfo, FINISHER_MINUTES, liftInfo, liftName, swapInfo, WARMUP_MINUTES, type SlotId } from './library';
import { draftSlots, planCandidates, planHintOpts, planLiftOf, planSets, selectPlanLift, storedDraftPlan, type DraftPlan, type DraftPlanLift } from './planDraft';
import { defaultReps, formatWeight, MAX_WEIGHT } from './plan';
import { holdOf, holdsFor, parseHurtHold, type HurtHold, type IncreaseHold } from './hurtHold';
import { emptyBarWeight, sledsOf, type Sleds } from './weightBasis';
import type { PlateSetup } from './plates';
import { suggestedWarmupWeight, WARMUP_1_REPS } from './warmup';
import { lighterFor, startWeightText, type HintOpts } from './progress';
import type { WorkoutCardio, WorkoutSessionRow, WorkoutSet } from './schema';
import type { SetEffort, SetTag } from './setEffort';
import { serverHasSetEffort } from '@/features/appConfig/appConfig';

export const DRAFT_KEY = 'gym.draft';
/**
 * The "Rest done" notification's pending "Log as planned" (restAction.ts): its one-time nonce and the
 * set's expected values. Device-only, beside the draft and cleared with it (clearDraft): never in
 * the notification, never in toSessionInput. A key of its own, not a draft field, because the gym
 * day keeps the draft in memory and saves all of it on every edit: a field would be written over.
 */
export const REST_ACTION_KEY = 'gym.restAction';

export interface DraftSet {
  setIndex: number;
  warmup: boolean;
  reps: number;
  done: boolean;
  /**
   * Epoch ms (the app clock) the set was last ticked done; absent while not done, and in
   * drafts from before it. For per-set heart rate from Health Connect later (spec §6).
   */
  doneAt?: number;
  /**
   * A warm-up row only: which warm-up it is. 2 is the ramp (warmup.ts); absent is warm-up 1 (and
   * every warm-up row in drafts from before the ramp).
   */
  step?: 2;
  /**
   * The set's own weight, in the lift's unit. Kept once it is changed on its own (`adjusted`) or
   * ticked done (what was lifted); absent, the row shows and saves its default: a warm-up the
   * suggestion worked out from the lift's weight (warmupPlan), a working set the lift's weight
   * (setWeight). Drafts from before per-set weights have it on warm-up rows only.
   */
  weight?: number;
  /** Changed on its own (a sheet, or "Use for the sets after this"): it keeps its own weight. */
  adjusted?: true;
  /**
   * A warm-up row from the lift's saved warm-up (#976): its share of the working weight, 20–95 in
   * steps of 5, in place of the step's default. Device-only: toSessionInput sends the weight, never this.
   */
  pct?: number;
  /**
   * A plan slot's set done as another of the slot's variants (owner feedback 2026-12-16: one set of
   * seated leg curls, one lying): its exercise id. Absent: the slot's exercise (`SlotDraft.exercise`),
   * as in every draft from before. Saved as the set's own `swapId`; the slot still counts as one lift.
   */
  variant?: string;
  /**
   * Ticked by a voice command (mcp-live-gym.md §4): the row shows a mic until the session ends.
   * Device-only: toSessionInput never sends it.
   */
  byVoice?: true;
  /**
   * Ticked by the "Rest done" notification's "Log as planned" (restAction.ts). Device-only, like
   * byVoice: toSessionInput never sends it.
   */
  fromNotification?: true;
  /**
   * The set's key in the live snapshot (live/snapshot.ts stampLiveKeys), given once when it's first
   * published and kept through every edit that keeps the row (a warm-up made a working set keeps
   * its own). Device-only: toSessionInput never sends it.
   */
  liveKey?: number;
  /**
   * #950: how the set felt, one optional tap after ticking it (setEffort.ts), only with the
   * feature on. Absent: not rated (today's rule). Cleared when the set is unticked.
   */
  effort?: SetEffort;
  /** #950: a drop set or a set to failure, from the set's own sheet. Never on a warm-up. */
  tag?: SetTag;
  /**
   * eased-sets.md: a lighter working set (a scheduled lighter week's with a weight drop, #1003).
   * Saved as `eased`, so "last time", progression and bests skip it; pushData sends it only with
   * app-config easedSets. Never on a warm-up.
   */
  eased?: true;
}

/**
 * A working set's weight as shown and saved: its own (changed on its own, or what was lifted once
 * ticked), else the lift's weight (`lift`, the parsed weight field). A warm-up: warmupSetWeight.
 */
export function workingSetWeight(s: DraftSet, lift: number): number {
  if (typeof s.weight === 'number' && Number.isFinite(s.weight)) return Math.max(0, Math.min(MAX_WEIGHT, s.weight));
  return lift;
}

/** Set `index`'s weight, warm-up or working (a warm-up's default is its suggestion, plates included). */
export function setWeight(
  x: Pick<SlotDraft, 'sets' | 'weightText' | 'unit'> & { exercise?: string | null; id?: string },
  index: number,
  plates: PlateSetup | null = null,
): number {
  const s = x.sets[index];
  if (!s) return 0;
  const lift = parseWeight(x.weightText);
  // The lift: a slot's exercise, or an added lift's id (a warm-up never goes below its empty bar)
  return s.warmup ? warmupSetWeight(s, lift, x.unit, plates, emptyBarWeight(x.exercise ?? x.id, x.unit)) : workingSetWeight(s, lift);
}

const clampWeight = (w: number) => (Number.isFinite(w) ? Math.max(0, Math.min(MAX_WEIGHT, Math.round(w * 100) / 100)) : 0);

/** Set `index` changed on its own to `weight`: it keeps it, whatever the lift's weight does later. */
export function withSetWeight(sets: DraftSet[], index: number, weight: number): DraftSet[] {
  return sets.map((s, i) => (i === index ? { ...s, weight: clampWeight(weight), adjusted: true as const } : s));
}

/**
 * "Use for the sets after this": every set after `index` that isn't done takes `weight` as its own
 * (a done set never changes by itself), and so does set `index`.
 */
export function applyToSetsAfter(sets: DraftSet[], index: number, weight: number): DraftSet[] {
  const w = clampWeight(weight);
  return sets.map((s, i) => (i === index || (i > index && !s.done) ? { ...s, weight: w, adjusted: true as const } : s));
}

/** The sets with every working set's own weight dropped (a swap: each follows the new lift's weight). */
export function workingWeightsCleared(sets: DraftSet[]): DraftSet[] {
  if (!sets.some((s) => !s.warmup && (s.weight !== undefined || s.adjusted))) return sets;
  return sets.map((s) => {
    if (s.warmup || (s.weight === undefined && !s.adjusted)) return s;
    const { weight: _w, adjusted: _a, ...rest } = s;
    return rest;
  });
}

/** Whether any set after `index` isn't done ("Use for the sets after this" would change one). */
export function hasSetAfter(sets: readonly DraftSet[], index: number): boolean {
  return sets.some((s, i) => i > index && !s.done);
}

/**
 * Set `index` ticked or unticked (toggleSetDone), with its weight: ticked, it keeps what was lifted
 * (`shown`, the weight its row showed) so it never changes by itself after; unticked and never
 * changed on its own, it follows its default again. A working set ticked with no weight (0, a
 * blank field) keeps following the lift's weight, so a weight typed just after still applies.
 */
export function tickSet(sets: DraftSet[], index: number, at: number, shown: number): DraftSet[] {
  const nowDone = !sets[index]?.done;
  return toggleSetDone(sets, index, at).map((s, i) => {
    if (i !== index || s.adjusted) return s;
    if (nowDone && (s.warmup || shown > 0)) return { ...s, weight: shown };
    if (s.weight === undefined) return s;
    const { weight: _w, ...rest } = s;
    return rest;
  });
}

/**
 * A new working set at the end ("+ set"): the plan's reps, and the weight of the working set above
 * when that one was changed on its own (else it follows the lift's weight, like every other set).
 */
export function addWorkingSet(x: SlotDraft, reps: number): SlotDraft {
  const working = x.sets.filter((s) => !s.warmup);
  // The lift's ceiling holds here too, so a double tap on Add a set can't pass it (Security on #809)
  if (working.length >= MAX_SETS_PER_LIFT) return x;
  const above = working[working.length - 1];
  const own = above?.adjusted && typeof above.weight === 'number' ? { weight: above.weight, adjusted: true as const } : {};
  return { ...x, sets: [...x.sets, { setIndex: working.length + 1, warmup: false, reps, done: false, ...own }] };
}

/** The working sets numbered 1, 2, … in row order (warm-ups first, as the card shows them). */
function renumber(sets: DraftSet[]): DraftSet[] {
  const warm = sets.filter((s) => s.warmup);
  let n = 0;
  return [...warm, ...sets.filter((s) => !s.warmup).map((s) => (s.setIndex === ++n ? s : { ...s, setIndex: n }))];
}

/**
 * ⋯ › "Make it a working set": warm-up row `index` becomes the lift's first working set (the
 * working sets after it move up one), at `weight` (the weight its row showed) as its own, with its
 * reps, tick and doneAt. It then counts for progression, records and the set count. The lift's
 * warm-up rows stop following the setting and the weight (`warmupsFixed`), so none comes back.
 */
export function warmupToWorking(x: SlotDraft, index: number, weight: number): SlotDraft {
  const s = x.sets[index];
  if (!s?.warmup) return x;
  // The lift's ceiling holds here too: at it, a warm-up stays a warm-up (Security on #811)
  if (x.sets.filter((o) => !o.warmup).length >= MAX_SETS_PER_LIFT) return x;
  const { step: _step, ...rest } = s;
  const made: DraftSet = { ...rest, warmup: false, setIndex: 0, weight: clampWeight(weight), adjusted: true };
  const others = x.sets.filter((_, i) => i !== index);
  const warm = others.filter((o) => o.warmup);
  return { ...x, warmupsFixed: true, sets: renumber([...warm, made, ...others.filter((o) => !o.warmup)]) };
}

/**
 * ⋯ › "Turn off warm-up sets" (UI/UX deep dive #2): every warm-up row not yet ticked goes, on every
 * lift, and none comes back this session (`warmupsFixed`, as for one removed warm-up). A warm-up
 * already ticked is a logged set and stays. Working sets keep their setIndex (warm-ups are 0).
 * "Always" also turns the setting off (warmupSetting.ts); this does the current session.
 */
export function turnOffWarmups(d: GymDraft): GymDraft {
  const exercises = { ...d.exercises };
  for (const slot of Object.keys(exercises) as SlotId[]) {
    const x = exercises[slot];
    exercises[slot] = { ...x, warmupsFixed: true, sets: x.sets.filter((s) => !s.warmup || s.done) };
  }
  const added = d.added?.map((a) => ({ ...a, warmupsFixed: true as const, sets: a.sets.filter((s) => !s.warmup || s.done) }));
  return { ...d, exercises, ...(added ? { added } : {}) };
}

/** ⋯ › "Remove this warm-up": warm-up row `index` goes, and no warm-up row comes back for the lift. */
export function removeWarmup(x: SlotDraft, index: number): SlotDraft {
  if (!x.sets[index]?.warmup) return x;
  return { ...x, warmupsFixed: true, sets: x.sets.filter((_, i) => i !== index) };
}

/**
 * The sets with set `index` ticked or unticked. Ticking records when (`at`, re-ticking
 * records a new time); unticking drops it. Every other set, and the set's reps, are kept.
 */
export function toggleSetDone(sets: DraftSet[], index: number, at: number): DraftSet[] {
  return sets.map((s, i) => {
    if (i !== index) return s;
    if (!s.done) return { ...s, done: true, doneAt: at };
    // Unticked: no longer done, so no longer rated (#950: effort is only on a done set)
    const { doneAt: _dropped, effort: _effort, ...rest } = s;
    return { ...rest, done: false };
  });
}

export interface DraftExercise {
  /**
   * Kept as typed so "92.5" shows exactly as entered (see sanitizeWeightText). The lift's weight:
   * every working set without its own weight uses it (workingSetWeight).
   */
  weightText: string;
  unit: WeightUnit;
  sets: DraftSet[];
  /**
   * A warm-up of this lift was removed or made a working set (⋯): its warm-up rows no longer follow
   * the setting or the weight (syncWarmups leaves them as they are). Absent: false.
   */
  warmupsFixed?: true;
}

/**
 * One slot of the session. `exercise` is what is done for the slot (the slot's main
 * exercise, or a swap); null when nothing is possible here (`skip`) or everything is
 * busy (`allBusy`), and then it has no sets. `skippedForSession` is "Not here" (H1): the
 * slot is left out for this session only.
 */
export interface SlotDraft extends DraftExercise {
  exercise: string | null;
  status: 'main' | 'swap' | 'lastUsed' | 'skip' | 'allBusy';
  skippedForSession?: boolean;
}

/**
 * A lift added to today's session from the catalogue (lift library, gym.md "Added lifts in
 * `slots`"): not a plan slot. Its sets save under its own id (`exerciseId` = `id`, no `swapId`).
 * - `kept`: it came from the user's kept lifts (or was kept when added): the card says "Kept".
 * - `notSetUp`: a kept lift this gym's equipment can't do; skipped unless the user adds the
 *   equipment or does it anyway (clears it).
 * - `skipped`: skipped today. It saves as a skipped entry and none of its sets.
 */
export interface AddedLift extends DraftExercise {
  id: string;
  kept?: true;
  notSetUp?: true;
  skipped?: true;
}

/** At most this many added lifts in one session (gym.md: 6 plan slots, the extra and 8 added fit the 20 slots). */
export const MAX_ADDED_LIFTS = 8;

export interface CardioTimer {
  /** Epoch ms the running countdown ends at, or null when not running. */
  endAt: number | null;
  /**
   * Epoch ms the countdown was started (for "stopped early" minutes). Kept once the block is
   * done (cardioDone), so the session says when it started; null when ticked without the timer.
   */
  startedAt: number | null;
  /** Minutes credited once marked done; null while not done. */
  doneMinutes: number | null;
  /**
   * A treadmill walk's speed as the treadmill shows it (mph or km/h, 0–25; owner feedback
   * 2026-12-30): prefilled from the last walk, changed on the card, saved with the block. Absent:
   * none known. Incline is never asked for: it changes as you go, so it's left out (none recorded).
   */
  speed?: number;
  /** The unit `speed` is in, saved with it (gym.md CardioBlock `speedUnit`). Absent: unknown. */
  speedUnit?: CardioSpeedUnit;
}

export interface RestState {
  endAt: number;
  durationMs: number;
  /** Name of what comes next (exercise or finisher), for the panel and notification. */
  nextLabel: string;
  /**
   * The slot whose set started this rest, and its place in the day's order then (absent in
   * rests stored before them). "Next" is recomputed from them (nextSlotAfter), so a swap,
   * Skip, Do later or Not here during the rest renames it.
   */
  afterSlot?: SlotId;
  afterIndex?: number;
}

/**
 * Draft v2. The gym's equipment is frozen in at start (`equipment`, a copy): editing the
 * gym later never changes an open session; only "Not here" (H1) edits it live. With no
 * gym the snapshot is PRESETS['big-box'] (the phase 1 plan). `gymClientId` is the
 * session's gym (its clientId; flush sends the documentId) and is what the delete
 * "in use" check reads (openSessionGymRef).
 */
export interface GymDraft {
  v: 2;
  clientId: string;
  sequenceNo: number;
  localDate: string;
  startedAt: string;
  gymClientId: string | null;
  equipment: EquipmentProfileValue;
  busy: string[];
  exercises: Record<SlotId, SlotDraft>;
  /** The day's order of the slots after "Do later" (H3); absent: program order. Saving keeps program order. */
  order?: SlotId[];
  /**
   * The last Do later (on the phone or by voice): which slot and when. Voice's queue stays on the
   * lift last worked on while it has a set left (live/snapshot.ts lastWorked), unless it was put off
   * after its last tick (QA 2 on #812). Local to this draft, never saved with the session.
   */
  putOff?: { slot: SlotId; at: number };
  /** Lifts added today (lift library), in the order added; absent: none. They come after the plan's lifts. */
  added?: AddedLift[];
  /**
   * Added lifts whose barbell tier note is settled for today: answered on its card (a lift that came in
   * at Start, kept or repeated, on a caution or refer day: the PM), or picked from Add a lift (the
   * pick's own note rule applies there). Device-only: toSessionInput never sends it.
   */
  tierNoted?: string[];
  warmup: CardioTimer;
  finisher: CardioTimer;
  rest: RestState | null;
  /**
   * Set at start when the readiness result says start light (holdsIncrease): no weight is
   * pre-filled higher than last time's this session (a swap's included). Absent: false.
   */
  holdIncrease?: true;
  /**
   * #994: set at start from the latest "Did anything hurt?" yes (latestHurtHold): increases hold on
   * that area's lifts only (hurtHold.ts; fail safe: "other", no area or an unknown lift holds). Never
   * lowers a weight; with holdIncrease, readiness wins (holdOf). Absent: none.
   */
  hurtHold?: HurtHold;
  /**
   * The weights were pre-filled from the progression's suggestion (startWeight), so the card
   * explains today's number. Absent in a draft started before that (it pre-filled last time's
   * weight): the card keeps the "Next time" hint.
   */
  suggested?: true;
  /**
   * "Start now" (owner feedback on 1.2.1: machines were busy): the exercise the user chose to do
   * now, out of the day's order. Local to this device and this draft: toSessionInput never sends
   * it, so it is cleared with the draft on save or discard. It counts only while that slot is still
   * done this session as that exercise (a swap, a skip or Do later drops it) and has a required
   * set left; then the day's order (currentSlot) takes over again. See startedNow.
   */
  startNow?: StartNow;
  /**
   * "Do this again" (P14): the saved session (its clientId) this one repeats. Saved on the row as
   * `repeatOf` (phase 2), sent to the server only with `gymRepeats` (sync.ts FLAGGED_FIELDS). A
   * repeat reuses the current highest plan sequenceNo (and so its planWeek), so saving it never
   * advances the plan (PM).
   */
  repeatOf?: string;
  /**
   * Supersets (supersets.md, #956): the lifts done in alternating rounds this session, by their keys.
   * From a grouped plan day at Start, a repeat's source, or "Pair with next lift"; saved pruned to
   * done lifts (toSessionInput). Absent: none.
   */
  groups?: DraftGroup[];
  /** How the repeat was built (set with repeatOf): the header, and the re-picks after a gym change. */
  repeat?: RepeatPlan;
  /**
   * #1004: a repeat's library swaps offered behind the rack question (and #1151, a plan day's own
   * lift that needs only the rack's safeties) (the gym's rack isn't known to
   * catch the bar). The slot starts as its own lift, so nothing is done as the swap without an
   * explicit Yes (QA 2 on #1110: a voice log_set could tick it while the question was up). Yes marks
   * the rack and swaps the slot while it has no done set; No or Not sure keeps its own lift
   * (repeatRack.ts). Device-only: never saved on the session.
   */
  rackAsk?: { slot: SlotId; lift: string }[];
  /**
   * plan-week-values.md §2a (#1003): on a scheduled lighter week, each lighter plan lift's working weight
   * `W` by the exercise it can be done as (its plan candidates), from Start. A done working set of that
   * exercise below `W` (in the same unit) is saved `eased`, so "last time" and progression skip it; at
   * `W` or above (typed back up) it counts as a normal set. No entry (the floor, no history): not eased.
   */
  lighterW?: Record<string, { weight: number; unit: WeightUnit }>;
  /**
   * A custom training plan's day (training-plans.md §5, §7; planDraft.ts): copied from the active
   * plan at Start and never re-read, so an edit or a switch applies from the next Start. With it,
   * `exercises` are keyed by the day's plan lifts (draftSlots) instead of the six built-in slots,
   * and the session saves the plan fields. Never with `repeatOf`.
   */
  plan?: DraftPlan;
  /**
   * "Go lighter today" (P11, the recovery hint): this session is the plan's lighter version, a set
   * fewer on each lift and no optional set (setsFor's `lighterWeek`). Today's draft only: the plan,
   * its sequence and later sessions never change, and toSessionInput never sends it (device only,
   * like startNow). Changed only before the first working set is done (setLighter).
   */
  lighter?: true;
  /**
   * Live gym logging (mcp-live-gym.md §2, §4): the snapshot version and what was done with each
   * voice command. Device-only: toSessionInput never sends it, and it goes with the draft.
   */
  live?: LiveDraft;
  /**
   * The sets "Log as planned" ticked from the notification (restAction.ts), for the gym day's toast
   * and its Undo. Device-only: toSessionInput never sends it, and it goes with the draft.
   */
  notif?: NotifDraft;
}

/** A set ticked from the notification: where, and the row before and after, for the toast's Undo. */
export interface NotifTick {
  /** The nonce the press used (single use, so unique in the session). */
  id: string;
  slot: SlotId;
  /** The set as restAction.ts names it (setKeyOf). */
  setKey: string;
  before: DraftSet;
  after: DraftSet;
  /** The end of the rest this tick started: the toast's Undo ends that rest too, if still running as it was. */
  restEndAt?: number;
  /** The toast has said so. */
  shown?: true;
  /** Unticked by the toast's Undo. */
  undone?: true;
}

export interface NotifDraft {
  /** Bumped by every tick from the notification: the open gym day adopts the stored draft when it's ahead. */
  seq: number;
  ticks: NotifTick[];
}

/**
 * A lift as live logging names it in the draft: a plan slot (its SlotId) or an added lift (its
 * catalogue id). The two never meet: an added id is never a plan slot id, and never twice (#768).
 */
export type LiftKey = string;

/** A voice-ticked set (set_done applied): where it is, and the row before and after, for an undo. */
export interface LiveTick {
  /** The lift (a slot, or an added lift's id since mcp-voice-control.md). */
  slot: LiftKey;
  /** The set as the snapshot names it (live/snapshot.ts liveRef). */
  ref: { exerciseId: string; setIndex: number };
  before: DraftSet;
  after: DraftSet;
  /** Unticked on the phone (the toast's Undo): a voice undo of it then has nothing left to do. */
  undone?: true;
  /** The end of the rest this tick started, if it started one: the toast's Undo ends that rest too. */
  restEndAt?: number;
}

/** The result posted for a command (the shared LiveCommandResult's shape). */
export interface LiveResult {
  status: 'applied' | 'refused';
  refusal?: 'already_done' | 'changed' | 'session_closed' | 'not_this_session' | 'invalid';
}

export interface LiveDraft {
  /** The last published snapshot's version (absent: none published yet; the first is 0). */
  version?: number;
  /** A later session took voice logging over (409 held_by_other_session): no more publishing or polling. */
  held?: true;
  /** Each command handled so far, by its clientId: a re-poll posts the same result and changes nothing. */
  results?: Record<string, LiveResult>;
  /** Each applied set_done, by its clientId (for undo). */
  ticks?: Record<string, LiveTick>;
  /** Per lift (slot or added id), every live key ever given this session: a key is never reused for another row. */
  used?: Partial<Record<LiftKey, number[]>>;
  /** Each applied `skip_lift`, by its clientId, for its undo (mcp-voice-control.md §5). */
  skips?: Record<string, LiveSkip>;
  /** Each applied `add_lift`, by its clientId, for its undo (§7). */
  adds?: Record<string, LiveAdd>;
  /** Per lift, the last applied `set_weight`: the card says "Changed by Claude" until its next tick (§6). */
  weights?: Record<LiftKey, LiveWeight>;
  /** A `finish` was applied: the screen saves the session (§4), and every later command is refused. */
  finished?: true;
}

/** A voice skip: the lift, and for a plan slot the slot as it was (a skip empties it), for the undo. */
export interface LiveSkip {
  slot: LiftKey;
  before?: SlotDraft;
  /** Un-skipped (by voice, or the toast's Undo). */
  undone?: true;
}

/** A voice add: the lift added. */
export interface LiveAdd {
  id: string;
  undone?: true;
}

/** A voice weight change: its command, and how many sets of the lift were done then. */
export interface LiveWeight {
  clientId: string;
  done: number;
}

/** Weights for a repeat: the usual suggestion per exercise, or that session's own top working weight. */
export type RepeatFill = 'next' | 'same';

export interface RepeatPlan {
  /** The repeated session's number and day, for "Repeat · Session {n} · {date}". */
  sequenceNo: number;
  localDate: string;
  fill: RepeatFill;
  /** Per slot it did: the exercise actually done (its swap when swapped). A slot it skipped is absent. */
  picks: Partial<Record<SlotId, string>>;
  /** Per slot it did: its working-set count (the slot's required sets in this draft). */
  sets: Partial<Record<SlotId, number>>;
  /** Per exercise (swap id when swapped): its top done working weight that session ('same' pre-fills it). */
  weights: Record<string, { weight: number; unit: WeightUnit }>;
  /**
   * Per exercise (swap id when swapped): each working set's own weight that session, in set order
   * ('same' gives each working set its own). Absent in drafts from before per-set weights.
   */
  setWeights?: Record<string, { weights: number[]; unit: WeightUnit }>;
  /**
   * Per slot whose sets were done as more than one variant (mixed variants, e.g. seated then lying
   * leg curl): each working set's variant and weight, in set order. A repeat does each set as that
   * variant again where today's gym can (withRepeatVariants). Read only as the repeat is built.
   */
  variants?: Partial<Record<SlotId, { id: string; weight: number; unit: WeightUnit }[]>>;
  /**
   * The lifts added to that session (lift library) with a done working set, in the order saved, each
   * with its working-set count: a repeat adds them again (PM call 1). Read only as the repeat is
   * built; absent before the lift library and with none.
   */
  added?: { id: string; sets: number }[];
}

export interface StartNow {
  slot: SlotId;
  /** The slot's exercise when it was chosen: a swap to another one since makes the choice stale. */
  exercise: string | null;
}

/** What the slot is done as this session: its swap's name when swapped, else the machine's. */
export function slotName(d: GymDraft, slot: SlotId): string {
  const pick = d.exercises[slot]?.exercise;
  // A plan day's lift: what it is done as, by its library or catalogue name
  if (d.plan) return liftName(pick ?? slot);
  return (pick ? swapInfo(pick, slot)?.name : undefined) ?? exerciseInfo(slot)!.name;
}

/**
 * Whether a slot has a working set still to tick (an optional one too). Warm-ups don't count: a lift
 * whose working sets are all done no longer holds the session, whatever its warm-ups (QA 2's audit).
 */
const hasUnticked = (d: GymDraft, slot: SlotId) => workingSetLeft(d.exercises[slot].sets);

/** Whether `sets` has a working set (not a warm-up) not ticked yet, an optional one included. */
export function workingSetLeft(sets: readonly Pick<DraftSet, 'done' | 'warmup'>[]): boolean {
  return sets.some((s) => !s.done && !s.warmup);
}

/**
 * What comes after a set of `afterSlot` (null: the finisher), for the draft as it is now.
 * Only a slot with a working set still to do is ever named (skipped ones, and ones whose working
 * sets are all done, are passed over; a warm-up left unticked never holds a lift):
 *  - `afterSlot` itself while it is still done this session and has a set to do;
 *  - else the next such slot in the day's order;
 *  - else, with nothing left after it, the first such slot before it (a slot left
 *    behind while working out of order).
 * `afterIndex` is its place in the order when the rest started: a Do later of it since then
 * (the card's "Busy, do later" or ⋯ › Do later) closes its card, so when the rest ends the
 * current exercise opens (activeSlot), and that is what "Next" names.
 */
export function nextSlotAfter(d: GymDraft, afterSlot: SlotId, afterIndex?: number): SlotId | null {
  const open = possibleSlots(d);
  const order = slotOrder(d);
  const at = order.indexOf(afterSlot);
  const toDo = (s: SlotId) => s !== afterSlot && open.includes(s) && hasUnticked(d, s);
  const stillHere = open.includes(afterSlot) && hasUnticked(d, afterSlot);
  const deferred = afterIndex !== undefined && at > afterIndex;
  // Put off mid-rest: the bar names what the advance will open.
  if (deferred) return activeSlot(d);
  // Start now: the chosen exercise is what comes next, from any other card; after its own set it
  // stays while it has a set to do, and once it is finished the day's order takes over again.
  const c = d.startNow;
  if (c && c.slot === afterSlot && choiceHolds(d, c)) {
    return stillHere ? afterSlot : currentSlot(d);
  }
  const chosen = startedNow(d);
  if (chosen && chosen !== afterSlot) return chosen;
  // A superset (supersets.md §2): the group's rounds decide while it has work left
  const step = groupStep(d, afterSlot);
  if (step?.next) return step.next as SlotId;
  if (stillHere) return afterSlot;
  const from = at + 1;
  const later = order.slice(from).find(toDo);
  if (later) return later;
  return order.slice(0, from).find(toDo) ?? null;
}

/**
 * Whether a slot still has a required set to tick: one of the plan week's required working sets.
 * Warm-ups never hold a lift (QA 2's audit: with both working sets done and the warm-ups left, the
 * day stayed on the lift); while a working set is left, its warm-ups still come first on the card.
 * An optional "+ 2nd set" never keeps a slot current either.
 */
export function requiredSetLeft(d: GymDraft, slot: SlotId): boolean {
  return requiredWorkingLeft(d.exercises[slot].sets, slotSets(d, slot).requiredSets);
}

/** Whether `sets` has a required working set (setIndex up to `requiredSets`) not ticked yet. */
export function requiredWorkingLeft(sets: readonly Pick<DraftSet, 'done' | 'warmup' | 'setIndex'>[], requiredSets: number): boolean {
  return sets.some((s) => !s.done && !s.warmup && s.setIndex <= requiredSets);
}

/**
 * The exercise the gym day shows expanded (gym density A): the first slot in the day's
 * order that is done this session and has a required set left; null when every one is done.
 * Derived, never stored: Do later reorders `slotOrder` and a skip leaves `possibleSlots`,
 * and this follows. The same walk as nextSlotAfter, from the top of the list.
 */
export function currentSlot(d: GymDraft): SlotId | null {
  const open = possibleSlots(d);
  const first = slotOrder(d).find((s) => open.includes(s) && requiredSetLeft(d, s)) ?? null;
  // Mid-superset: the group's next lift is current, so the rounds alternate (supersets.md §2)
  const g = first ? groupOf(d, first) : null;
  const last = g ? lastTickedInGroup(d, g) : null;
  const next = last ? groupStep(d, last)?.next : null;
  return next && open.includes(next as SlotId) && requiredSetLeft(d, next as SlotId) ? (next as SlotId) : first;
}

/**
 * A slot's required and most working sets: the plan week's (setsFor), or for a repeat the repeated
 * session's own count for that slot (never fewer than one); the "+ set" cap then allows at least that.
 */
export function slotSets(d: Pick<GymDraft, 'sequenceNo' | 'repeat' | 'lighter' | 'plan'>, slot: SlotId): { requiredSets: number; maxSets: number } {
  // A plan day's lift: its sets this week, or the lighter version (setsInWeek, copied at Start)
  const own = planSets(d, slot);
  if (own) return { requiredSets: own.requiredSets, maxSets: own.maxSets };
  const plan = setsFor({ planWeek: weekOf(d.sequenceNo).planWeek, exercise: slot, lighterWeek: d.lighter === true && !d.repeat });
  const rep = d.repeat?.sets[slot];
  if (rep === undefined) return { requiredSets: plan.requiredSets, maxSets: plan.maxSets };
  const requiredSets = Math.max(1, rep);
  return { requiredSets, maxSets: Math.max(plan.maxSets, requiredSets) };
}

/** The repeat's own working-set count for a slot, else undefined (a plan draft: setsFor applies). */
export function repeatRequired(d: Pick<GymDraft, 'repeat'>, slot: SlotId): number | undefined {
  const own = d.repeat?.sets[slot];
  return own === undefined ? undefined : Math.max(1, own);
}

/**
 * A slot's required working sets when they aren't the plan week's: a repeat's own count, or the
 * lighter version's (Go lighter today). Undefined: the plan week's (the cards' setsFor applies).
 */
export function draftRequired(d: Pick<GymDraft, 'sequenceNo' | 'repeat' | 'lighter' | 'plan'>, slot: SlotId): number | undefined {
  const own = repeatRequired(d, slot);
  if (own !== undefined) return own;
  // A plan day's lift always has its own count (the plan's, not the built-in week's)
  const planned = planSets(d, slot);
  if (planned) return planned.requiredSets;
  return d.lighter ? slotSets(d, slot).requiredSets : undefined;
}

/** Whether a working set (not a warm-up) has been ticked done this session. */
export function hasDoneWorkingSet(d: GymDraft): boolean {
  return (
    draftSlots(d).some((s) => d.exercises[s].sets.some((x) => x.done && !x.warmup)) ||
    (d.added ?? []).some((a) => a.sets.some((x) => x.done && !x.warmup))
  );
}

/**
 * Whether the lighter version would change this session: some lift possible here has more
 * required sets in the full plan week than in the lighter one. Week 1 (one set each, "Easy
 * start") and a repeat (its own counts) are already as light as the plan goes: false.
 */
export function lighterChanges(d: Pick<GymDraft, 'sequenceNo' | 'repeat' | 'exercises' | 'equipment' | 'busy' | 'plan'>): boolean {
  if (d.repeat) return false;
  if (d.plan) {
    const plan = d.plan;
    return possibleSlots(d as GymDraft).some((slot) => {
      const l = plan.lifts.find((x) => x.exerciseId === slot);
      return l !== undefined && l.lighter.requiredSets < l.full.requiredSets;
    });
  }
  const planWeek = weekOf(d.sequenceNo).planWeek;
  return possibleSlots(d as GymDraft).some(
    (slot) => setsFor({ planWeek, exercise: slot, lighterWeek: true }).requiredSets < setsFor({ planWeek, exercise: slot, lighterWeek: false }).requiredSets,
  );
}

/**
 * Go lighter today, or back to the full session (`on` false). Only before the first working set
 * is done, and never for a repeat: the draft is returned unchanged then. Each lift keeps its
 * warm-ups and its first working sets; going lighter drops the working sets past the lighter
 * count (none is done yet), and going back adds the plan week's sets again at the default reps.
 */
export function setLighter(d: GymDraft, on: boolean): GymDraft {
  if (d.repeat || hasDoneWorkingSet(d) || (d.lighter === true) === on) return d;
  const next: GymDraft = { ...d };
  if (on) next.lighter = true;
  else delete next.lighter;
  const ex = { ...d.exercises };
  for (const slot of draftSlots(d)) {
    const x = ex[slot];
    if (x.exercise === null || x.sets.length === 0) continue;
    const { requiredSets } = slotSets(next, slot);
    const kept = x.sets.filter((s) => s.warmup || s.setIndex <= requiredSets);
    const working = kept.filter((s) => !s.warmup).length;
    const added: DraftSet[] = [];
    const reps = planLiftOf(d, slot)?.repMin ?? defaultReps(exerciseInfo(x.exercise) ?? exerciseInfo(slot)!);
    for (let i = working + 1; i <= requiredSets; i++) added.push({ setIndex: i, warmup: false, reps, done: false });
    ex[slot] = { ...x, sets: [...kept, ...added] };
  }
  next.exercises = ex;
  return next;
}

/**
 * Whether a stored draft is a session in progress (Move's Resume, the widget's start link): a plan
 * draft when its number is the next one or later (a lower one was saved already); a repeat, which
 * reuses the current highest number (next − 1), when its number is at least that.
 */
export function isOpenDraft<T extends Pick<GymDraft, 'sequenceNo' | 'repeatOf' | 'plan'>>(d: T | null, next: number): d is T {
  if (d === null) return false;
  // A repeat and a custom plan's session both reuse the highest built-in number (next − 1)
  return d.sequenceNo >= (d.repeatOf || d.plan ? next - 1 : next);
}

/** Whether a Start now choice still names this session's slot as the same exercise. */
function choiceHolds(d: GymDraft, c: StartNow): boolean {
  return possibleSlots(d).includes(c.slot) && d.exercises[c.slot].exercise === c.exercise;
}

/**
 * The slot chosen with Start now, while the choice holds: still done this session, as the same
 * exercise (no swap since), with a required set left. Else null: the day's order applies.
 */
export function startedNow(d: GymDraft): SlotId | null {
  const c = d.startNow;
  return c && choiceHolds(d, c) && requiredSetLeft(d, c.slot) ? c.slot : null;
}

/** The exercise that is current: the Start now choice while it holds, else the day's order. */
export function activeSlot(d: GymDraft): SlotId | null {
  return startedNow(d) ?? currentSlot(d);
}

/** Start now: `slot` becomes the current exercise (only one with a required set left can). */
export function startNow(d: GymDraft, slot: SlotId): GymDraft {
  if (!possibleSlots(d).includes(slot) || !requiredSetLeft(d, slot)) return d;
  return { ...d, startNow: { slot, exercise: d.exercises[slot].exercise } };
}

/** The draft without a Start now choice that no longer holds (its exercise is finished, swapped or gone). */
export function dropStaleStartNow(d: GymDraft): GymDraft {
  if (!d.startNow || startedNow(d) !== null) return d;
  const rest = { ...d };
  delete rest.startNow;
  return rest;
}

/** The name of what comes after a set of `afterSlot` (a swapped slot reads as its swap). */
export function nextLabelAfter(d: GymDraft, afterSlot: SlotId, afterIndex?: number): string {
  const next = nextSlotAfter(d, afterSlot, afterIndex);
  if (next) return slotName(d, next);
  // The plan's lifts are done: the added lifts come next, then the finisher
  const added = currentAdded(d);
  return added ? (liftInfo(added.id)?.name ?? added.id) : copy['finisher.short'];
}

/** An added lift's working sets the plan week asks for (setsFor, a lighter day's included). */
export function addedRequired(d: Pick<GymDraft, 'sequenceNo' | 'lighter'>, id: string): number {
  return setsFor({ planWeek: weekOf(d.sequenceNo).planWeek, exercise: id, lighterWeek: d.lighter === true }).requiredSets;
}

/**
 * The added lift up now: once no plan lift has a required set left (currentSlot), the first added
 * lift (in the order added) with a required working set left; `except` skips one (the rest's next
 * after the lift just finished). Null while a plan lift is left, or when every added lift is done.
 */
export function currentAdded(d: GymDraft, except?: string): AddedLift | null {
  if (currentSlot(d) !== null) return null;
  return liveAdded(d).find((a) => a.id !== except && requiredWorkingLeft(a.sets, addedRequired(d, a.id))) ?? null;
}

/** The rest's "next" after a set of added lift `id`: the same lift while it has a set left, else the next one, else the finisher. */
export function nextLabelAfterAdded(d: GymDraft, id: string): string {
  const a = liveAdded(d).find((x) => x.id === id);
  if (a && requiredWorkingLeft(a.sets, addedRequired(d, id))) return liftInfo(id)?.name ?? id;
  const next = currentSlot(d) ? slotName(d, currentSlot(d)!) : null;
  if (next) return next;
  const other = currentAdded(d, id);
  return other ? (liftInfo(other.id)?.name ?? other.id) : copy['finisher.short'];
}

/** The rest's "next" name for the draft as it is now (recomputed: see nextSlotAfter). */
export function restNextLabel(d: GymDraft, rest: RestState): string {
  return rest.afterSlot ? nextLabelAfter(d, rest.afterSlot, rest.afterIndex) : rest.nextLabel;
}

/** A warm-up or finisher marked done with `minutes`: the timer stops, its start (if it ran) is kept. */
export function cardioDone(timer: CardioTimer, minutes: number): CardioTimer {
  return {
    endAt: null,
    startedAt: timer.startedAt,
    doneMinutes: minutes,
    ...(timer.speed !== undefined ? { speed: timer.speed } : {}),
    ...(timer.speedUnit !== undefined ? { speedUnit: timer.speedUnit } : {}),
  };
}

/** A treadmill speed's unit as stored: mph or km/h; anything else is unknown. */
export function cleanSpeedUnit(v: unknown): CardioSpeedUnit | undefined {
  return (CARDIO_SPEED_UNITS as readonly unknown[]).includes(v) ? (v as CardioSpeedUnit) : undefined;
}

/** A treadmill speed as stored: one decimal, 0–25 (gym.md CardioBlock `speed`); anything else is none. */
export function cleanSpeed(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 25 ? Math.round(v * 10) / 10 : undefined;
}

/** A running countdown's credit when stopped at `now` (the timer's own Stop): its whole minutes so far. */
export function elapsedCardioMinutes(timer: CardioTimer, now: number): number {
  return timer.startedAt ? Math.max(0, Math.round((now - timer.startedAt) / 60_000)) : 0;
}

/**
 * Ending the workout with a cardio countdown still running (the warm-up or the finisher): it stops
 * and is credited for its elapsed minutes, as its own Stop does (mcp-voice-control.md §4). Both End
 * workout and a voice `finish` do this; before, End workout dropped a running timer. `now` is the
 * timer's clock (Date.now()).
 */
export function creditRunningCardio(d: GymDraft, now: number): GymDraft {
  const running = (t: CardioTimer) => t.endAt !== null && t.doneMinutes === null;
  if (!running(d.warmup) && !running(d.finisher)) return d;
  return {
    ...d,
    ...(running(d.warmup) ? { warmup: cardioDone(d.warmup, elapsedCardioMinutes(d.warmup, now)) } : {}),
    ...(running(d.finisher) ? { finisher: cardioDone(d.finisher, elapsedCardioMinutes(d.finisher, now)) } : {}),
  };
}

const idleTimer = (): CardioTimer => ({ endAt: null, startedAt: null, doneMinutes: null });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const NO_GYM_EQUIPMENT: PresetId = 'big-box';

/** A slot's sets for the plan week: the warm-up set where the slot has one, then the required sets. */
function freshSets(slot: SlotId, planWeek: number, working?: number, lighter = false): DraftSet[] {
  const main = exerciseInfo(slot)!;
  const requiredSets = working ?? setsFor({ planWeek, exercise: slot, lighterWeek: lighter }).requiredSets;
  const sets: DraftSet[] = [];
  // Warm-up 1 (warmup.ts); the ramp and the first lift's warm-up are added by syncWarmups.
  if (main.warmupSet) sets.push({ setIndex: 0, warmup: true, reps: WARMUP_1_REPS, done: false });
  for (let i = 1; i <= requiredSets; i++) sets.push({ setIndex: i, warmup: false, reps: defaultReps(main), done: false });
  return sets;
}

/**
 * The weight pre-fill for `exercise` from `last` (nearestLast: same gym first, then anywhere):
 * the progression's suggestion (startWeight), the same one the card's hint shows. With no history a
 * barbell lift starts at the empty bar in `unit` (QA 2 on 1.9.1); anything else starts blank.
 */
export function prefill(
  last: Record<string, LastWeight>,
  exercise: string,
  holdIncrease: IncreaseHold = false,
  unit: WeightUnit = 'lb',
  /** A custom plan lift's rep range and progression (planHintOpts): the suggestion follows them. */
  opts?: HintOpts,
): { weightText: string; unit: WeightUnit | null } {
  const w = startWeightText(last[exercise], exercise, holdIncrease, opts);
  if (w.weightText !== '') return w;
  const bar = emptyBarWeight(exercise, unit);
  return bar > 0 ? { weightText: formatWeight(bar), unit } : w;
}

/**
 * A slot as selected: sets from setsFor (a swap follows its slot), weight from that pick's own history.
 * With `repeat`: the repeated session's set count for the slot, and its weight by the repeat's fill.
 */
function slotFor(
  slot: SlotId,
  sel: Selection,
  planWeek: number,
  last: Record<string, LastWeight>,
  holdIncrease: IncreaseHold = false,
  repeat?: RepeatPlan,
  lighter = false,
): SlotDraft {
  if (sel.exercise === null) return { exercise: null, status: sel.status, weightText: '', unit: 'lb', sets: [] };
  const w = repeat ? repeatWeight(repeat, last, sel.exercise, holdIncrease) : prefill(last, sel.exercise, holdIncrease);
  const sets = freshSets(slot, planWeek, repeat ? repeatRequired({ repeat }, slot) : undefined, lighter);
  return {
    exercise: sel.exercise,
    status: sel.status,
    weightText: w.weightText,
    unit: w.unit ?? 'lb',
    sets: repeat ? withRepeatSetWeights(sets, repeat, sel.exercise, w) : sets,
  };
}

/**
 * A plan day's lift as selected (training-plans.md §7): its sets this week (the lighter version on a
 * lighter day), a warm-up row when the plan lift has one, reps from the bottom of the plan's range,
 * and the weight from the pick's own history (prefill). With no history for the plan lift itself,
 * the plan's `startWeight` (§6); a swap has its own history or none.
 */
/**
 * #1151: a plan day's slot taken as `exercise` after the rack question's Yes: built as Start would
 * have built it had the gym's rack had safeties (its sets, warm-up and weight). A slot with a done
 * set never changes.
 */
export function takePlanLift(d: GymDraft, slot: SlotId, exercise: string, last: Record<string, LastWeight> = {}): GymDraft {
  const lift = d.plan?.lifts.find((l) => l.exerciseId === slot);
  const cur = d.exercises[slot];
  if (!lift || !cur || hasDoneSet(cur)) return d;
  const next = planSlotFor(lift, { exercise, status: exercise === slot ? 'main' : 'swap' }, last, holdOf(d), d.lighter === true, d.plan?.sleds);
  return { ...d, exercises: { ...d.exercises, [slot]: next } };
}

function planSlotFor(lift: DraftPlanLift, sel: { exercise: string | null; status: SlotDraft['status'] }, last: Record<string, LastWeight>, holdIncrease: IncreaseHold = false, lighter = false, sleds?: Sleds): SlotDraft {
  if (sel.exercise === null) return { exercise: null, status: sel.status, weightText: '', unit: 'lb', sets: [] };
  const { requiredSets } = lighter ? lift.lighter : lift.full;
  const sets: DraftSet[] = [];
  if (lift.warmup) sets.push({ setIndex: 0, warmup: true, reps: WARMUP_1_REPS, done: false });
  // A scheduled lighter week's lift aims for the week's top reps at the lower weight (its hint says so, #1003)
  const reps = lift.lighterPct !== undefined ? lift.repMax : lift.repMin;
  for (let i = 1; i <= requiredSets; i++) sets.push({ setIndex: i, warmup: false, reps, done: false });
  const start = lift.startWeight && sel.exercise === lift.exerciseId && last[sel.exercise] === undefined ? lift.startWeight : null;
  const opts = {
    repRange: { min: lift.repMin, max: lift.repMax },
    progression: lift.progression,
    ...(lift.lighterPct !== undefined ? { lighterPct: lift.lighterPct } : {}),
    ...(lift.previousRange ? { previousRange: lift.previousRange } : {}),
    ...(lift.lighterPct !== undefined && sleds ? { sleds } : {}),
  };
  const w = start ? { weightText: formatWeight(start.weight), unit: start.unit } : prefill(last, sel.exercise, holdIncrease, 'lb', opts);
  return { exercise: sel.exercise, status: sel.status, weightText: w.weightText, unit: w.unit ?? 'lb', sets };
}

/**
 * A new session on a custom plan's day (training-plans.md §5, §7): `plan` is the day as copied at
 * Start (draftPlanOf), and `sequenceNo` the highest built-in number (or 1), as a repeat takes it, so
 * the built-in plan never moves. Each plan lift is a slot of this draft (draftSlots): the lift
 * itself where this gym can do it, else a swap from its slot, else "Not set up" (`skip`). Kept
 * lifts are appended after the day's lifts, as on the built-in plan.
 */
export function createPlanDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  plan: DraftPlan;
  /** Per plan lift (its exerciseId), last time's choice for it at this gym, if any. */
  lastUsed?: Record<string, string | null>;
  last: Record<string, LastWeight>;
  holdIncrease?: boolean;
  /** #994: the latest "Did anything hurt?" yes (latestHurtHold): increases hold on that area's lifts only. */
  hurtHold?: HurtHold | null;
  lighter?: boolean;
  kept?: readonly string[];
}): GymDraft {
  const hold = args.holdIncrease === true;
  // Readiness holds every lift; a hurt hold its area's (#994). Readiness wins, so they never unlock one
  const held: IncreaseHold = hold ? true : (args.hurtHold ?? false);
  const lighter = args.lighter === true;
  const equipment = clone(args.gym ? args.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  // #1164: the gym's known sleds go with the day, so a lighter week stops at a machine's sled all session
  const sleds = sledsOf(args.gym?.plates);
  const dayPlan: DraftPlan = sleds ? { ...args.plan, sleds } : args.plan;
  const base = { plan: dayPlan };
  const ex = {} as Record<SlotId, SlotDraft>;
  const rackAsk: { slot: SlotId; lift: string }[] = [];
  const lighterW: Record<string, { weight: number; unit: WeightUnit }> = {};
  for (const lift of dayPlan.lifts) {
    const key = lift.exerciseId as SlotId;
    const sel = selectPlanLift({ d: base, key, equipment, busy: [], lastUsed: args.lastUsed?.[key] ?? null });
    ex[key] = planSlotFor(lift, sel, args.last, held, lighter, dayPlan.sleds);
    // #1151: the plan's own lift needs only the rack's safeties here (back squat at a gym whose rack
    // isn't known to have them): the slot starts on what it can do, and Start asks the rack question,
    // as a repeat does (#1004). Only an explicit Yes takes the lift (answerRackAsk).
    if (sel.exercise !== key && rackSafetiesOnly(equipment, key)) rackAsk.push({ slot: key, lift: key });
    // §2a: each exercise this lift can be done as, its working weight W on a scheduled lighter week
    if (lift.lighterPct !== undefined) {
      const opts = planHintOpts(base, key);
      for (const id of planCandidates(base, key)) {
        const l = lighterFor(args.last[id], id, opts);
        if (l) lighterW[id] = { weight: l.W, unit: l.unit };
      }
    }
  }
  const draft: GymDraft = {
    v: 2,
    clientId: args.clientId,
    sequenceNo: Math.max(1, args.sequenceNo),
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymClientId: args.gym?.clientId ?? null,
    equipment,
    busy: [],
    exercises: ex,
    plan: dayPlan,
    warmup: idleTimer(),
    finisher: idleTimer(),
    rest: null,
    suggested: true,
    ...(hold ? { holdIncrease: true as const } : {}),
    ...(args.hurtHold ? { hurtHold: args.hurtHold } : {}),
    ...(lighter ? { lighter: true as const } : {}),
    ...(rackAsk.length > 0 ? { rackAsk } : {}),
    ...(Object.keys(lighterW).length > 0 ? { lighterW } : {}),
  };
  return withKept(draft, args.kept ?? [], args.last);
}

/**
 * A 'same' repeat: each working set takes its own weight from the repeated session (per-set
 * weights), as its own (`adjusted`), where it differs from the lift's pre-filled top weight; the
 * others follow the lift's weight as usual. Only while the lift is pre-filled with that session's
 * top weight in its unit (not a readiness hold's lower suggestion, nor a re-pick of another exercise).
 */
function withRepeatSetWeights(
  sets: DraftSet[],
  repeat: Pick<RepeatPlan, 'fill' | 'weights' | 'setWeights'>,
  exercise: string,
  w: { weightText: string; unit: WeightUnit | null },
): DraftSet[] {
  const same = repeat.fill === 'same' ? repeat.weights[exercise] : undefined;
  const own = repeat.fill === 'same' ? repeat.setWeights?.[exercise] : undefined;
  if (!same || !own || own.unit !== same.unit || w.unit !== same.unit || w.weightText !== formatWeight(same.weight)) return sets;
  const lift = same.weight;
  let k = 0;
  return sets.map((s) => {
    if (s.warmup) return s;
    const weight = own.weights[k++];
    return weight === undefined || weight === lift ? s : { ...s, weight, adjusted: true as const };
  });
}

/**
 * A repeat's pre-fill for `exercise`. 'next': the usual suggestion (prefill). 'same': the repeated
 * session's top working weight for that exercise (the suggestion when it didn't do it, e.g. a swap
 * today). A readiness hold still applies: never more than the held suggestion (less help when assisted).
 */
export function repeatWeight(
  repeat: Pick<RepeatPlan, 'fill' | 'weights'>,
  last: Record<string, LastWeight>,
  exercise: string,
  holdIncrease: IncreaseHold = false,
): { weightText: string; unit: WeightUnit | null } {
  const usual = prefill(last, exercise, holdIncrease);
  const same = repeat.fill === 'same' ? repeat.weights[exercise] : undefined;
  if (!same) return usual;
  if (holdsFor(holdIncrease, exercise) && usual.unit === same.unit && usual.weightText !== '') {
    const held = Number.parseFloat(usual.weightText);
    const assisted = exerciseLoad(exercise) === 'assisted';
    const harder = assisted ? same.weight < held : same.weight > held;
    if (harder) return usual;
  }
  return { weightText: formatWeight(same.weight), unit: same.unit };
}

export function createDraft(args: {
  clientId: string;
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  /** Per slot, last time's choice at this gym (lastUsedBySlot). */
  lastUsed: Record<SlotId, string | null>;
  last: Record<string, LastWeight>;
  /** The readiness result says start light (holdsIncrease): never pre-fill an increase. */
  holdIncrease?: boolean;
  /** #994: the latest "Did anything hurt?" yes (latestHurtHold): increases hold on that area's lifts only. */
  hurtHold?: HurtHold | null;
  /** Go lighter today (the recovery hint): the plan week's lighter version (setsFor's lighterWeek). */
  lighter?: boolean;
  /**
   * The user's kept lifts (lift library), oldest kept first: each is appended after the plan's lifts
   * (addLift: never a slot, never twice, at most MAX_ADDED_LIFTS), marked `kept`, and `notSetUp`
   * where this gym's equipment can't do it. Absent: none.
   */
  kept?: readonly string[];
}): GymDraft {
  const { planWeek } = weekOf(args.sequenceNo);
  const hold = args.holdIncrease === true;
  // Readiness holds every lift; a hurt hold its area's (#994). Readiness wins, so they never unlock one
  const held: IncreaseHold = hold ? true : (args.hurtHold ?? false);
  const lighter = args.lighter === true;
  const equipment = clone(args.gym ? args.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  const busy: string[] = [];
  const ex = {} as Record<SlotId, SlotDraft>;
  for (const slot of SLOTS as readonly SlotId[]) {
    const sel = selectExercise({ equipment, slot, busy, lastUsed: args.lastUsed[slot] ?? null });
    ex[slot] = slotFor(slot, sel, planWeek, args.last, held, undefined, lighter);
  }
  const draft: GymDraft = {
    v: 2,
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymClientId: args.gym?.clientId ?? null,
    equipment,
    busy,
    exercises: ex,
    warmup: idleTimer(),
    finisher: idleTimer(),
    rest: null,
    suggested: true,
    ...(hold ? { holdIncrease: true as const } : {}),
    ...(args.hurtHold ? { hurtHold: args.hurtHold } : {}),
    ...(lighter ? { lighter: true as const } : {}),
  };
  return withKept(draft, args.kept ?? [], args.last);
}

/** A new session with the kept lifts appended (createDraft, createRepeatDraft). */
export function withKept(d: GymDraft, kept: readonly string[], last: Record<string, LastWeight>): GymDraft {
  let out = d;
  for (const id of kept) out = addLift(out, id, { kept: true, notSetUp: !canDo(out.equipment, id), last });
  return out;
}

/** The parts of a saved session a repeat is built from. */
export type RepeatSource = Pick<WorkoutSessionRow, 'clientId' | 'sequenceNo' | 'localDate' | 'sets'>;

/** The slots of a saved session with at least one done working set: the lifts a repeat repeats (PM). */
export function doneSlotsOf(sets: readonly WorkoutSet[] | null | undefined): Set<SlotId> {
  const out = new Set<SlotId>();
  for (const set of sets ?? []) {
    if (set.done && !set.warmup && (SLOTS as readonly string[]).includes(set.exerciseId)) out.add(set.exerciseId as SlotId);
  }
  return out;
}

/**
 * The saved session's unticked optional working sets. A saved set doesn't say it was optional, but a
 * session starts with only its week's required sets (freshSets), so an exercise's working sets past
 * that count were added as optional. Of those, the ones never ticked. An unticked required set
 * isn't here: a repeat still brings it back (PM after #828).
 */
function uncheckedOptionalSets(source: RepeatSource): Set<WorkoutSet> {
  const { planWeek } = weekOf(Math.max(1, source.sequenceNo));
  const byExercise = new Map<string, WorkoutSet[]>();
  for (const s of source.sets ?? []) if (!s.warmup) byExercise.set(s.exerciseId, [...(byExercise.get(s.exerciseId) ?? []), s]);
  const out = new Set<WorkoutSet>();
  for (const [id, list] of byExercise) {
    const { requiredSets } = setsFor({ planWeek, exercise: id, lighterWeek: false });
    [...list].sort((a, b) => a.setIndex - b.setIndex).forEach((s, k) => {
      if (k >= requiredSets && !s.done) out.add(s);
    });
  }
  return out;
}

/**
 * What a repeat takes from the saved session (PM ruling: only the lifts with at least one done
 * working set; a lift shown but never started is left out): per such slot, the exercise actually
 * done (its swap when swapped) and its working-set count; per exercise, its top done working
 * weight; and the order those slots were saved in (then every other slot, in program order).
 */
export function repeatPlanOf(source: RepeatSource, fill: RepeatFill): { plan: RepeatPlan; order: SlotId[] } {
  const done = doneSlotsOf(source.sets);
  const picks: Partial<Record<SlotId, string>> = {};
  const sets: Partial<Record<SlotId, number>> = {};
  const byVariant = new Map<string, WorkoutSet[]>();
  const order: SlotId[] = [];
  const added: { id: string; sets: number }[] = [];
  const perSet: Partial<Record<SlotId, WorkoutSet[]>> = {};
  const dropped = uncheckedOptionalSets(source);
  for (const set of source.sets ?? []) {
    // An optional set added and never ticked isn't repeated: a repeat repeats what was done (PM after #828)
    if (dropped.has(set)) continue;
    // An added lift (a catalogue id that isn't a slot; never a swap), with a done working set
    if (!(SLOTS as readonly string[]).includes(set.exerciseId) && isCatalogLift(set.exerciseId)) {
      if (!(source.sets ?? []).some((x) => x.exerciseId === set.exerciseId && x.done && !x.warmup)) continue;
      let a = added.find((x) => x.id === set.exerciseId);
      if (!a) added.push((a = { id: set.exerciseId, sets: 0 }));
      if (!set.warmup) a.sets += 1;
      byVariant.set(set.exerciseId, [...(byVariant.get(set.exerciseId) ?? []), set]);
      continue;
    }
    const slot = set.exerciseId as SlotId;
    if (!done.has(slot)) continue;
    if (!order.includes(slot)) order.push(slot);
    if (picks[slot] === undefined) {
      // A swap the library knows for this slot (a catalogue lift swapped in included), else the slot's main exercise.
      const swap = set.swapId ? swapInfo(set.swapId, slot) : null;
      picks[slot] = swap && swap.slot === slot ? swap.id : slot;
    }
    if (!set.warmup) sets[slot] = (sets[slot] ?? 0) + 1;
    const key = set.swapId ?? set.exerciseId;
    byVariant.set(key, [...(byVariant.get(key) ?? []), set]);
    if (!set.warmup) (perSet[slot] ??= []).push(set);
  }
  // Mixed variants: each working set's own, in set order, for a slot done as more than one
  const variants: NonNullable<RepeatPlan['variants']> = {};
  for (const [slot, list] of Object.entries(perSet) as [SlotId, WorkoutSet[]][]) {
    const ordered = [...list].sort((a, b) => a.setIndex - b.setIndex).map((x) => ({ id: x.swapId ?? x.exerciseId, weight: x.weight, unit: x.unit }));
    if (new Set(ordered.map((x) => x.id)).size > 1) variants[slot] = ordered;
  }
  const weights: RepeatPlan['weights'] = {};
  const setWeights: NonNullable<RepeatPlan['setWeights']> = {};
  for (const [key, list] of byVariant) {
    const top = topWorkingWeight(list, exerciseLoad(key));
    if (!top) continue;
    weights[key] = { weight: top.weight, unit: top.unit };
    // Each working set's own, in set order (a set logged in another unit keeps the lift's top)
    const working = list.filter((x) => !x.warmup).sort((a, b) => a.setIndex - b.setIndex);
    setWeights[key] = { weights: working.map((x) => (x.unit === top.unit ? x.weight : top.weight)), unit: top.unit };
  }
  for (const slot of SLOTS as readonly SlotId[]) if (!order.includes(slot)) order.push(slot);
  return {
    plan: {
      sequenceNo: source.sequenceNo,
      localDate: source.localDate,
      fill,
      picks,
      sets,
      weights,
      setWeights,
      ...(Object.keys(variants).length > 0 ? { variants } : {}),
      ...(added.length > 0 ? { added } : {}),
    },
    order,
  };
}

/**
 * "Do this again" (P14 phase 1): a new draft from a saved session. Its slots in that session's
 * order, each with its working-set count (warm-up sets by the usual rule); each exercise it did
 * re-checked at today's gym with selectExercise (that exercise as lastUsed, so it stays while still
 * possible, else the usual swap or skip); a slot with no done working set is left out (Not here). Weights by
 * `fill` (repeatWeight). `sequenceNo` is the current highest plan number (nextSequenceNo − 1): the
 * plan never advances. The readiness hold applies as for a plan session.
 */
export function createRepeatDraft(args: {
  source: RepeatSource;
  fill: RepeatFill;
  clientId: string;
  /** The current highest plan sequenceNo (nextSequenceNo − 1). */
  sequenceNo: number;
  localDate: string;
  now: number;
  gym: GymRow | null;
  last: Record<string, LastWeight>;
  holdIncrease?: boolean;
  /** #994: the latest "Did anything hurt?" yes (latestHurtHold): increases hold on that area's lifts only. */
  hurtHold?: HurtHold | null;
  /**
   * Lift library, only while the server takes added lifts: the repeated session's added lifts come
   * again (`withAdded`), then the user's kept lifts not already there (`kept`). Absent: neither.
   */
  withAdded?: boolean;
  kept?: readonly string[];
}): GymDraft {
  const { planWeek } = weekOf(args.sequenceNo);
  const hold = args.holdIncrease === true;
  // Readiness holds every lift; a hurt hold its area's (#994). Readiness wins, so they never unlock one
  const held: IncreaseHold = hold ? true : (args.hurtHold ?? false);
  const { plan, order } = repeatPlanOf(args.source, args.fill);
  const equipment = clone(args.gym ? args.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  const ex = {} as Record<SlotId, SlotDraft>;
  const rackAsk: { slot: SlotId; lift: string }[] = [];
  for (const slot of SLOTS as readonly SlotId[]) {
    const pick = plan.picks[slot];
    if (pick === undefined) {
      ex[slot] = { exercise: null, status: 'allBusy', weightText: '', unit: 'lb', sets: [], skippedForSession: true };
      continue;
    }
    // A lift-library swap (barbell bench for chest press; QA 2 on 1.9.2) comes back while today's gym
    // can do it; behind the rack question, the slot's own lift until the question says Yes (#1004)
    const { offer, ...sel } = pickFor(equipment, slot, [], pick, { askRack: true });
    if (offer) rackAsk.push({ slot, lift: offer });
    ex[slot] = slotFor(slot, sel, planWeek, args.last, held, plan);
  }
  // The slots it did, in program order relative to each other: no order of its own (as a plan
  // session; a skipped slot then keeps its program place).
  const done = order.filter((s) => plan.picks[s] !== undefined);
  const inProgramOrder = done.every((s, i) => i === 0 || SLOTS.indexOf(done[i - 1]) < SLOTS.indexOf(s));
  const draft: GymDraft = {
    v: 2,
    clientId: args.clientId,
    sequenceNo: args.sequenceNo,
    localDate: args.localDate,
    startedAt: new Date(args.now).toISOString(),
    gymClientId: args.gym?.clientId ?? null,
    equipment,
    busy: [],
    exercises: ex,
    ...(inProgramOrder ? {} : { order }),
    warmup: idleTimer(),
    finisher: idleTimer(),
    rest: null,
    ...(args.fill === 'next' ? { suggested: true as const } : {}),
    ...(hold ? { holdIncrease: true as const } : {}),
    ...(args.hurtHold ? { hurtHold: args.hurtHold } : {}),
    repeatOf: args.source.clientId,
    repeat: plan,
    ...(rackAsk.length > 0 ? { rackAsk } : {}),
  };
  const mixed = withRepeatVariants(draft, plan, args.last, held);
  if (!args.withAdded) return mixed;
  // Its added lifts again: that session's working-set count, the weight by the fill (repeatWeight);
  // one this gym can't do is "Not set up" (skipped unless set up or done anyway)
  let out = mixed;
  for (const a of plan.added ?? []) {
    // A lift the user keeps reads as Kept (and offers Stop adding this), as it would from withKept (QA 1 on #790)
    out = addLift(out, a.id, { kept: (args.kept ?? []).includes(a.id), notSetUp: !canDo(equipment, a.id), last: args.last });
    const info = liftInfo(a.id);
    const w = repeatWeight(plan, args.last, a.id, hold);
    out = updateAdded(out, a.id, (x) => ({
      ...x,
      weightText: w.weightText,
      unit: w.unit ?? x.unit,
      sets: [
        ...x.sets.filter((s) => s.warmup),
        ...Array.from({ length: Math.max(1, a.sets) }, (_, i) => ({ setIndex: i + 1, warmup: false, reps: info ? defaultReps(info) : 10, done: false })),
      ],
    }));
  }
  return withKept(out, args.kept ?? [], args.last);
}

/**
 * A repeat of a slot done as mixed variants (seated then lying leg curl): each working set is done as
 * that set's variant again, where today's gym can (slotVariants), else as the slot's exercise. Every
 * set names its variant, the slot's own included, so one done as another doesn't carry on to the
 * next (carryVariantToNext). Weights: 'next' as chooseVariant gives them; 'same' each set's own from
 * that session, unless a readiness hold lowered the lift's pre-fill.
 */
function withRepeatVariants(d: GymDraft, plan: RepeatPlan, last: Record<string, LastWeight>, hold: IncreaseHold): GymDraft {
  if (!plan.variants) return d;
  const exercises = { ...d.exercises };
  for (const [slot, list] of Object.entries(plan.variants) as [SlotId, NonNullable<RepeatPlan['variants']>[SlotId]][]) {
    let x = exercises[slot];
    if (!x?.exercise || !list) continue;
    const lift = x.exercise;
    const allowed = slotVariants(d, slot);
    const liftSame = plan.weights[lift];
    const liftHeldOrMoved = !liftSame || liftSame.unit !== x.unit || x.weightText !== formatWeight(liftSame.weight);
    let k = 0;
    for (let i = 0; i < x.sets.length; i++) {
      if (x.sets[i].warmup) continue;
      const v = list[k++];
      if (!v) break;
      const id = allowed.includes(v.id) ? v.id : lift;
      if (id !== lift) {
        x = chooseVariant(x, i, id, last, hold);
        const same = plan.fill === 'same' ? plan.weights[id] : undefined;
        const rw = same ? repeatWeight(plan, last, id, hold) : null;
        const held = !same || !rw || rw.unit !== same.unit || rw.weightText !== formatWeight(same.weight);
        if (same && rw && v.unit === x.unit) {
          const weight = held ? parseWeight(rw.weightText) : v.weight;
          if (weight > 0) x = { ...x, sets: x.sets.map((s, j) => (j === i ? { ...s, weight, adjusted: true as const } : s)) };
        }
      } else {
        const { weight: _w, adjusted: _a, ...base } = x.sets[i];
        const own = plan.fill === 'same' && !liftHeldOrMoved && v.unit === x.unit && v.weight !== liftSame!.weight;
        const next: DraftSet = own ? { ...base, variant: lift, weight: v.weight, adjusted: true } : { ...base, variant: lift };
        x = { ...x, sets: x.sets.map((s, j) => (j === i ? next : s)) };
      }
    }
    exercises[slot] = x;
  }
  return { ...d, exercises };
}

/**
 * selectExercise, keeping a lift-library swap: `lastUsed` a catalogue lift that isn't one of the
 * slot's own candidates (barbell bench for chest press), which selectExercise doesn't know, stays
 * while `equipment` can do it and it isn't busy (QA 2 on 1.9.2). A lift behind the safeties gate
 * needs the rack marked as catching the bar (the rack question's Yes is kept on the gym). Anything
 * else: selectExercise, as before.
 */
function pickFor(equipment: EquipmentProfileValue, slot: SlotId, busy: readonly string[], lastUsed: string | null, opts: { askRack?: boolean } = {}): Selection & { offer?: string } {
  const library =
    lastUsed !== null &&
    lastUsed !== slot &&
    isCatalogLift(lastUsed) &&
    !candidatesFor(slot).some((c) => c.id === lastUsed) &&
    !busy.includes(lastUsed);
  if (library && canDo(equipment, lastUsed)) return { exercise: lastUsed, status: 'swap' };
  // #1004: a repeat keeps a swap whose only gap is safeties on a rack this gym has (the rack question
  // at the repeat's start decides, as the swap sheet asks); no rack or no barbell still falls back.
  const own = selectExercise({ equipment, slot, busy: [...busy], lastUsed });
  return library && opts.askRack && rackSafetiesOnly(equipment, lastUsed) ? { ...own, offer: lastUsed } : own;
}

/** `id` needs only the rack's safeties at this gym: it has a rack, and with safeties on it could do `id`. */
export function rackSafetiesOnly(equipment: EquipmentProfileValue, id: string): boolean {
  if (canDo(equipment, id) || !hasFamily(equipment, 'rack', {})) return false;
  const rack = (equipment as Record<string, unknown>).rack;
  const withSafeties = { ...equipment, rack: { ...(typeof rack === 'object' && rack !== null ? rack : {}), safeties: true } } as EquipmentProfileValue;
  return canDo(withSafeties, id);
}

/** Whether a slot has a set ticked done: it then never changes exercise, loses sets or re-picks. */
export function hasDoneSet(e: Pick<SlotDraft, 'sets'>): boolean {
  return e.sets.some((s) => s.done);
}

/**
 * Re-runs selectExercise for every slot from the draft's own snapshot and busy list.
 * The current pick is passed as lastUsed, so it stays while still possible. A slot whose
 * pick changes starts fresh (its sets, and its weight from `last` when given). Slots
 * skipped for this session keep that, and a slot with a done set is always kept: logged
 * sets are never lost or re-labelled.
 */
export function reselect(d: GymDraft, opts: { last?: Record<string, LastWeight> } = {}): GymDraft {
  const { planWeek } = weekOf(d.sequenceNo);
  const ex = { ...d.exercises };
  let changed = false;
  for (const slot of draftSlots(d)) {
    const cur = d.exercises[slot];
    if (cur.skippedForSession) continue;
    if (hasDoneSet(cur)) continue;
    // The current pick stays while still possible, a lift-library swap included (pickFor)
    const sel = d.plan ? selectPlanLift({ d, key: slot, equipment: d.equipment, busy: d.busy, lastUsed: cur.exercise }) : pickFor(d.equipment, slot, d.busy, cur.exercise);
    if (sel.exercise !== null && sel.exercise === cur.exercise) continue;
    if (sel.exercise === null && cur.exercise === null && sel.status === cur.status) continue;
    const lift = planLiftOf(d, slot);
    ex[slot] = lift ? planSlotFor(lift, sel, opts.last ?? {}, holdOf(d), d.lighter === true, d.plan?.sleds) : slotFor(slot, sel as Selection, planWeek, opts.last ?? {}, holdOf(d), d.repeat, d.lighter === true);
    changed = true;
  }
  return changed ? { ...d, exercises: ex } : d;
}

/** Whether a set (a warm-up set included) has been ticked done: the session's gym is then fixed (brief §3.1). */
export function hasLoggedSet(d: GymDraft): boolean {
  return draftSlots(d).some((s) => d.exercises[s].sets.some((x) => x.done)) || (d.added ?? []).some((a) => a.sets.some((x) => x.done));
}

/**
 * The session moves to another gym before its first set (brief §3.1): that gym's
 * equipment is frozen in instead (big-box for no gym), the busy list starts again, and
 * every slot re-runs selectExercise with that gym's lastUsed. A slot whose pick changes
 * starts fresh (weight from `last`). A slot whose pick is unchanged keeps its sets, and its
 * weight too when it was typed; a weight still equal to the old gym's pre-fill (`prevLast`)
 * is re-filled from `last`, so it agrees with "Last time" and the hint at the new gym.
 * The clientId, sequence, start time and cardio timers are kept.
 */
export function changeGym(
  d: GymDraft,
  a: {
    gym: GymRow | null;
    lastUsed: Record<SlotId, string | null>;
    last: Record<string, LastWeight>;
    /** The pre-fill source at the gym being left (nearestLast there); absent: keep every weight. */
    prevLast?: Record<string, LastWeight>;
  },
): GymDraft {
  const { planWeek } = weekOf(d.sequenceNo);
  const equipment = clone(a.gym ? a.gym.equipment : PRESETS[NO_GYM_EQUIPMENT]);
  const ex = {} as Record<SlotId, SlotDraft>;
  for (const slot of draftSlots(d)) {
    const cur = d.exercises[slot];
    // A slot with a done set is never re-picked (the chip locks after the first set anyway).
    if (hasDoneSet(cur)) {
      ex[slot] = cur;
      continue;
    }
    // A repeat keeps to the repeated session: its picks (re-checked at the new gym), and a slot it
    // skipped stays out.
    if (d.repeat && cur.skippedForSession) {
      ex[slot] = cur;
      continue;
    }
    const lastUsed = d.repeat ? (d.repeat.picks[slot] ?? null) : (a.lastUsed[slot] ?? null);
    // A repeat's lift-library swap is re-checked at the new gym as at the start (pickFor); a plan
    // session's last-used picks at that gym go through selectExercise, as createDraft does.
    // A plan day's lift is re-picked from its own candidates at the new gym (selectPlanLift)
    const lift = planLiftOf(d, slot);
    const sel = lift
      ? selectPlanLift({ d, key: slot, equipment, busy: [], lastUsed: a.lastUsed[slot] ?? null })
      : d.repeat
        ? pickFor(equipment, slot, [], lastUsed)
        : selectExercise({ equipment, slot, busy: [], lastUsed });
    if (sel.exercise === null || sel.exercise !== cur.exercise) {
      ex[slot] = lift ? planSlotFor(lift, sel, a.last, holdOf(d), d.lighter === true, d.plan?.sleds) : slotFor(slot, sel as Selection, planWeek, a.last, holdOf(d), d.repeat, d.lighter === true);
      continue;
    }
    const fill = (from: Record<string, LastWeight>) =>
      d.repeat ? repeatWeight(d.repeat, from, cur.exercise!, holdOf(d)) : prefill(from, cur.exercise!, holdOf(d), cur.unit, planHintOpts(d, slot));
    const untouched = a.prevLast !== undefined && cur.weightText === fill(a.prevLast).weightText;
    const fresh = fill(a.last);
    ex[slot] = untouched
      ? { exercise: cur.exercise, status: sel.status, weightText: fresh.weightText, unit: fresh.unit ?? cur.unit, sets: cur.sets }
      : { exercise: cur.exercise, status: sel.status, weightText: cur.weightText, unit: cur.unit, sets: cur.sets };
  }
  return { ...d, gymClientId: a.gym?.clientId ?? null, equipment, busy: [], exercises: ex };
}

/** The slots in the order the day shows them: program order, unless "Do later" moved one. */
export function slotOrder(d: GymDraft): SlotId[] {
  return d.order ? [...d.order] : draftSlots(d);
}

/**
 * Do later (brief §3.3, D12): a busy slot moves after the last slot that still has a set
 * to do (to the end when none has), keeping its pick and its sets. A grouped lift moves with its
 * group's lifts that still have a set to do, in the day's order (supersets.md §4): a finished
 * partner stays where it is.
 */
export function doLater(d: GymDraft, slot: SlotId, now: number = Date.now()): GymDraft {
  const possible = possibleSlots(d);
  const hasLeft = (s: SlotId) => d.exercises[s].sets.some((x) => !x.done);
  const group = d.groups?.find((g) => g.lifts.includes(slot));
  const moving = new Set<SlotId>([slot, ...possible.filter((s) => s !== slot && group?.lifts.includes(s) === true && hasLeft(s))]);
  const open = new Set(possible.filter((s) => !moving.has(s) && hasLeft(s)));
  const order = slotOrder(d);
  const rest = order.filter((s) => !moving.has(s));
  let at = rest.length;
  while (at > 0 && !open.has(rest[at - 1])) at--;
  if (at === 0) at = rest.length;
  const moved: GymDraft = { ...d, order: [...rest.slice(0, at), ...order.filter((s) => moving.has(s)), ...rest.slice(at)], putOff: { slot, at: now } };
  // A slot chosen with Start now that is put off is no longer the one to do now.
  if (d.startNow && moving.has(d.startNow.slot)) delete moved.startNow;
  return moved;
}

const isOrder = (v: unknown, keys: readonly string[] = SLOTS): v is SlotId[] =>
  Array.isArray(v) && v.length === keys.length && keys.every((s) => v.includes(s));

/** Slots with something to do this session, in program order. */
export function possibleSlots(d: GymDraft): SlotId[] {
  return draftSlots(d).filter((s) => {
    const e = d.exercises[s];
    return e.exercise !== null && !e.skippedForSession;
  });
}

export { MAX_WEIGHT };

/** The added lifts done this session: not skipped, and not a kept lift this gym can't do. */
export function liveAdded(d: Pick<GymDraft, 'added'>): AddedLift[] {
  return (d.added ?? []).filter((a) => !a.skipped && !a.notSetUp);
}

/** Every exercise id in today's session: each slot's pick (or the slot) and each added lift. The picker hides them. */
export function inSessionIds(d: GymDraft): Set<string> {
  const ids = new Set<string>();
  for (const slot of draftSlots(d)) {
    ids.add(slot);
    const pick = d.exercises[slot]?.exercise;
    if (pick) ids.add(pick);
  }
  for (const a of d.added ?? []) ids.add(a.id);
  return ids;
}

/**
 * "Add a lift" (lift library): `id` goes at the end of today's added lifts, with the plan week's
 * sets (setsFor, a lighter day's included), a warm-up row when the lift has one, and its weight from
 * its own history (prefill: the progression's suggestion; blank the first time). Returns `d` itself
 * when it can't be added: a plan slot's id (its sets would look like the slot's), an id already in
 * the session, an id the catalogue doesn't have, or MAX_ADDED_LIFTS already added.
 */
export function addLift(
  d: GymDraft,
  id: string,
  opts: { kept?: boolean; notSetUp?: boolean; last?: Record<string, LastWeight> } = {},
): GymDraft {
  const info = liftInfo(id);
  if (!info || !isCatalogLift(id) || (SLOTS as readonly string[]).includes(id)) return d;
  if (inSessionIds(d).has(id) || (d.added?.length ?? 0) >= MAX_ADDED_LIFTS) return d;
  const { planWeek } = weekOf(d.sequenceNo);
  const { requiredSets } = setsFor({ planWeek, exercise: id, lighterWeek: d.lighter === true });
  const sets: DraftSet[] = [];
  if (info.warmupSet) sets.push({ setIndex: 0, warmup: true, reps: WARMUP_1_REPS, done: false });
  for (let i = 1; i <= requiredSets; i++) sets.push({ setIndex: i, warmup: false, reps: defaultReps(info), done: false });
  const w = prefill(opts.last ?? {}, id, holdOf(d));
  const lift: AddedLift = {
    id,
    weightText: w.weightText,
    unit: w.unit ?? 'lb',
    sets,
    ...(opts.kept ? { kept: true as const } : {}),
    ...(opts.notSetUp ? { notSetUp: true as const } : {}),
  };
  return { ...d, added: [...(d.added ?? []), lift] };
}

/** One added lift changed by `f` (its card's edits); `d` itself when it isn't there. */
export function updateAdded(d: GymDraft, id: string, f: (a: AddedLift) => AddedLift): GymDraft {
  if (!d.added?.some((a) => a.id === id)) return d;
  return { ...d, added: d.added.map((a) => (a.id === id ? f(a) : a)) };
}

/** ⋯ › "Remove from today": only before any of its sets is ticked (then it's Skip). `d` itself otherwise. */
export function removeAddedLift(d: GymDraft, id: string): GymDraft {
  const a = d.added?.find((x) => x.id === id);
  if (!a || a.sets.some((s) => s.done)) return d;
  const added = d.added!.filter((x) => x.id !== id);
  return { ...d, added: added.length > 0 ? added : undefined };
}

/** Skip an added lift today (or bring it back): a skipped one saves as skipped, with none of its sets. */
export function skipAddedLift(d: GymDraft, id: string, on: boolean): GymDraft {
  return updateAdded(d, id, (a) => {
    const { skipped: _s, ...rest } = a;
    return on ? { ...rest, skipped: true as const } : rest;
  });
}

/** "Do it anyway": a kept lift this gym isn't set up for is done today after all. */
export function doAddedAnyway(d: GymDraft, id: string): GymDraft {
  return updateAdded(d, id, (a) => {
    const { notSetUp: _n, ...rest } = a;
    return rest;
  });
}

/**
 * The `slots` entries for the added lifts (gym.md "Added lifts in `slots`"): done when a working set
 * was ticked, ordered 1..n by its first done set; else skipped, `equipment_missing` for a kept lift
 * this gym isn't set up for, `other` otherwise. Plan slots aren't listed: the app sends none for them.
 */
export function addedSlotOutcomes(d: Pick<GymDraft, 'added'>): SlotOutcome[] {
  const all = d.added ?? [];
  const firstDone = (a: AddedLift) => {
    const times = a.sets.filter((s) => s.done && !s.warmup).map((s) => (Number.isFinite(s.doneAt) ? s.doneAt! : Number.MAX_SAFE_INTEGER));
    return times.length > 0 ? Math.min(...times) : null;
  };
  const done = all
    .filter((a) => !a.skipped && !a.notSetUp && firstDone(a) !== null)
    .map((a, i) => ({ id: a.id, at: firstDone(a)!, i }))
    .sort((x, y) => x.at - y.at || x.i - y.i);
  const order = new Map(done.map((x, k) => [x.id, k + 1]));
  return all.map((a): SlotOutcome => {
    const n = order.get(a.id);
    if (n !== undefined) return { exerciseId: a.id, added: true, outcome: 'done', order: n };
    return { exerciseId: a.id, added: true, outcome: 'skipped', reason: a.notSetUp ? 'equipment_missing' : 'other' };
  });
}

/** The most `slots` entries a session holds (the shared MAX_SLOTS). */
const MAX_SLOT_OUTCOMES = 20;

/**
 * A plan day's `slots` (training-plans.md §5): one entry per plan lift, `exerciseId` the plan lift's
 * and `order` its 1-based place in the day; then the added lifts (addedSlotOutcomes), their `order`
 * after the day's, up to MAX_SLOT_OUTCOMES entries.
 *  - done as the plan lift: `done`; done as another lift (a swap): `swapped`, `equipment_missing`
 *    when the gym can't do the plan lift, else `preference`;
 *  - no done working set: `skipped`, `equipment_missing` for "Not set up", `equipment_busy` when
 *    everything was busy, else `other`.
 */
export function planSlotOutcomes(d: Pick<GymDraft, 'plan' | 'exercises' | 'added' | 'equipment'>): SlotOutcome[] {
  if (!d.plan) return addedSlotOutcomes(d);
  const lifts: SlotOutcome[] = d.plan.lifts.map((l, i): SlotOutcome => {
    const x = d.exercises[l.exerciseId as SlotId];
    const done = x !== undefined && x.exercise !== null && !x.skippedForSession && x.sets.some((s) => s.done && !s.warmup);
    if (done && x.exercise === l.exerciseId) return { exerciseId: l.exerciseId, outcome: 'done', order: i + 1 };
    if (done) return { exerciseId: l.exerciseId, outcome: 'swapped', order: i + 1, reason: canDo(d.equipment, l.exerciseId) ? 'preference' : 'equipment_missing' };
    const reason = x?.status === 'skip' ? 'equipment_missing' : x?.status === 'allBusy' ? 'equipment_busy' : 'other';
    return { exerciseId: l.exerciseId, outcome: 'skipped', reason };
  });
  const offset = d.plan.lifts.length;
  const added = addedSlotOutcomes(d).map((o) => (typeof o.order === 'number' ? { ...o, order: o.order + offset } : o));
  return [...lifts, ...added].slice(0, MAX_SLOT_OUTCOMES).filter((o) => o.order == null || o.order <= MAX_SLOT_OUTCOMES);
}

/**
 * Sets over the session cap (MAX_SETS, 60) lose their not-done rows first, from the end, so a long
 * day with added lifts never drops a set that was lifted. Done sets past 60 are cut last.
 */
export function capSets(sets: WorkoutSet[], max = 60): WorkoutSet[] {
  if (sets.length <= max) return sets;
  const out = [...sets];
  for (let i = out.length - 1; i >= 0 && out.length > max; i--) if (!out[i].done) out.splice(i, 1);
  return out.slice(0, max);
}

export function parseWeight(text: string): number {
  const n = Number.parseFloat(text.replace(',', '.'));
  // Contract cap: 0-2000.
  return Number.isFinite(n) && n >= 0 ? Math.min(MAX_WEIGHT, n) : 0;
}

/**
 * Clean typed weight so what's shown is exactly what's saved: digits, one
 * decimal point (a comma becomes a point), at most 2 decimals, at most 2000.
 * `capped` is true when the input was cut, so the UI can say so.
 */
export function sanitizeWeightText(raw: string): { text: string; capped: boolean } {
  let text = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  let capped = false;
  const dot = text.indexOf('.');
  if (dot !== -1) {
    const whole = text.slice(0, dot);
    let frac = text.slice(dot + 1).replace(/\./g, '');
    if (frac.length > 2) {
      frac = frac.slice(0, 2);
      capped = true;
    }
    text = `${whole}.${frac}`;
  }
  if (Number.parseFloat(text) > MAX_WEIGHT) return { text: String(MAX_WEIGHT), capped: true };
  return { text, capped };
}

/** Every set the session would save (its done-or-possible plan slots and its added lifts). */
export function sessionSetCount(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) n += draft.exercises[slot].sets.length;
  for (const a of liveAdded(draft)) n += a.sets.length;
  return n;
}

/** Working sets shown but not ticked done, in slots done this session (skipped ones don't count). */
export function setsLeft(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) {
    n += draft.exercises[slot].sets.filter((s) => !s.warmup && !s.done).length;
  }
  for (const a of liveAdded(draft)) n += a.sets.filter((s) => !s.warmup && !s.done).length;
  return n;
}

/** Done warm-up sets, in slots done this session: counted apart from the working sets ("· 2 warm-ups"). */
export function doneWarmupCount(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) n += draft.exercises[slot].sets.filter((s) => s.done && s.warmup).length;
  for (const a of liveAdded(draft)) n += a.sets.filter((s) => s.done && s.warmup).length;
  return n;
}

/** Done working sets (warm-up sets and skipped slots don't count). */
export function doneSetCount(draft: GymDraft): number {
  let n = 0;
  for (const slot of possibleSlots(draft)) n += doneWorkingSets(draft.exercises[slot].sets);
  for (const a of liveAdded(draft)) n += doneWorkingSets(a.sets);
  return n;
}

/**
 * The session to save: `exerciseId` is always the slot, `swapId` the exercise when it
 * isn't the slot's main one; skipped slots send no sets. It carries the gym (`gymId`,
 * the gym's clientId; null for none) and never the equipment snapshot. A done set carries
 * `doneAt` and a timed cardio block `startedAt`, ISO with the device's offset; absent otherwise.
 * Every set carries its own weight (setWeight): a working set its own, else the lift's.
 */
export function toSessionInput(
  draft: GymDraft,
  now: number,
  /** The lift's plate setup, for a warm-up with no weight of its own (the suggestion snaps to the plates). */
  platesOf?: (slot: SlotId) => PlateSetup | null,
): SessionDraftInput {
  const sets: WorkoutSet[] = [];
  const rated = serverHasSetEffort();
  const push = (exerciseId: string, swapId: string | null, d: DraftExercise, plates: PlateSetup | null, perSet = false) => {
    const weight = parseWeight(d.weightText);
    // Two warm-ups take positions 0 and 1, so the working sets move up one: every set of an
    // exercise keeps its own setIndex (the server matches doneAt and heart rate by it).
    const warmups = d.sets.filter((s) => s.warmup).length;
    const shift = Math.max(0, warmups - 1);
    let w = 0;
    for (const s of d.sets) {
      const doneAs = perSet ? (s.variant ?? swapId ?? exerciseId) : (swapId ?? exerciseId);
      // §2a: a scheduled lighter week's set below the working weight is eased (lighterW, from Start)
      const W = !s.warmup && s.done ? draft.lighterW?.[doneAs] : undefined;
      const easedByWeek = W !== undefined && W.unit === d.unit && workingSetWeight(s, weight) < W.weight;
      sets.push({
        exerciseId,
        // A plan slot's set done as another variant saves as that one (variantOf); else the lift's swap
        ...(() => {
          const id = perSet ? (s.variant ?? swapId ?? exerciseId) : swapId;
          return id && id !== exerciseId ? { swapId: id } : {};
        })(),
        setIndex: s.warmup ? w++ : s.setIndex + shift,
        warmup: s.warmup,
        weight: s.warmup ? warmupSetWeight(s, weight, d.unit, plates, emptyBarWeight(swapId ?? exerciseId, d.unit)) : workingSetWeight(s, weight),
        unit: d.unit,
        reps: s.done ? Math.max(0, Math.min(50, Math.round(s.reps))) : null,
        done: s.done,
        ...(s.done && Number.isFinite(s.doneAt) ? { doneAt: isoWithOffset(s.doneAt!) } : {}),
        // #950: how it felt and its tag, a done working set's only, and only to a server that stores
        // them (app-config setEffort): an older server's set schema would refuse the keys
        ...(rated && s.done && !s.warmup && s.effort ? { effort: s.effort } : {}),
        ...(rated && !s.warmup && s.tag ? { tag: s.tag } : {}),
        ...((s.eased || easedByWeek) && !s.warmup ? { eased: true } : {}),
      });
    }
  };
  for (const slot of possibleSlots(draft)) {
    const d = draft.exercises[slot];
    push(slot, d.exercise && d.exercise !== slot ? d.exercise : null, d, platesOf?.(slot) ?? null, true);
  }
  // Added lifts (lift library): their own id, never a swap; a skipped one sends no sets
  for (const a of liveAdded(draft)) push(a.id, null, a, null);
  // A plan day says how each of its lifts went, then the added lifts numbered after them (§5)
  const slots = draft.plan ? planSlotOutcomes(draft) : addedSlotOutcomes(draft);
  const cardio: WorkoutCardio[] = [];
  for (const kind of ['warmup', 'finisher'] as const) {
    const t = draft[kind];
    if (t.doneMinutes === null) continue;
    const speed = cleanSpeed(t.speed);
    const speedUnit = speed !== undefined ? cleanSpeedUnit(t.speedUnit) : undefined;
    cardio.push({
      kind,
      minutes: Math.min(90, t.doneMinutes),
      // A treadmill walk's speed when known, with its unit (incline is left out: it changes as you go)
      ...(speed !== undefined ? { speed } : {}),
      ...(speedUnit !== undefined ? { speedUnit } : {}),
      // Only when its timer ran: a block ticked without it has no known start.
      ...(Number.isFinite(t.startedAt) ? { startedAt: isoWithOffset(t.startedAt!) } : {}),
    });
  }
  const saved = capSets(sets);
  // Each group pruned to lifts with a done working set (supersets.md §3); sync sends it only with `supersets`
  const supersets = pruneSupersets((draft.groups ?? []).map((g) => ({ exerciseIds: g.lifts })), saved);
  return {
    clientId: draft.clientId,
    localDate: draft.localDate,
    startedAt: draft.startedAt,
    endedAt: new Date(now).toISOString(),
    sequenceNo: draft.sequenceNo,
    sets: saved,
    ...(supersets.length > 0 ? { supersets } : {}),
    cardio,
    gymId: draft.gymClientId,
    // A repeat names its source (gym-repeats.md §1); sync sends it only with `gymRepeats`
    ...(draft.repeatOf ? { repeatOf: draft.repeatOf } : {}),
    // Only a session with added lifts says how they went: a plan-only one keeps today's body
    ...(slots.length > 0 ? { slots } : {}),
    // A custom plan's session names its plan, day, revision and week (training-plans.md §5)
    ...(draft.plan ? { planId: draft.plan.planId, planDay: draft.plan.dayKey, planRevision: draft.plan.revision, planWeekNo: draft.plan.weekNo } : {}),
  };
}

/**
 * A warm-up row's weight: its own (adjusted, or what was lifted when ticked), else the suggestion
 * from the lift's weight (a draft from before the ramp has none: it is worked out here).
 */
export function warmupSetWeight(s: DraftSet, working: number, unit: WeightUnit, plates: PlateSetup | null = null, floor = 0): number {
  if (typeof s.weight === 'number' && Number.isFinite(s.weight)) return Math.max(0, Math.min(MAX_WEIGHT, s.weight));
  return suggestedWarmupWeight(s.step === 2 ? 2 : 1, working, unit, plates, floor, s.pct);
}

export const PLANNED_MINUTES = { warmup: WARMUP_MINUTES, finisher: FINISHER_MINUTES } as const;

// --- persistence -----------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTimer = (v: unknown): v is CardioTimer =>
  isObj(v) && ['endAt', 'startedAt', 'doneMinutes'].every((k) => v[k] === null || typeof v[k] === 'number');
/** A stored timer with its speed (and the speed's unit) kept only when usable. */
const timerOf = (v: unknown): CardioTimer => {
  if (!isTimer(v)) return idleTimer();
  const { speed, speedUnit, ...rest } = v;
  const s = cleanSpeed(speed);
  if (s === undefined) return rest;
  const u = cleanSpeedUnit(speedUnit);
  return u !== undefined ? { ...rest, speed: s, speedUnit: u } : { ...rest, speed: s };
};
const isRest = (v: unknown): v is RestState =>
  isObj(v) && typeof v.endAt === 'number' && typeof v.durationMs === 'number' && typeof v.nextLabel === 'string';
const isSets = (v: unknown): v is DraftSet[] => Array.isArray(v) && v.every((s) => isObj(s) && typeof s.setIndex === 'number');
/**
 * A stored set's own weight kept only when it is a usable number, and `adjusted` only as true: a
 * draft from before per-set weights (none on working sets) loads as it was, and a bad value is
 * dropped (the set then shows its default) rather than the whole draft.
 */
function cleanSet(s: DraftSet): DraftSet {
  const okWeight = s.weight === undefined || (typeof s.weight === 'number' && Number.isFinite(s.weight) && s.weight >= 0);
  const okAdjusted = s.adjusted === undefined || s.adjusted === true;
  const okVoice = s.byVoice === undefined || s.byVoice === true;
  const okNotif = s.fromNotification === undefined || s.fromNotification === true;
  const okKey = s.liveKey === undefined || (Number.isInteger(s.liveKey) && s.liveKey >= 0 && s.liveKey < 60);
  const okVariant = s.variant === undefined || (typeof s.variant === 'string' && s.variant.length > 0 && s.variant.length <= 64);
  const okEased = s.eased === undefined || s.eased === true;
  const okPct = s.pct === undefined || (s.warmup === true && Number.isInteger(s.pct) && s.pct >= 20 && s.pct <= 95 && s.pct % 5 === 0);
  if (okWeight && okAdjusted && okVoice && okNotif && okKey && okVariant && okEased && okPct) return s;
  const out = { ...s };
  if (!okWeight) delete out.weight;
  if (!okAdjusted) delete out.adjusted;
  if (!okVoice) delete out.byVoice;
  if (!okNotif) delete out.fromNotification;
  if (!okKey) delete out.liveKey;
  if (!okVariant) delete out.variant;
  if (!okEased) delete out.eased;
  if (!okPct) delete out.pct;
  return out;
}
const cleanSets = (sets: DraftSet[]): DraftSet[] => (sets.every((s) => cleanSet(s) === s) ? sets : sets.map(cleanSet));
const STATUSES = new Set(['main', 'swap', 'lastUsed', 'skip', 'allBusy']);
const isCountMap = (v: unknown) => isObj(v) && Object.values(v).every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0);
const isRepeatPlan = (v: unknown): v is RepeatPlan =>
  isObj(v) &&
  typeof v.sequenceNo === 'number' &&
  Number.isInteger(v.sequenceNo) &&
  v.sequenceNo >= 1 &&
  typeof v.localDate === 'string' &&
  (v.fill === 'next' || v.fill === 'same') &&
  isObj(v.picks) &&
  Object.values(v.picks).every((p) => typeof p === 'string') &&
  isCountMap(v.sets) &&
  isObj(v.weights) &&
  Object.values(v.weights).every((w) => isObj(w) && typeof w.weight === 'number' && (w.unit === 'lb' || w.unit === 'kg'));
const isPutOff = (v: unknown, keys: readonly string[] = SLOTS): v is NonNullable<GymDraft['putOff']> =>
  isObj(v) && keys.includes(v.slot as string) && typeof v.at === 'number' && Number.isFinite(v.at);
const isStartNow = (v: unknown, keys: readonly string[] = SLOTS): v is StartNow =>
  isObj(v) && keys.includes(v.slot as string) && (v.exercise === null || typeof v.exercise === 'string');

const RESULT_REFUSALS = new Set(['already_done', 'changed', 'session_closed', 'not_this_session', 'invalid']);
const isResult = (v: unknown): v is LiveResult =>
  isObj(v) && (v.status === 'applied' ? v.refusal === undefined : v.status === 'refused' && RESULT_REFUSALS.has(v.refusal as string));
/** A lift key: a plan slot, or a catalogue lift that isn't one (an added lift's id). */
const isLiftKey = (k: unknown): k is LiftKey => typeof k === 'string' && ((SLOTS as readonly string[]).includes(k) || isCatalogLift(k));
const isTick = (v: unknown): v is LiveTick =>
  isObj(v) &&
  isLiftKey(v.slot) &&
  isObj(v.ref) &&
  typeof v.ref.exerciseId === 'string' &&
  typeof v.ref.setIndex === 'number' &&
  isSets([v.before, v.after]) &&
  (v.undone === undefined || v.undone === true) &&
  (v.restEndAt === undefined || (typeof v.restEndAt === 'number' && Number.isFinite(v.restEndAt)));

/** A stored v2 slot, its sets cleaned, or null when it isn't one. */
function slotDraftOf(e: unknown): SlotDraft | null {
  if (!isObj(e) || !isSets(e.sets) || typeof e.weightText !== 'string') return null;
  if (!(e.exercise === null || typeof e.exercise === 'string') || !STATUSES.has(e.status as string)) return null;
  const { warmupsFixed, ...slotDraft } = e;
  return {
    ...(slotDraft as unknown as SlotDraft),
    sets: cleanSets(e.sets),
    ...(warmupsFixed === true ? { warmupsFixed: true as const } : {}),
  };
}

/** A stored draft's live state, keeping only well-formed parts (a bad one is dropped, never the draft). */
function liveDraftOf(v: unknown): LiveDraft | null {
  if (!isObj(v)) return null;
  const out: LiveDraft = {};
  if (typeof v.version === 'number' && Number.isInteger(v.version) && v.version >= 0) out.version = v.version;
  if (v.held === true) out.held = true;
  if (isObj(v.results)) out.results = Object.fromEntries(Object.entries(v.results).filter(([, r]) => isResult(r))) as Record<string, LiveResult>;
  if (isObj(v.used)) {
    const used = Object.entries(v.used).filter(
      ([slot, keys]) => isLiftKey(slot) && Array.isArray(keys) && keys.every((k) => Number.isInteger(k) && k >= 0 && k < 60),
    );
    out.used = Object.fromEntries(used) as LiveDraft['used'];
  }
  if (isObj(v.ticks)) out.ticks = Object.fromEntries(Object.entries(v.ticks).filter(([, t]) => isTick(t))) as Record<string, LiveTick>;
  if (isObj(v.skips)) {
    const skips = Object.entries(v.skips).filter(
      ([, k]) => isObj(k) && isLiftKey(k.slot) && (k.before === undefined || slotDraftOf(k.before) !== null) && (k.undone === undefined || k.undone === true),
    );
    out.skips = Object.fromEntries(
      skips.map(([id, raw]) => {
        const k = raw as Record<string, unknown>;
        const skip: LiveSkip = { slot: k.slot as LiftKey, ...(k.before !== undefined ? { before: slotDraftOf(k.before)! } : {}), ...(k.undone === true ? { undone: true as const } : {}) };
        return [id, skip];
      }),
    );
  }
  if (isObj(v.adds)) {
    out.adds = Object.fromEntries(
      Object.entries(v.adds).filter(([, a]) => isObj(a) && isLiftKey(a.id) && (a.undone === undefined || a.undone === true)),
    ) as Record<string, LiveAdd>;
  }
  if (isObj(v.weights)) {
    out.weights = Object.fromEntries(
      Object.entries(v.weights).filter(([k, w]) => isLiftKey(k) && isObj(w) && typeof w.clientId === 'string' && Number.isInteger(w.done) && (w.done as number) >= 0),
    ) as Record<LiftKey, LiveWeight>;
  }
  if (v.finished === true) out.finished = true;
  return out;
}

const isNotifTick = (v: unknown, keys: readonly string[] = SLOTS): v is NotifTick =>
  isObj(v) &&
  typeof v.id === 'string' &&
  keys.includes(v.slot as string) &&
  typeof v.setKey === 'string' &&
  isSets([v.before, v.after]) &&
  (v.restEndAt === undefined || (typeof v.restEndAt === 'number' && Number.isFinite(v.restEndAt))) &&
  (v.shown === undefined || v.shown === true) &&
  (v.undone === undefined || v.undone === true);

/** A stored draft's notification ticks, keeping only well-formed ones (a bad one is dropped, never the draft). */
function notifDraftOf(v: unknown, keys: readonly string[] = SLOTS): NotifDraft | null {
  if (!isObj(v) || typeof v.seq !== 'number' || !Number.isInteger(v.seq) || v.seq < 0 || !Array.isArray(v.ticks)) return null;
  return { seq: v.seq, ticks: v.ticks.filter((t: unknown) => isNotifTick(t, keys)).slice(-60) };
}

/**
 * A stored draft's added lifts, each checked on its own: a catalogue id that isn't a plan slot, once,
 * with valid sets and a weight field. One that fails is dropped, never the whole draft (a draft from
 * before the lift library has none).
 */
function addedOf(raw: unknown): AddedLift[] {
  if (!Array.isArray(raw)) return [];
  const out: AddedLift[] = [];
  for (const e of raw) {
    if (!isObj(e) || typeof e.id !== 'string' || !isCatalogLift(e.id) || (SLOTS as readonly string[]).includes(e.id)) continue;
    if (out.some((a) => a.id === e.id) || out.length >= MAX_ADDED_LIFTS) continue;
    if (!isSets(e.sets) || typeof e.weightText !== 'string') continue;
    out.push({
      id: e.id,
      weightText: e.weightText,
      unit: e.unit === 'kg' ? 'kg' : 'lb',
      sets: cleanSets(e.sets),
      ...(e.warmupsFixed === true ? { warmupsFixed: true as const } : {}),
      ...(e.kept === true ? { kept: true as const } : {}),
      ...(e.notSetUp === true ? { notSetUp: true as const } : {}),
      ...(e.skipped === true ? { skipped: true as const } : {}),
    });
  }
  return out;
}

/**
 * A stored draft as v2, or null when it isn't one (it is then dropped: the screen starts
 * a fresh session). The checks are the ones the screen relies on: a clientId, a
 * sequenceNo shared weekOf accepts (an integer of at least 1: drop, never clamp, a
 * clamped number could mis-number the session), the dates, and every slot's sets.
 *
 * A v1 draft (the phase 1 APK's, mid-workout) resumes as v2 at no gym with big-box
 * equipment, keeping every set, weight, swap and timer: each slot's exercise is its v1
 * swap (when the library has it, for that slot) else the slot's main exercise. A slot a
 * v1 draft lacks starts fresh.
 */
export function upgradeDraft(raw: unknown): GymDraft | null {
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
  if (typeof raw.clientId !== 'string' || !raw.clientId) return null;
  const seq = raw.sequenceNo;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return null;
  if (typeof raw.localDate !== 'string' || typeof raw.startedAt !== 'string') return null;
  if (!isObj(raw.exercises)) return null;
  const stored = raw.exercises;
  const { planWeek } = weekOf(seq);
  const exercises = {} as Record<SlotId, SlotDraft>;

  if (raw.v === 2) {
    if (raw.gymClientId !== null && typeof raw.gymClientId !== 'string') return null;
    if (!isObj(raw.equipment)) return null;
    // A custom plan's day (planDraft.ts): its lifts are the draft's keys. One this build can't read,
    // or a plan with a repeat, drops the draft rather than resume it with the wrong lifts.
    const plan = raw.plan === undefined ? undefined : storedDraftPlan(raw.plan);
    if (plan === null || (plan && raw.repeatOf !== undefined)) return null;
    const keys: readonly string[] = plan ? plan.lifts.map((l) => l.exerciseId) : SLOTS;
    for (const slot of keys as readonly SlotId[]) {
      const e = slotDraftOf(stored[slot]);
      if (!e) return null;
      exercises[slot] = e;
    }
    const { startNow: storedChoice, putOff, repeatOf, repeat, lighter, live, notif, added: storedAdded, tierNoted: _tierNoted, plan: _plan, rackAsk: storedRackAsk, groups: storedGroupsRaw, lighterW: storedLighterW, ...v2 } = raw;
    const added = addedOf(storedAdded);
    const groups = storedGroups(storedGroupsRaw, new Set([...keys, ...added.map((a) => a.id)]));
    const liveState = liveDraftOf(live);
    const notifState = notifDraftOf(notif, keys);
    return {
      ...(v2 as unknown as GymDraft),
      // Only `true` counts (Go lighter today); anything else resumes as the full session.
      ...(lighter === true ? { lighter: true as const } : {}),
      ...(liveState ? { live: liveState } : {}),
      ...(notifState ? { notif: notifState } : {}),
      ...(plan ? { plan } : {}),
      ...(isStartNow(storedChoice, keys) ? { startNow: { slot: storedChoice.slot, exercise: storedChoice.exercise } } : {}),
      ...(isPutOff(putOff, keys) ? { putOff: { slot: putOff.slot, at: putOff.at } } : {}),
      // Both or neither: a repeat without its plan (or the reverse) resumes as the plain session it is.
      ...(typeof repeatOf === 'string' && repeatOf && isRepeatPlan(repeat) ? { repeatOf, repeat } : {}),
      // #1004: only on a repeat, only slots it has
      ...(() => {
        const ask =
          // A repeat's offer is a library lift; a plan day's (#1151) is the plan lift itself
          Array.isArray(storedRackAsk) && (typeof repeatOf === 'string' || _plan !== undefined)
            ? (storedRackAsk as unknown[]).filter(
                (a): a is { slot: SlotId; lift: string } =>
                  isObj(a) &&
                  typeof a.slot === 'string' &&
                  keys.includes(a.slot) &&
                  typeof a.lift === 'string' &&
                  (typeof repeatOf === 'string' ? isCatalogLift(a.lift) : a.lift === a.slot),
              ).map((a) => ({ slot: a.slot, lift: a.lift }))
            : [];
        return ask.length > 0 ? { rackAsk: ask } : {};
      })(),
      // §2a: a plan draft's working weights for its lighter week; entries that aren't a weight in a unit drop
      ...(() => {
        if (_plan === undefined || !isObj(storedLighterW)) return {};
        const ok = Object.entries(storedLighterW).filter(
          ([, w]) => isObj(w) && typeof w.weight === 'number' && Number.isFinite(w.weight) && w.weight > 0 && w.weight <= MAX_WEIGHT && (w.unit === 'lb' || w.unit === 'kg'),
        ) as [string, { weight: number; unit: WeightUnit }][];
        return ok.length > 0 ? { lighterW: Object.fromEntries(ok.map(([k, w]) => [k, { weight: w.weight, unit: w.unit }])) } : {};
      })(),
      busy: Array.isArray(raw.busy) ? raw.busy.filter((b): b is string => typeof b === 'string') : [],
      exercises,
      ...(added.length > 0 ? { added } : {}),
      ...(groups.length > 0 ? { groups } : {}),
      ...(Array.isArray(raw.tierNoted) ? { tierNoted: raw.tierNoted.filter((x): x is string => typeof x === 'string').slice(0, MAX_ADDED_LIFTS * 4) } : {}),
      order: isOrder(raw.order, keys) ? raw.order : undefined,
      warmup: timerOf(raw.warmup),
      finisher: timerOf(raw.finisher),
      rest: isRest(raw.rest) ? raw.rest : null,
      holdIncrease: raw.holdIncrease === true ? true : undefined,
      hurtHold: parseHurtHold(raw.hurtHold),
      suggested: raw.suggested === true ? true : undefined,
    };
  }

  for (const slot of SLOTS as readonly SlotId[]) {
    const e = stored[slot];
    if (e === undefined) {
      exercises[slot] = slotFor(slot, { exercise: slot, status: 'main' }, planWeek, {});
      continue;
    }
    if (!isObj(e) || !isSets(e.sets)) return null;
    // A catalogue lift swapped in (swapInfo) restores as the swap it was, not the slot's main lift
    const swap = typeof e.swapId === 'string' ? swapInfo(e.swapId, slot) : null;
    const isSwap = swap !== null && !swap.isMain && swap.slot === slot;
    exercises[slot] = {
      exercise: isSwap ? swap.id : slot,
      status: isSwap ? 'swap' : 'main',
      weightText: typeof e.weightText === 'string' ? e.weightText : '',
      unit: e.unit === 'kg' ? 'kg' : 'lb',
      sets: cleanSets(e.sets),
    };
  }
  return {
    v: 2,
    clientId: raw.clientId,
    sequenceNo: seq,
    localDate: raw.localDate,
    startedAt: raw.startedAt,
    gymClientId: null,
    equipment: clone(PRESETS[NO_GYM_EQUIPMENT]),
    busy: [],
    exercises,
    warmup: timerOf(raw.warmup),
    finisher: timerOf(raw.finisher),
    rest: isRest(raw.rest) ? raw.rest : null,
  };
}

export function loadDraft(): GymDraft | null {
  try {
    const raw = Storage.getItemSync(DRAFT_KEY);
    if (!raw) return null;
    return upgradeDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveDraft(draft: GymDraft): void {
  try {
    Storage.setItemSync(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage failure must never break logging; the in-memory draft still works.
  }
}

export function clearDraft(): void {
  // The pending "Log as planned" goes with the draft (finish, discard, an account wipe).
  for (const key of [REST_ACTION_KEY, DRAFT_KEY]) {
    try {
      Storage.removeItemSync(key);
    } catch {
      // ignore
    }
  }
}

const gymRekeyListeners = new Set<(from: string, to: string) => void>();

/**
 * The open gym day follows a re-key of its gym (see rekeyDraftGym). Returns unsubscribe.
 * The screen holds the draft in memory and saves it on every edit, so it must patch its
 * own copy too, or its next edit would write the old clientId back.
 */
export function onDraftGymRekeyed(listener: (from: string, to: string) => void): () => void {
  gymRekeyListeners.add(listener);
  return () => void gymRekeyListeners.delete(listener);
}

/**
 * A foreign 409 re-keyed gym `from` to `to` (sync onRekey): the stored draft at that gym
 * names the new clientId, so the session saves at the gym (an unknown uuid would go out
 * as null) and the delete in-use check keeps matching. The open screen is told too.
 */
export function rekeyDraftGym(from: string, to: string): void {
  const d = loadDraft();
  if (d?.gymClientId === from) saveDraft({ ...d, gymClientId: to });
  for (const l of [...gymRekeyListeners]) l(from, to);
}

/** The gym the open session is at (its clientId), or null when no session is open or it has no gym. */
export function openSessionGymRef(): string | null {
  const gym = loadDraft()?.gymClientId;
  return typeof gym === 'string' && gym.length > 0 ? gym : null;
}

/** The added lift's tier note is settled for today (see GymDraft.tierNoted). */
export function markTierNoted(d: GymDraft, id: string): GymDraft {
  if (d.tierNoted?.includes(id)) return d;
  return { ...d, tierNoted: [...(d.tierNoted ?? []), id] };
}

/**
 * A plan lift the repeated session didn't do (not in the repeat's picks): "Do this again" means what
 * you did (the PM, after QA 1 on #791), so the gym day leaves it out entirely, no row. A lift that was
 * done but isn't possible at today's gym is still shown ("not possible here · Change equipment").
 */
export function leftOutOfRepeat(d: Pick<GymDraft, 'repeat'>, slot: SlotId): boolean {
  return d.repeat !== undefined && d.repeat.picks[slot] === undefined;
}

// --- Mixed variants within a slot (owner feedback 2026-12-16) ----------------------------------
// One set of seated leg curls, the next lying: each set of a plan slot can be done as another of the
// slot's variants. The slot still counts as one lift (its sets, "Set 2 of 3", sets left, voice next);
// each set saves as the variant done (its swapId), so its weight history, PBs and the muscle map
// follow that variant.

/**
 * The variants a slot's sets can be done as: the slot's main lift and its plan swaps this session's
 * equipment can do, and the slot's current exercise (a lift picked from the library included), in
 * that order. Fewer than two: the card offers no choice.
 */
export function slotVariants(d: GymDraft, slot: SlotId): string[] {
  const cur = d.exercises[slot]?.exercise;
  const ids = d.plan ? planCandidates(d, slot) : candidatesFor(slot).map((c) => c.id);
  const out = ids.filter((id) => canDo(d.equipment, id) || id === cur);
  if (cur && !out.includes(cur)) out.push(cur);
  return out;
}

/** What the slot's last done working set was done as (its variant, else the slot's exercise); null before any. */
export function lastDoneVariant(x: SlotDraft): string | null {
  const done = x.sets.filter((s) => s.done && !s.warmup);
  const lastSet = done[done.length - 1];
  return lastSet ? (lastSet.variant ?? x.exercise) : null;
}

/**
 * What set `i` is (or will be) done as: its own variant, else (not done yet) the variant of the last
 * done working set, else the slot's exercise. The default for the next set is the last one used.
 */
export function variantOfSet(x: SlotDraft, i: number): string | null {
  const s = x.sets[i];
  if (!s) return x.exercise;
  if (s.variant) return s.variant;
  if (!s.done && !s.warmup) return lastDoneVariant(x) ?? x.exercise;
  return x.exercise;
}

/**
 * Set `i` done as `id`. Its weight follows the variant: the last set done as it this session, else
 * that variant's own history (prefill), else (back to the slot's exercise) the lift's weight.
 * A done set, or a warm-up, never changes.
 */
export function chooseVariant(x: SlotDraft, i: number, id: string, last: Record<string, LastWeight> = {}, holdIncrease: IncreaseHold = false): SlotDraft {
  const s = x.sets[i];
  if (!s || s.done || s.warmup) return x;
  const { variant: _v, weight: _w, adjusted: _a, ...base } = s;
  const isLift = id === x.exercise;
  const earlier = [...x.sets.slice(0, i)].reverse().find((p) => p.done && !p.warmup && (p.variant ?? x.exercise) === id && typeof p.weight === 'number');
  // Back to the lift's own exercise after another variant: said explicitly, or the set would fall
  // back to the last one used (variantOfSet) and the card and voice would still name that one
  const explicit = !isLift || (lastDoneVariant(x) ?? x.exercise) !== id;
  let next: DraftSet = explicit ? { ...base, variant: id } : base;
  if (earlier) next = { ...next, weight: earlier.weight!, adjusted: true };
  else if (!isLift) {
    const w = parseWeight(prefill(last, id, holdIncrease, x.unit).weightText);
    if (w > 0) next = { ...next, weight: w, adjusted: true };
  }
  return { ...x, sets: x.sets.map((p, j) => (j === i ? next : p)) };
}

/**
 * Before set `i` is ticked: a set with no variant of its own that is done as the last one used
 * (variantOfSet) takes it, with that variant's weight, so the tap logs what the card showed.
 */
export function withCarriedVariant(x: SlotDraft, i: number, last: Record<string, LastWeight> = {}, holdIncrease: IncreaseHold = false): SlotDraft {
  const s = x.sets[i];
  if (!s || s.done || s.warmup || s.variant) return x;
  const v = variantOfSet(x, i);
  return v && v !== x.exercise ? chooseVariant(x, i, v, last, holdIncrease) : x;
}

/**
 * After a set is ticked: the next set to do takes the variant just used (with its weight), so the card
 * shows what the next tap will log. Nothing when the last variant is the slot's exercise.
 */
export function carryVariantToNext(x: SlotDraft, last: Record<string, LastWeight> = {}, holdIncrease: IncreaseHold = false): SlotDraft {
  const lastDone = x.sets.reduce((n, s, i) => (s.done && !s.warmup ? i : n), -1);
  if (lastDone < 0) return x;
  const next = x.sets.findIndex((s, i) => i > lastDone && !s.done && !s.warmup);
  return next < 0 ? x : withCarriedVariant(x, next, last, holdIncrease);
}
