/**
 * Applying the connector's commands to the open draft (docs/contracts/mcp-live-gym.md §4,
 * mcp-voice-control.md). Pure: the draft in, the draft out, plus the result to post for each command.
 *
 * Every command is untrusted. Each is checked with the shared schema (its shape and bounds), then
 * against the draft (the open session's, a set that exists and is still to do, the lift that's
 * current now), and applied through the same draft functions as a tap: withSetWeight for a weight of
 * its own (#509), tickSet, doLater, skipForSession and skipAddedLift (Skip), addLift ("Add a lift"),
 * removeAddedLift (⋯ › Remove from today). One that doesn't fit is refused with a code; a bad one
 * never throws out of here and never stops the others.
 *
 * A command already handled (its result is in the draft) is never applied again: a re-poll after a
 * lost POST posts the same result once more and changes nothing.
 *
 * A `finish` (End workout by voice) is applied last of all: every command before it first, then the
 * draft says `finished` and the screen saves the session (§4). Any command after it is refused
 * `session_closed`. While a working set is left it's refused `changed` (the server never sends one
 * then: ending early stays on the phone until a voice finish can be undone).
 */
import { ClientId, LiveCommand, SLOTS, isCatalogLift, kgToLb, lbToKg, canDo, type EquipmentProfileValue, type WeightUnit } from '@nokaru/shared';

import {
  addLift,
  doLater,
  inSessionIds,
  MAX_ADDED_LIFTS,
  nextLabelAfter,
  nextLabelAfterAdded,
  removeAddedLift,
  setsLeft,
  setWeight,
  skipAddedLift,
  slotOrder,
  tickSet,
  updateAdded,
  withSetWeight,
  carryVariantToNext,
  variantOfSet,
  type DraftSet,
  type GymDraft,
  type SlotDraft,
  type LiftKey,
  type LiveAdd,
  type LiveDraft,
  type LiveResult,
  type LiveSkip,
  type LiveTick,
} from '../draft';
import type { LastWeight } from '../data';
import { liftInfo } from '../library';
import { gateEquipment, safetiesGated } from '../liftPicker';
import { formatWeight, MAX_WEIGHT, weightStep } from '../plan';
import { platesPerSide } from '../plates';
import { skipForSession } from '../swap';
import { newRest } from '../timer';
import { warmupRestSeconds } from '../warmup';
import { planRestSeconds } from '../planDraft';
import { holdOf } from '../hurtHold';
import { asLogged, convertWeight, findLiveSet, heldLifts, isSlotKey, liftExerciseId, liftOf, liveQueue, liveRef, withLiftSets, type PlatesOf } from './snapshot';

export interface ApplyContext {
  /** The app clock now: doneAt is never later. */
  now: number;
  /** Date.now(), the rest timer's clock (timer.ts); defaults to `now`. */
  wallNow?: number;
  platesOf?: PlatesOf;
  /**
   * "Add a lift" is on on this phone (the gym day's canAddLift: app-config `liftLibrary`). Off, an
   * `add_lift` is refused `changed` (mcp-voice-control.md §7). Default off.
   */
  canAddLift?: boolean;
  /** Last time's weights, for an added lift's pre-fill (addLift's `last`, as the picker passes it). */
  last?: Record<string, LastWeight>;
  /** Today's readiness tier: a held lift (heldLifts) can't be named by a command. */
  tier?: string | null;
  /**
   * The server takes the snapshot's `variant` (app-config `liveVariant`): a set is logged as the
   * variant the snapshot named. Off, as the lift the snapshot named (its exercise, at its weight).
   */
  variants?: boolean;
  /**
   * The session's gym as it is now (its row's equipment; null when there's no row). The safeties gate
   * reads it as the picker does (gateEquipment, #785/#789): a downgrade since Start applies at once,
   * a gone gym fails closed.
   */
  liveEquipment?: EquipmentProfileValue | null;
}

