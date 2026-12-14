/**
 * The gym day's live voice logging (mcp-live-gym.md §4), with app-config `liveCommands: true` only:
 *  - publishes the snapshot after Start and after every draft change (coalesced in live/outbox.ts);
 *  - polls for commands every 5 s while the screen is mounted, once on every return to the
 *    foreground, and once before Finish (pollBeforeFinish), only while the app is in the foreground
 *    and the last PUT said `voice: true`;
 *  - applies them (live/apply.ts), shows "{n} sets added by voice" (or "Leg press skipped by voice")
 *    with Undo, and republishes;
 *  - after a voice `finish` (mcp-voice-control.md §4), hands over to the screen's own save;
 *  - stops for good when a later session holds voice logging, saying so once.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { EquipmentProfileValue, WeightUnit } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useGymsNotice } from '@/features/gyms/notice';
import { useProfile } from '@/state/profile';
import { copy, fmt, plural } from '../copy';
import type { LastWeight } from '../data';
import type { GymDraft, RestState } from '../draft';
import { exerciseInfo, liftInfo } from '../library';
import { liveApi, type LiveApi } from './api';
import { undoVoiceSkips, undoVoiceTicks } from './apply';
import { flushLive, liveOutboxPending, onPutAnswer } from './outbox';
import { LIVE_WAIT_MS, onVoiceChange, pollLive, publishDraft, voiceOn, within } from './session';
import type { PlatesOf } from './snapshot';

/** Every this long on the gym day (contract §4). */
export const LIVE_POLL_MS = 5_000;

export interface LiveVoiceOptions {
  draft: GymDraft;
  draftRef: RefObject<GymDraft>;
  update: (fn: (d: GymDraft) => GymDraft) => void;
  /** The session is open on this screen (false once Finish saved it). */
  open: boolean;
  platesOf: PlatesOf;
  /** A voice set started a rest: the screen's rest alerts are told, as after a tap. */
  onRest: (rest: RestState) => void;
  /** The toast's Undo ended the rest those sets started: the screen's rest alerts are told. */
  onRestEnded?: () => void;
  /** "Add a lift" is on here (the screen's canAddLift): off, a voice add_lift is refused. */
  canAddLift?: boolean;
  /** Last time's weights, for a voice-added lift's pre-fill (as the picker's add). */
  last?: Record<string, LastWeight>;
  /**
   * A voice `finish` was applied (its result is queued): the screen ends the workout as End workout
   * does once its "sets left" sheet is answered, saving the session and closing the snapshot.
   */
  onFinish?: () => void;
  /** Today's readiness tier: a barbell lift whose tier note isn't answered stays out of voice (heldLifts). */
  tier?: string | null;
  /** The session's gym as it is now (its equipment; null with no row): voice add_lift's safeties gate. */
  liveEquipment?: EquipmentProfileValue | null;
  api?: LiveApi;
}

/** Only the background and the brief inactive state stop polling (an unknown state doesn't). */
const inForeground = (s: string | null | undefined): boolean => s !== 'background' && s !== 'inactive';

/** The user's unit (the profile's), the snapshot's. */
export function userUnit(units: string | undefined): WeightUnit {
  return units === 'metric' ? 'kg' : 'lb';
}

export interface LiveVoice {
  /** Commands are polled now (the flag, an open session, voice on, not held). */
  polling: boolean;
  pollBeforeFinish: () => Promise<void>;
  undoToast: () => void;
}

/** The skip toast's words: the lift's name for one skip, a count for more. */
function skippedMessage(d: GymDraft, ids: readonly string[]): string {
  if (ids.length !== 1) return fmt('live.skipped.many', { n: ids.length });
  const k = d.live?.skips?.[ids[0]];
  const id = k?.before?.exercise ?? k?.slot;
  const name = id ? (exerciseInfo(id)?.name ?? liftInfo(id)?.name) : undefined;
  return name ? fmt('live.skipped', { name }) : fmt('live.skipped.many', { n: 1 });
}

