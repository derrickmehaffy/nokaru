/**
 * "Log as planned": the action on the gym's "Rest done" notification (docs/reference/gym-extras.md
 * §3, B). One press ticks the set the gym day would offer next, with its planned reps and weight,
 * exactly as a tap does, and starts the next rest. Security's conditions (2026-12-04) are binding:
 *
 * - **The binding.** Each time "Rest done" is scheduled with the action, a random 128-bit nonce is
 *   made. The notification's `data` is only `{ draftClientId, setKey, nonce }`. The set's expected
 *   values (weight, reps, the lift, the rest) are kept device-only under REST_ACTION_KEY, beside the
 *   draft and cleared with it: never in the notification (other apps with notification access can
 *   read its extras), never synced.
 * - **The lock screen:** see below LOG_PLANNED_ACTION (no unlock is enforced; PRIVATE hides it).
 * - **Single use.** The nonce is consumed by a press, and replaced or cleared whenever the rest is
 *   rescheduled (+30 s, −15 s, a rename), skipped, cancelled or ended, and with the draft (finish,
 *   discard, an account wipe): every call to setRestNotification clears it first.
 * - **The checks** (logPlannedTick): signed in, the draft, its clientId, this account, the nonce, the set still
 *   there and undone, its planned weight and reps unchanged, and not stale (more than the rest's
 *   length plus 10 minutes after its scheduled end). Anything else does nothing, silently.
 *
 * This file is pure apart from the kv binding; the effects (save, reschedule, dismiss) are in
 * restActionHandler.ts, the background task in restActionTask.ts.
 */
import * as Crypto from 'expo-crypto';
import { planRestSeconds } from './planDraft';
import { groupRestSec } from './supersets';
import Storage from 'expo-sqlite/kv-store';

import {
  activeSlot,
  nextLabelAfter,
  nextSlotAfter,
  possibleSlots,
  REST_ACTION_KEY,
  setWeight,
  slotOrder,
  tickSet,
  workingSetLeft,
  type DraftSet,
  type GymDraft,
  type NotifTick,
  type RestState,
} from './draft';
import type { SlotId } from './library';
import { clampAt, sameSet } from './live/apply';
import type { PlatesOf } from './live/snapshot';
import { nextUndoneSet } from './reveal';
import { newRest } from './timer';
import { warmupRestSeconds } from './warmup';

/** The "Rest done" notification's category: the only notification that carries the action. */
export const REST_DONE_CATEGORY = 'gym-rest-done';
/** The action's identifier. */
export const LOG_PLANNED_ACTION = 'log-planned';
/*
 * The lock screen (PM's decision, 2026-12-04, Security's acceptable case): no unlock is asked for.
 * expo-notifications 58 has no Android "authentication required" for an action (its
 * isAuthenticationRequired is iOS-only), so none is set. What hides the button on a secure lock
 * screen is the notification's visibility: "Rest done" sets none, so Android's default PRIVATE
 * shows the redacted version there, without actions. With full lock-screen content turned on by the
 * user, the button shows and works while locked: it can only tick the planned set, it's undoable,
 * and the toast says so.
 */
/**
 * The fallback (off): the action opens the app, and the same handler runs on the response there.
 * It never ticks on the opening alone (a plain tap on the notification is not the action).
 */
export const LOG_PLANNED_OPENS_APP = false;
/** A press is refused once it's this long past the rest's scheduled end plus the rest's own length. */
export const STALE_GRACE_MS = 10 * 60_000;

/** The kv key the account guard records the signed-in account under (auth/accountGuard.ts USER_ID_KEY). */
export const ACCOUNT_KEY = 'auth.userId';
/**
 * The SecureStore key of the session token (api/client.ts AUTH_TOKEN_KEY): present only while
 * someone is signed in (every sign-out deletes it, auth/state.ts clearLocalSession).
 */
export const TOKEN_KEY = 'auth.token';

/** What the notification carries: ids only, never a weight or reps. */
export interface RestActionData {
  draftClientId: string;
  setKey: string;
  nonce: string;
}

/** The set the action would tick, and its expected values, as planned when the rest was scheduled. */
export interface RestActionPlan {
  draftClientId: string;
  /** The account the draft belongs to (auth.userId then). */
  account: string;
  setKey: string;
  slot: SlotId;
  /** The slot's exercise then (a swap since changes the set). */
  exercise: string;
  unit: string;
  /** The lift's weight field then: a warm-up's default follows it. */
  lift: string;
  /** The set's weight as its row showed it (plates included): what the tick logs. */
  weight: number;
  reps: number;
  /** The rest's planned length. */
  restSeconds: number;
}