export interface ApplyOutcome {
  draft: GymDraft;
  /** The result to post for each command that has a clientId, in order (re-posts included). */
  posts: { clientId: string; result: LiveResult }[];
  /** The set_done commands applied in this run and still ticked at its end (the toast's sets). */
  ticked: string[];
  /** The skip_lift commands applied in this run and still skipped at its end (the toast's Undo). */
  skipped: string[];
  /** A `finish` was applied in this run: the screen saves the session now (§4). */
  finished: boolean;
}

const applied: LiveResult = { status: 'applied' };
const refused = (refusal: NonNullable<LiveResult['refusal']>): LiveResult => ({ status: 'refused', refusal });

/** Two rows the same as far as a tick is concerned (an undo only reverts an unchanged set). */
export function sameSet(a: DraftSet, b: DraftSet): boolean {
  return (
    a.done === b.done &&
    a.doneAt === b.doneAt &&
    a.reps === b.reps &&
    a.weight === b.weight &&
    a.adjusted === b.adjusted &&
    a.warmup === b.warmup &&
    a.setIndex === b.setIndex &&
    a.step === b.step
  );
}

/** The nearest of `lo` and `hi` to `w`; a tie goes down (never more than was said). */
const nearest = (w: number, lo: number, hi: number | null) => (hi === null || w - lo <= hi - w + 1e-6 ? lo : hi);

/**
 * At most this many loadable totals are tried above the one below (Security on #562): the search
 * walks in steps of two of the plates' common size, so an odd plate set could otherwise cost
 * thousands of platesPerSide calls. Past it, the weight below is used, as before #562's fix.
 */
export const PLATE_SEARCH_MAX = 200;

/**
 * A weight in the lift's own unit snapped to the NEAREST weight the lift can load (a tie goes
 * down): its plates, when the gym has them for it in this unit, else its stepper's grid (5 lb,
 * 2.5 kg). Nearest, not at or below: a 50 kg lift said as "110 lb" (49.9 kg) must stay 50, not drop
 * a plate step (QA 1 on #562).
 */
export function snapToLift(w: number, liftUnit: WeightUnit, plates: ReturnType<PlatesOf>): number {
  if (plates && !plates.unitMismatch) {
    const below = platesPerSide({ total: w, base: plates.base, available: plates.available }).loadable;
    if (below >= w) return below;
    // Every loadable total is the sled plus pairs of plates: a multiple of twice their common unit
    const h = (x: number) => Math.round(x * 100);
    const sizes = plates.available.map(h).filter((x) => x > 0);
    const g = sizes.length > 0 ? sizes.reduce((a, b) => { let x = a, y = b; while (y) [x, y] = [y, x % y]; return x; }) : 0;
    let above: number | null = null;
    for (let t = h(below) + 2 * g, tries = 0; g > 0 && t <= h(MAX_WEIGHT) && above === null && tries < PLATE_SEARCH_MAX; t += 2 * g, tries++) {
      const r = platesPerSide({ total: t / 100, base: plates.base, available: plates.available });
      if (r.exact) above = r.loadable;
    }
    return nearest(w, below, above);
  }
  const step = weightStep(liftUnit);
  const lo = Math.floor(w / step + 1e-9) * step;
  return Math.round(nearest(w, lo, lo + step) * 100) / 100;
}

/**
 * A spoken set's weight for a lift in `liftUnit`: as said in the same unit; from the other unit
 * converted, then snapped to what the lift can load (snapToLift).
 */
export function liftWeight(weight: number, unit: WeightUnit, liftUnit: WeightUnit, plates: ReturnType<PlatesOf>): number {
  if (unit === liftUnit) return weight;
  return snapToLift(liftUnit === 'lb' ? kgToLb(weight) : lbToKg(weight), liftUnit, plates);
}

/** `at`, clamped to between the session's start and now (contract §3). */
export function clampAt(at: string, startedAt: string, now: number): number {
  const start = Date.parse(startedAt);
  const t = Date.parse(at);
  const lo = Number.isFinite(start) ? start : now;
  return Math.min(now, Math.max(lo, Number.isFinite(t) ? t : now));
}

const withLive = (d: GymDraft, live: LiveDraft): GymDraft => ({ ...d, live });

/** A plan slot's plates (an added lift has none: mcp-voice-control.md §6). */
const platesFor = (ctx: ApplyContext, d: GymDraft, key: LiftKey) => (isSlotKey(d, key) ? (ctx.platesOf?.(key) ?? null) : null);

