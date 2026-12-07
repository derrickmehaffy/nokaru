/**
 * Applying the connector's commands to the open draft (docs/contracts/mcp-live-gym.md §4). Pure:
 * the draft in, the draft out, plus the result to post for each command.
 *
 * Every command is untrusted. Each is checked with the shared schema (its shape and bounds), then
 * against the draft (the open session's, a set that exists and is still to do), and applied through
 * the same draft functions as a tap: withSetWeight for a weight of its own (#509), tickSet, and
 * doLater. One that doesn't fit is refused with a code; a bad one never throws out of here and
 * never stops the others.
 *
 * A command already handled (its result is in the draft) is never applied again: a re-poll after a
 * lost POST posts the same result once more and changes nothing.
 */
import { ClientId, LiveCommand, kgToLb, lbToKg, type WeightUnit } from '@nokaru/shared';

import { activeSlot, doLater, nextLabelAfter, setWeight, slotOrder, tickSet, withSetWeight, type DraftSet, type GymDraft, type LiveDraft, type LiveResult, type LiveTick } from '../draft';
import type { SlotId } from '../library';
import { MAX_WEIGHT, weightStep } from '../plan';
import { platesPerSide } from '../plates';
import { newRest } from '../timer';
import { warmupRestSeconds } from '../warmup';
import { convertWeight, findLiveSet, liveRef, type PlatesOf } from './snapshot';

export interface ApplyContext {
  /** The app clock now: doneAt is never later. */
  now: number;
  /** Date.now(), the rest timer's clock (timer.ts); defaults to `now`. */
  wallNow?: number;
  platesOf?: PlatesOf;
}