/** The pending binding, device-only (REST_ACTION_KEY). */
export interface PendingRestAction extends RestActionPlan {
  nonce: string;
  /** The rest's end the notification was scheduled for. */
  scheduledEnd: number;
}

// --- the set to tick ------------------------------------------------------------------------------

/** A set's key in its lift: `w1`/`w2` for a warm-up (its step), `s{n}` for working set n. */
export function setKeyOf(slot: SlotId, s: Pick<DraftSet, 'warmup' | 'step' | 'setIndex'>): string {
  return `${slot}:${s.warmup ? `w${s.step === 2 ? 2 : 1}` : `s${s.setIndex}`}`;
}

/** The row `setKey` names in its lift, when exactly one row has it; else null. */
export function findSetByKey(d: GymDraft, setKey: string): { slot: SlotId; row: number } | null {
  const slot = setKey.slice(0, setKey.lastIndexOf(':')) as SlotId;
  const x = d.exercises[slot];
  if (!x || !Array.isArray(x.sets)) return null;
  const rows = x.sets.flatMap((s, i) => (setKeyOf(slot, s) === setKey ? [i] : []));
  return rows.length === 1 ? { slot, row: rows[0] } : null;
}

/**
 * The set the gym day offers next once `rest` ends, by its own functions: the card the rest bar's
 * "Next" names (nextSlotAfter, as endRest opens it; activeSlot for a rest stored without its slot),
 * and in it the first set not done (warm-ups first, as the card shows them). A lift whose working
 * sets are all done offers nothing, whatever its warm-ups (#620: they never hold a lift).
 */
export function plannedNextSet(d: GymDraft, rest: RestState | null): { slot: SlotId; row: number } | null {
  const slot = rest?.afterSlot ? nextSlotAfter(d, rest.afterSlot, rest.afterIndex) : activeSlot(d);
  if (!slot || !possibleSlots(d).includes(slot)) return null;
  const sets = d.exercises[slot].sets;
  const row = workingSetLeft(sets) ? nextUndoneSet(sets, -1) : null;
  return row === null ? null : { slot, row };
}