export function useLiveVoice({ draft, draftRef, update, open, platesOf, onRest, onRestEnded, canAddLift = false, last, onFinish, tier = null, liveEquipment = null, api = liveApi }: LiveVoiceOptions): LiveVoice {
  const flag = useAppConfig((s) => s.liveCommands);
  const units = userUnit(useProfile((s) => s.profile?.units));
  const session = draft.clientId;
  const held = draft.live?.held === true;
  const voice = useSyncExternalStore(onVoiceChange, () => voiceOn(session));
  const [foreground, setForeground] = useState(() => inForeground(AppState.currentState));

  // The latest of everything the callbacks read, so the timers never hold an old draft.
  const live = useRef({ platesOf, onRest, onRestEnded, units, api, canAddLift, last, onFinish, tier, liveEquipment });
  useEffect(() => {
    live.current = { platesOf, onRest, onRestEnded, units, api, canAddLift, last, onFinish, tier, liveEquipment };
  });

  // --- publishing: after Start and after every change ------------------------------------------
  useEffect(() => {
    if (!flag || !open || held) return;
    const d = draftRef.current;
    const next = publishDraft(d, { units, now: clockNow(), platesOf: live.current.platesOf, tier });
    if (next === d) return;
    // The same draft still (publishDraft ran on it just now): keep its keys and version.
    update((x) => (x === d ? next : x));
    if (next.live?.version !== d.live?.version) void flushLive(live.current.api);
  }, [flag, open, held, draft, units, tier, draftRef, update]);

  // --- a later session took over: stop, and say so once -----------------------------------------
  useEffect(
    () =>
      onPutAnswer((a) => {
        if (!('held' in a) || a.session !== draftRef.current.clientId || draftRef.current.live?.held) return;
        update((d) => ({ ...d, live: { ...d.live, held: true } }));
        useGymsNotice.getState().show({ message: copy['live.held'] });
      }),
    [draftRef, update],
  );

  // --- polling -----------------------------------------------------------------------------------
  const toastFor = useRef<{ seq: number; ids: string[]; skips?: true } | null>(null);
  const polling = useRef<Promise<void> | null>(null);
  const canPoll = flag && open && !held && voice;
  const canPollRef = useRef(canPoll);
  useEffect(() => {
    canPollRef.current = canPoll;
  }, [canPoll]);

  const poll = useCallback((): Promise<void> => {
    if (!canPollRef.current) return Promise.resolve();
    if (polling.current) return polling.current;
    const run = (async () => {
      const ctx = () => ({
        now: clockNow(),
        wallNow: Date.now(),
        platesOf: live.current.platesOf,
        canAddLift: live.current.canAddLift,
        last: live.current.last,
        tier: live.current.tier,
        liveEquipment: live.current.liveEquipment,
      });
      const out = await pollLive(session, () => draftRef.current, ctx, live.current.api);
      if (!out) return;
      const before = draftRef.current;
      if (out.draft !== before) {
        update(() => out.draft);
        if (out.draft.rest && out.draft.rest !== before.rest) live.current.onRest(out.draft.rest);
      }
      void flushLive(live.current.api);
      // Ended by voice: the screen saves as End workout does (its results are queued first)
      if (out.finished) {
        live.current.onFinish?.();
        return;
      }
      if (out.skipped.length > 0) {
        const notice = useGymsNotice.getState();
        notice.show({ message: skippedMessage(out.draft, out.skipped), change: { label: copy['live.undo'] } });
        toastFor.current = { seq: useGymsNotice.getState().seq, ids: out.skipped, skips: true };
      } else if (out.ticked.length > 0) {
        const n = out.ticked.length;
        const notice = useGymsNotice.getState();
        notice.show({ message: fmt('live.added', { n, setsWord: plural(n, 'set', 'sets') }), change: { label: copy['live.undo'] } });
        toastFor.current = { seq: useGymsNotice.getState().seq, ids: out.ticked };
      }
    })().finally(() => {
      polling.current = null;
    });
    polling.current = run;
    return run;
  }, [session, draftRef, update]);

  // The app's own state: polling only in the foreground; once on every return to it. Without the
  // flag nothing listens at all.
  useEffect(() => {
    if (!flag) return;
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => {
      const fg = inForeground(s);
      // Back in the foreground: the poll below (on `foreground`) runs once.
      setForeground(fg);
      if (fg && liveOutboxPending()) void flushLive(live.current.api);
    });
    return () => sub.remove();
  }, [flag]);

  // Every 5 s while the screen is mounted (and anything queued is retried on the same beat).
  useEffect(() => {
    if (!flag || !open || !foreground) return;
    const id = setInterval(() => {
      if (!inForeground(AppState.currentState)) return;
      if (liveOutboxPending()) void flushLive(live.current.api);
      void poll();
    }, LIVE_POLL_MS);
    return () => clearInterval(id);
  }, [flag, open, foreground, poll]);

  // A first poll as soon as voice is known to be on, and once on every return to the foreground.
  useEffect(() => {
    if (canPoll && foreground) void poll();
  }, [canPoll, foreground, poll]);

  /** Finish: one last poll and apply (at most LIVE_WAIT_MS), before the save. */
  const pollBeforeFinish = useCallback(() => within(poll(), LIVE_WAIT_MS, undefined), [poll]);

  /** The toast's Undo: the sets it named go back to to-do on the phone (the commands stay applied). */
  const undoToast = useCallback(() => {
    const t = toastFor.current;
    toastFor.current = null;
    if (!t || t.seq !== useGymsNotice.getState().seq) return;
    if (t.skips) {
      update((d) => undoVoiceSkips(d, t.ids));
      return;
    }
    const before = draftRef.current;
    update((d) => undoVoiceTicks(d, t.ids));
    if (before.rest && !draftRef.current.rest) live.current.onRestEnded?.();
  }, [update, draftRef]);

  return { polling: canPoll && foreground, pollBeforeFinish, undoToast };
}