export interface ApplyOutcome {
  draft: GymDraft;
  /** The result to post for each command that has a clientId, in order (re-posts included). */
  posts: { clientId: string; result: LiveResult }[];
  /** The set_done commands applied in this run and still ticked at its end (the toast's sets). */
  ticked: string[];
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
 * A spoken weight for a lift in `liftUnit`: as said in the same unit; from the other unit converted,
 * then snapped to the NEAREST weight the lift can load (a tie goes down): its plates, when the gym
 * has them for it in this unit, else its stepper's grid (5 lb, 2.5 kg). Nearest, not at or below:
 * a 50 kg lift said as "110 lb" (49.9 kg) must stay 50, not drop a plate step (QA 1 on #562).
 */
export function liftWeight(weight: number, unit: WeightUnit, liftUnit: WeightUnit, plates: ReturnType<PlatesOf>): number {
  if (unit === liftUnit) return weight;
  const w = liftUnit === 'lb' ? kgToLb(weight) : lbToKg(weight);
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

/** `at`, clamped to between the session's start and now (contract §3). */
export function clampAt(at: string, startedAt: string, now: number): number {
  const start = Date.parse(startedAt);
  const t = Date.parse(at);
  const lo = Number.isFinite(start) ? start : now;
  return Math.min(now, Math.max(lo, Number.isFinite(t) ? t : now));
}

const withLive = (d: GymDraft, live: LiveDraft): GymDraft => ({ ...d, live });

function patchSets(d: GymDraft, slot: SlotId, sets: DraftSet[]): GymDraft {
  return { ...d, exercises: { ...d.exercises, [slot]: { ...d.exercises[slot], sets } } };
}

function applySetDone(d: GymDraft, c: LiveCommand, ctx: ApplyContext): { draft: GymDraft; result: LiveResult; tick?: LiveTick } {
  const at = findLiveSet(d, c.expectedSet!);
  if (!at) return { draft: d, result: refused('changed') };
  const { slot, row } = at;
  const x = d.exercises[slot];
  const before = x.sets[row];
  if (before.done) return { draft: d, result: refused('already_done') };
  const plates = ctx.platesOf?.(slot) ?? null;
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
  sets = tickSet(sets, row, doneAt, weight);
  const after: DraftSet = { ...sets[row], reps: c.reps!, byVoice: true };
  sets = sets.map((s, i) => (i === row ? after : s));
  let next = patchSets(d, slot, sets);
  // The rest starts at `at`, as if tapped then; one already over is skipped. A rest already
  // running that started later (a tap since) stays.
  const after_ = { afterSlot: slot, afterIndex: slotOrder(next).indexOf(slot) };
  const seconds = before.warmup ? warmupRestSeconds(before.step === 2 ? 2 : 1) : undefined;
  const running = next.rest;
  const runningStart = running ? running.endAt - running.durationMs : -Infinity;
  // The rest runs on the rest timer's clock: `at` is placed on it by its distance from now.
  const wall = ctx.wallNow ?? ctx.now;
  const restAt = wall - (ctx.now - doneAt);
  const rest = newRest(restAt, nextLabelAfter(next, slot, after_.afterIndex), seconds, after_);
  const starts = rest.endAt > wall && restAt >= runningStart;
  if (starts) next = { ...next, rest };
  return { draft: next, result: applied, tick: { slot, ref: liveRef(d, slot, row), before, after, ...(starts ? { restEndAt: rest.endAt } : {}) } };
}

function applyUndo(d: GymDraft, c: LiveCommand): { draft: GymDraft; result: LiveResult } {
  const ticks = d.live?.ticks ?? {};
  const t = ticks[c.undoes!];
  if (!t) return { draft: d, result: refused('changed') };
  const at = findLiveSet(d, t.ref);
  // Already unticked on the phone (the toast's Undo): nothing left to do while it's still as it was
  // then; ticked again since, it changed.
  if (t.undone) return { draft: d, result: at && at.slot === t.slot && sameSet(d.exercises[at.slot].sets[at.row], t.before) ? applied : refused('changed') };
  if (!at || at.slot !== t.slot || !sameSet(d.exercises[at.slot].sets[at.row], t.after)) return { draft: d, result: refused('changed') };
  const sets = d.exercises[at.slot].sets.map((s, i) => (i === at.row ? t.before : s));
  const next = patchSets(d, at.slot, sets);
  return { draft: withLive(next, { ...d.live, ticks: { ...ticks, [c.undoes!]: { ...t, undone: true } } }), result: applied };
}

/** One command: its result, and the draft after it. Never throws. */
function applyOne(d: GymDraft, raw: unknown, ctx: ApplyContext): { draft: GymDraft; result: LiveResult; tick?: LiveTick } {
  try {
    const parsed = LiveCommand.safeParse(raw);
    if (!parsed.success) return { draft: d, result: refused('invalid') };
    const c = parsed.data;
    if (c.sessionClientId !== d.clientId) return { draft: d, result: refused('not_this_session') };
    if (c.kind === 'set_done') return applySetDone(d, c, ctx);
    if (c.kind === 'undo') return applyUndo(d, c);
    // do_later: what the gym day's Do later does, for the lift that's current now.
    const slot = activeSlot(d);
    return { draft: slot ? doLater(d, slot) : d, result: applied };
  } catch {
    return { draft: d, result: refused('invalid') };
  }
}

/** The commands, in order, applied to `d` (see the top of this file). */
export function applyLiveCommands(d: GymDraft, commands: readonly unknown[], ctx: ApplyContext): ApplyOutcome {
  let draft = d;
  const posts: ApplyOutcome['posts'] = [];
  const ticked: string[] = [];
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
    });
    posts.push({ clientId, result: out.result });
    if (out.tick) ticked.push(clientId);
  }
  const stillTicked = ticked.filter((id) => !draft.live?.ticks?.[id]?.undone);
  return { draft, posts, ticked: stillTicked };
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
    if (!at || at.slot !== t.slot || !sameSet(draft.exercises[at.slot].sets[at.row], t.after)) continue;
    const sets = draft.exercises[at.slot].sets.map((s, i) => (i === at.row ? t.before : s));
    draft = withLive(patchSets(draft, at.slot, sets), { ...draft.live, ticks: { ...draft.live?.ticks, [id]: { ...t, undone: true } } });
    if (t.restEndAt !== undefined && draft.rest?.endAt === t.restEndAt) draft = { ...draft, rest: null };
  }
  return draft;
}