/** The lift the gym day has up now, as the snapshot's `current` names it (its queue's first set). */
export function currentLift(d: GymDraft, held: ReadonlySet<string> = new Set()): LiftKey | null {
  return liveQueue(d, true, held)[0]?.slot ?? null;
}

const heldOf = (d: GymDraft, ctx: ApplyContext) => heldLifts(d, ctx.tier);

/** What one command did: the draft after it, its result, and what an undo of it needs. */
interface Step {
  draft: GymDraft;
  result: LiveResult;
  tick?: LiveTick;
  skip?: LiveSkip;
  add?: LiveAdd;
  finished?: true;
}

/**
 * mcp-voice-control.md §13: a rating for the done working set `expectedSet` names. Effort and tag each
 * replace the set's own value when sent (null clears it; absent keeps it). A stale set is `changed`; a
 * warm-up or an undone set is `invalid`. Nothing else on the set changes.
 */
function applyRateSet(d: GymDraft, c: LiveCommand, ctx: ApplyContext): Step {
  const at = findLiveSet(d, c.expectedSet!, heldOf(d, ctx));
  if (!at) return { draft: d, result: refused('changed') };
  const x = liftOf(d, at.slot);
  const s = x?.sets[at.row];
  if (!x || !s || s.warmup || !s.done) return { draft: d, result: refused('invalid') };
  const { effort: _e, tag: _t, ...base } = s;
  const effort = c.effort === undefined ? s.effort : (c.effort ?? undefined);
  const tag = c.tag === undefined ? s.tag : (c.tag ?? undefined);
  const after: DraftSet = { ...base, ...(effort ? { effort } : {}), ...(tag ? { tag } : {}) };
  return { draft: withLiftSets(d, at.slot, x.sets.map((p, i) => (i === at.row ? after : p))), result: applied };
}

function applySetDone(d: GymDraft, c: LiveCommand, ctx: ApplyContext): Step {
  // A set that took its weight from a `set_weight` the phone refused: refused too (§6), so the phone
  // never logs a weight that was never on the card.
  if (c.weightOf !== undefined && d.live?.results?.[c.weightOf]?.status !== 'applied') return { draft: d, result: refused('changed') };
  const at = findLiveSet(d, c.expectedSet!, heldOf(d, ctx));
  if (!at) return { draft: d, result: refused('changed') };
  const { slot, row } = at;
  // A plan slot's set with no variant of its own is done as the last one used, at its weight: the
  // snapshot named and weighed it that way (asLogged), so the spoken set is logged as heard
  const x = asLogged(d, slot, row, ctx.variants === true);
  const before = x.sets[row];
  if (before.done) return { draft: d, result: refused('already_done') };
  const plates = platesFor(ctx, d, slot);
  // Said as the snapshot showed it (or not said: the server sends the snapshot's own value), the
  // set's shown weight is logged unchanged: converting the rounded value back can lose a plate step
  // (QA 1 on #562). Only a different weight is converted and snapped.
  const shown = setWeight(x, row, plates);
  const echoed = c.unit === x.unit ? c.weight === shown : c.weight === convertWeight(shown, x.unit, c.unit!);
  const weight = echoed ? shown : liftWeight(c.weight!, c.unit!, x.unit, plates);
  if (!Number.isFinite(weight) || weight < 0 || weight > MAX_WEIGHT) return { draft: d, result: refused('invalid') };
  const doneAt = clampAt(c.at, d.startedAt, ctx.now);
  // As a tap: a weight other than the one shown is the set's own (a sheet's change), then the tick
  // keeps what was lifted.
  let sets = weight === shown ? x.sets : withSetWeight(x.sets, row, weight);
  // A plan slot's set logs as the variant the card shows for it (mixed variants, owner feedback
  // 2026-12-16): the last one used, unless the set has its own. The weight said stays as said.
  // Off (an older server): none; asLogged gave the set back as the lift
  const variant = isSlotKey(d, slot) && !before.warmup && ctx.variants === true ? variantOfSet(x as SlotDraft, row) : null;
  sets = tickSet(sets, row, doneAt, weight);
  const tagged = variant && variant !== (x as SlotDraft).exercise ? { variant } : {};
  const after: DraftSet = { ...sets[row], ...tagged, reps: c.reps!, byVoice: true };
  sets = sets.map((s, i) => (i === row ? after : s));
  let next = withLiftSets(d, slot, sets);
  // The next set takes the variant just used, as after a tap
  if (isSlotKey(d, slot) && ctx.variants === true) next = { ...next, exercises: { ...next.exercises, [slot]: carryVariantToNext(next.exercises[slot], ctx.last ?? {}, holdOf(next)) } };
  // The rest starts at `at`, as if tapped then; one already over is skipped. A rest already
  // running that started later (a tap since) stays. After an added lift's set, as the tap path:
  // its "next" is the same lift or the one after, and no slot is named.
  const after_ = isSlotKey(d, slot) ? { afterSlot: slot, afterIndex: slotOrder(next).indexOf(slot) } : undefined;
  const label = after_ ? nextLabelAfter(next, after_.afterSlot, after_.afterIndex) : nextLabelAfterAdded(next, slot);
  // A custom plan lift rests its own time (planRestSeconds), as a tap and Log as planned do (QA 2 on #860)
  const seconds = before.warmup ? warmupRestSeconds(before.step === 2 ? 2 : 1) : planRestSeconds(next, slot);
  const running = next.rest;
  const runningStart = running ? running.endAt - running.durationMs : -Infinity;
  // The rest runs on the rest timer's clock: `at` is placed on it by its distance from now.
  const wall = ctx.wallNow ?? ctx.now;
  const restAt = wall - (ctx.now - doneAt);
  const rest = newRest(restAt, label, seconds, after_);
  const starts = rest.endAt > wall && restAt >= runningStart;
  if (starts) next = { ...next, rest };
  return { draft: next, result: applied, tick: { slot, ref: liveRef(d, slot, row), before, after, ...(starts ? { restEndAt: rest.endAt } : {}) } };
}