/** The signed-in account as the account guard recorded it, or null. */
export function currentAccount(): string | null {
  try {
    const v = Storage.getItemSync(ACCOUNT_KEY);
    return typeof v === 'string' && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * What "Log as planned" would tick after `rest`, or null when nothing can be offered (no set left,
 * no account, a set the key can't name alone). `platesOf` is the gym day's plate setup; without it
 * (the background), a warm-up whose weight follows the plates isn't offered: its weight can't be
 * worked out as the row shows it.
 */
export function restActionPlan(d: GymDraft, rest: RestState, platesOf?: PlatesOf): RestActionPlan | null {
  const account = currentAccount();
  const at = plannedNextSet(d, rest);
  if (!account || !at) return null;
  const x = d.exercises[at.slot];
  const s = x.sets[at.row];
  if (s.done) return null;
  const setKey = setKeyOf(at.slot, s);
  if (findSetByKey(d, setKey)?.row !== at.row) return null;
  if (s.warmup && s.weight === undefined && !platesOf) return null;
  const weight = setWeight(x, at.row, platesOf?.(at.slot) ?? null);
  if (!Number.isFinite(weight) || !Number.isFinite(s.reps)) return null;
  return {
    draftClientId: d.clientId,
    account,
    setKey,
    slot: at.slot,
    exercise: x.exercise ?? at.slot,
    unit: x.unit,
    lift: x.weightText,
    weight,
    reps: s.reps,
    restSeconds: Math.round(rest.durationMs / 1000),
  };
}

// --- the binding (kv) -----------------------------------------------------------------------------

/** 128 random bits from the platform's secure source (expo-crypto), as hex; null without one. */
export function newNonce(): string | null {
  try {
    const bytes = Crypto.getRandomBytes(16);
    if (!bytes || bytes.length !== 16) return null;
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The pending binding, or null (none, or not well formed). */
export function readRestAction(): PendingRestAction | null {
  try {
    const raw = Storage.getItemSync(REST_ACTION_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v !== 'object' || v === null) return null;
    const strings = ['nonce', 'draftClientId', 'account', 'setKey', 'slot', 'exercise', 'unit'] as const;
    const numbers = ['weight', 'reps', 'restSeconds', 'scheduledEnd'] as const;
    if (!strings.every((k) => isStr(v[k])) || !numbers.every((k) => isNum(v[k])) || typeof v.lift !== 'string') return null;
    return v as unknown as PendingRestAction;
  } catch {
    return null;
  }
}

/** No pending action: a press of any notification already out does nothing from now on. */
export function clearRestAction(): void {
  try {
    Storage.removeItemSync(REST_ACTION_KEY);
  } catch {
    // ignore
  }
}

/**
 * Arm the action for a notification scheduled for `scheduledEnd`: a new nonce replaces any other.
 * Returns the notification's data, or null when it can't be armed (no secure random, no storage):
 * the notification then goes out without the action.
 */
export function armRestAction(plan: RestActionPlan, scheduledEnd: number): RestActionData | null {
  const nonce = newNonce();
  if (!nonce) return null;
  const pending: PendingRestAction = { ...plan, nonce, scheduledEnd };
  try {
    Storage.setItemSync(REST_ACTION_KEY, JSON.stringify(pending));
  } catch {
    return null;
  }
  return { draftClientId: plan.draftClientId, setKey: plan.setKey, nonce };
}

// --- the response ---------------------------------------------------------------------------------

export interface ParsedResponse {
  category: string | null;
  action: string | null;
  /** The notification's id, to dismiss it. */
  identifier: string | null;
  data: RestActionData | null;
}

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * A notification response as the listener or the background task gives it (the task's content has
 * `dataString`, a JSON string, where the listener's has `data`). Never throws.
 */
export function parseResponse(raw: unknown): ParsedResponse | null {
  try {
    const r = obj(raw);
    const request = obj(obj(r?.notification)?.request);
    const content = obj(request?.content);
    if (!r || !content) return null;
    let data = obj(content.data);
    if (!data && typeof content.dataString === 'string') data = obj(JSON.parse(content.dataString));
    const d = data && isStr(data.draftClientId) && isStr(data.setKey) && isStr(data.nonce) ? { draftClientId: data.draftClientId, setKey: data.setKey, nonce: data.nonce } : null;
    return {
      category: typeof content.categoryIdentifier === 'string' ? content.categoryIdentifier : null,
      action: typeof r.actionIdentifier === 'string' ? r.actionIdentifier : null,
      identifier: typeof request?.identifier === 'string' ? request.identifier : null,
      data: d,
    };
  } catch {
    return null;
  }
}

/** Exactly our category and our action: everything else is left alone. */
export const isLogPlanned = (r: ParsedResponse | null): r is ParsedResponse => r !== null && r.category === REST_DONE_CATEGORY && r.action === LOG_PLANNED_ACTION;

export interface TickContext {
  /** The app clock (doneAt), as a tap's. */
  now: number;
  /** Date.now(), the rest timer's clock. */
  wallNow: number;
  /** The account recorded on this device now (auth.userId; kept through a sign-out). */
  account: string | null;
  /** Someone is signed in now (the session token exists). A signed-out phone never ticks. */
  signedIn: boolean;
}

/**
 * The draft after a press, or null when it must do nothing (see the top of this file). Pure. The tick
 * is a tap's: tickSet at the planned weight, `doneAt` now (clamped to the session's start), and the
 * next rest started as toggleSet starts it (a warm-up's shorter rest included). The row is marked
 * `fromNotification` (device-only), and the tick is kept for the gym day's toast and its Undo.
 */
export function logPlannedTick(d: GymDraft | null, p: PendingRestAction | null, data: RestActionData | null, ctx: TickContext): GymDraft | null {
  if (!d || !p || !data) return null;
  if (data.nonce !== p.nonce) return null;
  if (data.draftClientId !== p.draftClientId || d.clientId !== p.draftClientId) return null;
  if (data.setKey !== p.setKey) return null;
  if (!ctx.signedIn) return null;
  if (!ctx.account || ctx.account !== p.account) return null;
  if (!(ctx.wallNow <= p.scheduledEnd + p.restSeconds * 1000 + STALE_GRACE_MS)) return null;
  const at = findSetByKey(d, p.setKey);
  if (!at || at.slot !== p.slot || !possibleSlots(d).includes(at.slot)) return null;
  const x = d.exercises[at.slot];
  const before = x.sets[at.row];
  if (before.done) return null;
  if ((x.exercise ?? at.slot) !== p.exercise || x.unit !== p.unit || before.reps !== p.reps) return null;
  // The weight as planned: a set's own weight (or a working set's, the lift's) must be the one
  // stored; a warm-up that follows the lift's weight, the same lift's weight (its plates are the
  // gym's, unchanged in a session).
  const follows = before.warmup && before.weight === undefined;
  if (follows ? x.weightText !== p.lift : setWeight(x, at.row, null) !== p.weight) return null;

  // As live apply clamps a voice set's `at`: between the session's start and now.
  const doneAt = clampAt(new Date(ctx.now).toISOString(), d.startedAt, ctx.now);
  let sets = tickSet(x.sets, at.row, doneAt, p.weight);
  const after: DraftSet = { ...sets[at.row], fromNotification: true };
  sets = sets.map((s, i) => (i === at.row ? after : s));
  let next: GymDraft = { ...d, exercises: { ...d.exercises, [at.slot]: { ...x, sets } } };
  const afterRest = { afterSlot: at.slot, afterIndex: slotOrder(next).indexOf(at.slot) };
  // A superset's working set: the group's rest; none between (0 s) starts no rest (supersets.md §2)
  const grouped = before.warmup ? undefined : groupRestSec(next, at.slot);
  const seconds = before.warmup ? warmupRestSeconds(before.step === 2 ? 2 : 1) : (grouped ?? planRestSeconds(next, at.slot));
  const rest = grouped === 0 ? null : newRest(ctx.wallNow, nextLabelAfter(next, at.slot, afterRest.afterIndex), seconds, afterRest);
  const tick: NotifTick = { id: p.nonce, slot: at.slot, setKey: p.setKey, before, after, ...(rest ? { restEndAt: rest.endAt } : {}) };
  next = { ...next, rest, notif: { seq: (d.notif?.seq ?? 0) + 1, ticks: [...(d.notif?.ticks ?? []), tick].slice(-60) } };
  return next;
}

// --- the open gym day -----------------------------------------------------------------------------

const tickedListeners = new Set<(d: GymDraft) => void>();

/** A press ticked a set (the draft is already saved): the open gym day adopts it. Returns unsubscribe. */
export function onRestActionTicked(listener: (d: GymDraft) => void): () => void {
  tickedListeners.add(listener);
  return () => void tickedListeners.delete(listener);
}

export function emitRestActionTicked(d: GymDraft): void {
  for (const l of [...tickedListeners]) {
    try {
      l(d);
    } catch {
      // a listener never stops the others
    }
  }
}

/**
 * The stored draft when a press ticked a set since `mem` was read (same session, its notification
 * count ahead), else null: the gym day takes it over, so its next save doesn't write over the tick.
 */
export function adoptStoredTicks(mem: GymDraft, stored: GymDraft | null): GymDraft | null {
  if (!stored || stored.clientId !== mem.clientId) return null;
  return (stored.notif?.seq ?? 0) > (mem.notif?.seq ?? 0) ? stored : null;
}

const rowOf = (d: GymDraft, t: NotifTick) => {
  const at = findSetByKey(d, t.setKey);
  return at && at.slot === t.slot ? at : null;
};

/** The ticks the toast hasn't told of yet, still as they were ticked (an edit since is the user's). */
export function unshownNotifTicks(d: GymDraft): string[] {
  return (d.notif?.ticks ?? [])
    .filter((t) => !t.shown && !t.undone)
    .filter((t) => {
      const at = rowOf(d, t);
      return at !== null && sameSet(d.exercises[at.slot].sets[at.row], t.after);
    })
    .map((t) => t.id);
}

/** The toast has told of `ids`. */
export function markNotifTicksShown(d: GymDraft, ids: readonly string[]): GymDraft {
  if (!d.notif || ids.length === 0) return d;
  const want = new Set(ids);
  const stale = d.notif.ticks.filter((t) => !t.shown && !t.undone && !want.has(t.id)).map((t) => t.id);
  const done = new Set([...ids, ...stale]);
  return { ...d, notif: { ...d.notif, ticks: d.notif.ticks.map((t) => (done.has(t.id) && !t.shown ? { ...t, shown: true as const } : t)) } };
}

/**
 * The toast's Undo, as the voice toast's (live/apply.ts undoVoiceTicks): each set goes back to how
 * it was, only while unchanged since; a rest one of them started, still running as it was, ends too.
 */
export function undoNotifTicks(d: GymDraft, ids: readonly string[]): GymDraft {
  let draft = d;
  for (const id of ids) {
    const t = draft.notif?.ticks.find((x) => x.id === id);
    if (!t || t.undone) continue;
    const at = rowOf(draft, t);
    if (!at || !sameSet(draft.exercises[at.slot].sets[at.row], t.after)) continue;
    const x = draft.exercises[at.slot];
    const sets = x.sets.map((s, i) => (i === at.row ? t.before : s));
    draft = {
      ...draft,
      exercises: { ...draft.exercises, [at.slot]: { ...x, sets } },
      notif: { ...draft.notif!, ticks: draft.notif!.ticks.map((y) => (y.id === id ? { ...y, undone: true as const } : y)) },
    };
    if (t.restEndAt !== undefined && draft.rest?.endAt === t.restEndAt) draft = { ...draft, rest: null };
  }
  return draft;
}