/**
 * skip_lift (§5): what Skip does for the current lift, before any set of it is done. The server allows
 * it after warm-ups only; the phone doesn't, as its own Skip (skipForSession) doesn't: a skipped lift
 * saves none of its sets, so a done warm-up would be lost. Once a working set is logged, the phone
 * offers only Wait and Do later.
 */
function applySkip(d: GymDraft, c: LiveCommand, ctx: ApplyContext): Step {
  const key = currentLift(d, heldOf(d, ctx));
  if (key === null || liftExerciseId(d, key) !== c.expectedExercise) return { draft: d, result: refused('changed') };
  const x = liftOf(d, key)!;
  if (x.sets.some((s) => s.done)) return { draft: d, result: refused('changed') };
  if (isSlotKey(d, key)) {
    const next = skipForSession(d, key);
    if (next === d) return { draft: d, result: refused('changed') };
    return { draft: next, result: applied, skip: { slot: key, before: d.exercises[key] } };
  }
  return { draft: skipAddedLift(d, key, true), result: applied, skip: { slot: key } };
}

/**
 * A skip taken back (a voice undo, or the toast's Undo): the lift comes back as it was, only while
 * it's still skipped as the skip left it and isn't in the session again under another entry (re-added
 * by add_lift or on the phone), so an undone skip never makes two entries (QA 3). Null: it can't.
 */
function unskip(d: GymDraft, k: LiveSkip): GymDraft | null {
  if (isSlotKey(d, k.slot)) {
    const now = d.exercises[k.slot];
    if (!k.before || !now.skippedForSession || now.sets.length > 0) return null;
    const pick = k.before.exercise;
    if (pick && (d.added ?? []).some((a) => a.id === pick)) return null;
    return { ...d, exercises: { ...d.exercises, [k.slot]: k.before } };
  }
  const a = d.added?.find((x) => x.id === k.slot);
  if (!a?.skipped || a.sets.some((s) => s.done)) return null;
  return skipAddedLift(d, k.slot, false);
}

/**
 * set_weight (§6): the current lift's undone working sets take the weight, as editing the weight on
 * its card would, converted and snapped to the lift's own steps and plates. Warm-ups keep theirs.
 */
function applySetWeight(d: GymDraft, c: LiveCommand, ctx: ApplyContext): Step {
  const key = currentLift(d, heldOf(d, ctx));
  if (key === null || liftExerciseId(d, key) !== c.expectedExercise) return { draft: d, result: refused('changed') };
  const x = liftOf(d, key)!;
  const raw = c.unit === x.unit ? c.weight! : x.unit === 'lb' ? kgToLb(c.weight!) : lbToKg(c.weight!);
  if (!Number.isFinite(raw) || raw < 0 || raw > MAX_WEIGHT) return { draft: d, result: refused('invalid') };
  const weight = snapToLift(raw, x.unit, platesFor(ctx, d, key));
  if (!Number.isFinite(weight) || weight < 0 || weight > MAX_WEIGHT) return { draft: d, result: refused('invalid') };
  // The lift's Weight moves too, as typing it on the card would, so the card and its sets agree (QA 1
  // and the PM on #792). Each warm-up keeps the weight it showed (pinned as its own: its suggestion
  // follows the lift's weight otherwise), and done sets never change.
  const plates = platesFor(ctx, d, key);
  let sets = x.sets;
  x.sets.forEach((s, i) => {
    if (s.done) return;
    sets = withSetWeight(sets, i, s.warmup ? setWeight(x, i, plates) : weight);
  });
  const moved = { weightText: formatWeight(weight), sets };
  const next = isSlotKey(d, key)
    ? { ...d, exercises: { ...d.exercises, [key]: { ...d.exercises[key], ...moved } } }
    : updateAdded(d, key, (a) => ({ ...a, ...moved }));
  const done = x.sets.filter((s) => s.done).length;
  return { draft: withLive(next, { ...next.live, weights: { ...next.live?.weights, [key]: { clientId: c.clientId, done } } }), result: applied };
}

/**
 * add_lift (§7): what "Add a lift" does with that id. Refused (`changed`) when the phone's own checks
 * refuse it: "Add a lift" off here, a plan slot id, an id outside the catalogue, one already in the
 * session, a ninth added lift; and, as defence in depth behind the server, any lift behind the rack
 * safeties question or a tier note, both of which only the picker asks. A lift this gym's equipment
 * can't do is added "not set up", as a kept one is on the phone: skipped unless the user does it anyway.
 */
function applyAddLift(d: GymDraft, c: LiveCommand, ctx: ApplyContext): Step {
  const id = c.addExercise!;
  const no = { draft: d, result: refused('changed') };
  if (!ctx.canAddLift) return no;
  if ((SLOTS as readonly string[]).includes(id) || isSlotKey(d, id) || !isCatalogLift(id) || inSessionIds(d).has(id) || (d.added?.length ?? 0) >= MAX_ADDED_LIFTS) return no;
  if (safetiesGated(gateEquipment(d.equipment, d.gymClientId, ctx.liveEquipment ?? null), id) || liftInfo(id)?.tierNote) return no;
  const next = addLift(d, id, { last: ctx.last, notSetUp: !canDo(d.equipment, id) });
  if (next === d) return no;
  return { draft: next, result: applied, add: { id } };
}

function applyUndo(d: GymDraft, c: LiveCommand): Step {
  const live = d.live ?? {};
  const id = c.undoes!;
  const k = live.skips?.[id];
  if (k) {
    if (k.undone) return { draft: d, result: applied };
    const next = unskip(d, k);
    if (!next) return { draft: d, result: refused('changed') };
    return { draft: withLive(next, { ...live, skips: { ...live.skips, [id]: { ...k, undone: true } } }), result: applied };
  }
  const a = live.adds?.[id];
  if (a) {
    if (a.undone) return { draft: d, result: applied };
    const lift = d.added?.find((x) => x.id === a.id);
    // Removed only before any set of it is ticked, as its ⋯ menu (removeAddedLift)
    const next = lift ? removeAddedLift(d, a.id) : d;
    if (!lift || next === d) return { draft: d, result: refused('changed') };
    return { draft: withLive(next, { ...live, adds: { ...live.adds, [id]: { ...a, undone: true } } }), result: applied };
  }
  const t = live.ticks?.[id];
  if (!t) return { draft: d, result: refused('changed') };
  const at = findLiveSet(d, t.ref);
  const rowNow = at ? liftOf(d, at.slot)!.sets[at.row] : undefined;
  // Already unticked on the phone (the toast's Undo): nothing left to do while it's still as it was
  // then; ticked again since, it changed.
  if (t.undone) return { draft: d, result: at && at.slot === t.slot && sameSet(rowNow!, t.before) ? applied : refused('changed') };
  if (!at || at.slot !== t.slot || !sameSet(rowNow!, t.after)) return { draft: d, result: refused('changed') };
  const sets = liftOf(d, at.slot)!.sets.map((s, i) => (i === at.row ? t.before : s));
  const next = withLiftSets(d, at.slot, sets);
  return { draft: withLive(next, { ...live, ticks: { ...live.ticks, [id]: { ...t, undone: true } } }), result: applied };
}

/**
 * The undone working sets of the lifts a voice skip took out and nothing has brought back: every
 * applied, not-undone skip in `live.skips`. A plan slot's skip empties it (skipForSession), so its
 * sets are the ones it had then (`before`); a skipped added lift keeps its own. setsLeft counts
 * neither (a skipped lift isn't done today), so a voice finish counts them here: "skip everything,
 * then end" is the early end the phone keeps for itself. A skip made on the phone isn't in
 * `live.skips`, and ends as today; a slot that is back in the session another way counts as usual.
 */
export function voiceSkippedLeft(d: GymDraft): number {
  let n = 0;
  for (const k of Object.values(d.live?.skips ?? {})) {
    if (k.undone) continue;
    // A slot brought back on the phone another way (a swap re-pick, a gym change) isn't skipped any
    // more: its sets now count in setsLeft, so its old ones stop counting here (Security on #792; the
    // server does the same, #799). A skipped added lift stays skipped until undone.
    if (isSlotKey(d, k.slot) && !d.exercises[k.slot].skippedForSession) continue;
    const sets = isSlotKey(d, k.slot) ? (k.before?.sets ?? []) : (d.added?.find((a) => a.id === k.slot)?.sets ?? []);
    n += sets.filter((s) => !s.done && !s.warmup).length;
  }
  return n;
}

/** One command: its result, and the draft after it. Never throws. */
function applyOne(d: GymDraft, raw: unknown, ctx: ApplyContext): Step {
  try {
    // After a finish, the session is closed: nothing more is applied (§4)
    if (d.live?.finished) return { draft: d, result: refused('session_closed') };
    const parsed = LiveCommand.safeParse(raw);
    if (!parsed.success) return { draft: d, result: refused('invalid') };
    const c = parsed.data;
    if (c.sessionClientId !== d.clientId) return { draft: d, result: refused('not_this_session') };
    switch (c.kind) {
      case 'set_done':
        return applySetDone(d, c, ctx);
      case 'rate_set':
        return applyRateSet(d, c, ctx);
      case 'undo':
        return applyUndo(d, c);
      case 'skip_lift':
        return applySkip(d, c, ctx);
      case 'set_weight':
        return applySetWeight(d, c, ctx);
      case 'add_lift':
        return applyAddLift(d, c, ctx);
      case 'finish':
        // Ending early stays on the phone (Security and the PM on #778): never with a set left, a
        // lift voice skipped included (QA 3 and Security on #792: skip each lift, then end)
        if (setsLeft(d) > 0 || voiceSkippedLeft(d) > 0) return { draft: d, result: refused('changed') };
        return { draft: d, result: applied, finished: true };
      case 'do_later': {
        // What the gym day's Do later does, for the lift voice is on: the queue's first, which the
        // server named (QA 2 on #812). A plan slot: an added lift has no Do later, so there it
        // changes nothing.
        const key = currentLift(d, heldOf(d, ctx));
        const at = clampAt(c.at, d.startedAt, ctx.now);
        return { draft: key !== null && isSlotKey(d, key) ? doLater(d, key, at) : d, result: applied };
      }
    }
  } catch {
    // fall through
  }
  return { draft: d, result: refused('invalid') };
}

/** The commands, in order, applied to `d` (see the top of this file). */
export function applyLiveCommands(d: GymDraft, commands: readonly unknown[], ctx: ApplyContext): ApplyOutcome {
  let draft = d;
  const posts: ApplyOutcome['posts'] = [];
  const ticked: string[] = [];
  const skipped: string[] = [];
  let finished = false;
  for (const raw of commands) {
    const id = ClientId.safeParse((raw as { clientId?: unknown } | null)?.clientId);
    // Without a clientId there's nothing to answer it by: it's left, and the server purges it.
    if (!id.success) continue;
    const clientId = id.data;
    const known = draft.live?.results?.[clientId];
    if (known) {
      posts.push({ clientId, result: known });
      continue;
    }
    const out = applyOne(draft, raw, ctx);
    const live = out.draft.live ?? {};
    draft = withLive(out.draft, {
      ...live,
      results: { ...live.results, [clientId]: out.result },
      ...(out.tick ? { ticks: { ...live.ticks, [clientId]: out.tick } } : {}),
      ...(out.skip ? { skips: { ...live.skips, [clientId]: out.skip } } : {}),
      ...(out.add ? { adds: { ...live.adds, [clientId]: out.add } } : {}),
      ...(out.finished ? { finished: true as const } : {}),
    });
    posts.push({ clientId, result: out.result });
    if (out.tick) ticked.push(clientId);
    if (out.skip) skipped.push(clientId);
    if (out.finished) finished = true;
  }
  const stillTicked = ticked.filter((id) => !draft.live?.ticks?.[id]?.undone);
  const stillSkipped = skipped.filter((id) => !draft.live?.skips?.[id]?.undone);
  return { draft, posts, ticked: stillTicked, skipped: stillSkipped, finished };
}

/**
 * The toast's Undo (contract §4): the sets those commands ticked are unticked on the phone, each only
 * while unchanged since. The commands stay applied; the next publish shows the sets as to do again.
 * A rest one of them started, still running as it was (no tap or +30 s since), ends too (QA 1 on #562).
 */
export function undoVoiceTicks(d: GymDraft, commandIds: readonly string[]): GymDraft {
  let draft = d;
  for (const id of commandIds) {
    const t = draft.live?.ticks?.[id];
    if (!t || t.undone) continue;
    const at = findLiveSet(draft, t.ref);
    if (!at || at.slot !== t.slot || !sameSet(liftOf(draft, at.slot)!.sets[at.row], t.after)) continue;
    const sets = liftOf(draft, at.slot)!.sets.map((s, i) => (i === at.row ? t.before : s));
    draft = withLive(withLiftSets(draft, at.slot, sets), { ...draft.live, ticks: { ...draft.live?.ticks, [id]: { ...t, undone: true } } });
    if (t.restEndAt !== undefined && draft.rest?.endAt === t.restEndAt) draft = { ...draft, rest: null };
  }
  return draft;
}

/**
 * The skip toast's Undo (mcp-voice-control.md §5, the one-tap undo): each lift those commands skipped
 * comes back, under the same rule as a voice undo (unskip). The commands stay applied.
 */
export function undoVoiceSkips(d: GymDraft, commandIds: readonly string[]): GymDraft {
  let draft = d;
  for (const id of commandIds) {
    const k = draft.live?.skips?.[id];
    if (!k || k.undone) continue;
    const next = unskip(draft, k);
    if (!next) continue;
    draft = withLive(next, { ...next.live, skips: { ...next.live?.skips, [id]: { ...k, undone: true } } });
  }
  return draft;
}

/** Whether the lift's card says "Changed by Claude": a voice weight change, until its next set is ticked (§6). */
export function changedByVoice(d: GymDraft, key: LiftKey): boolean {
  const w = d.live?.weights?.[key];
  if (!w || d.live?.results?.[w.clientId]?.status !== 'applied') return false;
  const x = liftOf(d, key);
  return x !== null && x.sets.filter((s) => s.done).length === w.done;
}
