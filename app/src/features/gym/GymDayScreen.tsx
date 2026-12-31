/**
 * The gym day: warm-up, the 6 machines in library order, the finisher, save.
 * Route-agnostic: the host passes the db and what to do when it's over.
 * Gym mode: gymBg, keep-awake, ≥56 dp targets, Display-XL rest countdown.
 */
import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentRef, type ReactElement, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Alert,
  AppState,
  type GestureResponderEvent,
  Keyboard,
  type LayoutChangeEvent,
  Modal,
  type NativeScrollEvent,
  PanResponder,
  type NativeSyntheticEvent,
  PixelRatio,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  TextInput,
  type TextStyle,
  Vibration,
  View,
  useWindowDimensions,
} from 'react-native';
import { eq, or } from 'drizzle-orm';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { exerciseLoad, MAX_SETS, MAX_SETS_PER_LIFT, setsFor, weekOf, type CardioSpeedUnit, type EquipmentFamily, type EquipmentProfileValue, type PresetId, type WeightUnit } from '@nokaru/shared';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { gyms } from '@/features/gyms/schema';
import { pendingOpState } from '@/data/outbox';
import { useGymChoice } from '@/state/gymChoice';
import { useNetwork } from '@/state/network';
import { useSyncStatus } from '@/state/syncStatus';
import { ImageSearchLink } from '@/features/exercises/ImageSearchLink';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, displayXL, fonts, headline, label, title } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { ConfirmSheet } from '@/ui/ConfirmSheet';
import { Icon } from '@/ui/Icon';
import { gfmt, gymsCopy } from '@/features/gyms/copy';
import { findGym, gymRefLabel, listGyms, updateGym } from '@/features/gyms/data';
import { matchingPreset, removeFamily } from '@/features/gyms/equipment';
import { GymsToastView } from '@/features/gyms/GymsList';
import { useGymsNotice } from '@/features/gyms/notice';
import { useHoursChipText } from '@/features/gyms/HoursChip';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useGymPickerReturn } from '@/state/gymPickerReturn';
import { RecoveryInfoSheet, useRecoveryHint } from '@/features/health/recovery/hint';
import { cardioFor, cardioLine, cardioRow, warmupSetsLine } from './cardio';
import { spokenText, useUnitPrefs } from '@/units/display';
import { EXTRA_MINUTES } from './extra';
import { copy, fmt, liftWord, plural, withWarmups } from './copy';
import { lastCardioSpeed, lastWeights, nearestLast, nextSequenceNo, saveSession, useSessionsVersion, type LastWeight, type LastWeightAt } from './data';
import {
  activeSlot,
  changeGym,
  clearDraft,
  cardioDone,
  creditRunningCardio,
  doLater,
  dropStaleStartNow,
  hasLoggedSet,
  doneSetCount,
  doneWarmupCount,
  isOpenDraft,
  loadDraft,
  draftRequired,
  hasDoneSet,
  hasDoneWorkingSet,
  lighterChanges,
  setLighter,
  onDraftGymRekeyed,
  leftOutOfRepeat,
  possibleSlots,
  requiredSetLeft,
  requiredWorkingLeft,
  workingSetLeft,
  startNow as chooseStartNow,
  MAX_WEIGHT,
  nextLabelAfter,
  nextSlotAfter,
  restNextLabel,
  parseWeight,
  PLANNED_MINUTES,
  sanitizeWeightText,
  saveDraft,
  setsLeft,
  slotName,
  slotOrder,
  toSessionInput,
  addWorkingSet,
  hasSetAfter,
  removeWarmup,
  turnOffWarmups,
  setWeight,
  tickSet,
  applyToSetsAfter,
  warmupToWorking,
  withSetWeight,
  type CardioTimer,
  type GymDraft,
  type RestState,
  type DraftSet,
  type SlotDraft,
  warmupSetWeight,
  addedRequired,
  addLift,
  markTierNoted,
  skipAddedLift,
  currentAdded,
  inSessionIds,
  liveAdded,
  MAX_ADDED_LIFTS,
  nextLabelAfterAdded,
  removeAddedLift,
  updateAdded,
  type AddedLift,
  doAddedAnyway,
  carryVariantToNext,
  chooseVariant,
  slotVariants,
  variantOfSet,
  withCarriedVariant,
  sessionSetCount,
} from './draft';
import { GymChip, type Anchor } from './GymChip';
import { GymPicker } from './GymPicker';
import { catchUpGymRekeys, saveTrip, type GymPick } from './gymToday';
import { chipWords, gymLabelText } from './MoveSummary';
import { CARD_PANE_MIN_DP, LIST_PANE_DP, LIST_PANE_MIN_DP, PANE_GAP, PANE_PAD, paneLayout, TWO_PANE_MIN_DP } from './paneLayout';
import { cardTopTarget, nextUndoneSet, revealBy, type Box } from './reveal';
import { SkippedSlotRow } from './SkippedSlotRow';
import { newId } from './ids';
import { lastUsedBySlot, type GymKey } from './lastUsed';
import { useRestAlerts } from './restAlerts';
import { adoptStoredTicks, markNotifTicksShown, onRestActionTicked, restActionPlan, undoNotifTicks, unshownNotifTicks } from './restAction';
import { handleLastRestActionResponse, installRestActionListener } from './restActionHandler';
import { ensurePermission, mayNotify, notificationsNotNow, shouldAskNotifications } from './notify';
import { rememberExactAsk, requestExactAlarm, shouldAskExactAlarm } from './exactAlarm';
import { PlanPreview } from './PlanPreview';
import { emptyBarWeight, liftBasisText } from './weightBasis';
import { liftAsExercise, liftInfo, liftName, rirFor, SLOT_EXERCISES, swapInfo, type ExerciseInfo, type SlotId } from './library';
import { dayExercises, planHintOpts, planRestSeconds } from './planDraft';
import { groupOf, groupRestSec, groupStep, liftRestSec, pairPartner, pairWithNext, unpair } from './supersets';
import { finishOn, notHere, pickBusy, skipForSession, swapTo, swapToCatalogue } from './swap';
import { SwapSheet, type SwapReason } from './SwapSheet';
import { equipmentPhrase, LiftPickerSheet } from './LiftPickerSheet';
import { gateEquipment, missingReason, safetiesGated, withEquipmentFor, withNotSetUpEquipment, withRackSafeties } from './liftPicker';
import { answerRackAsk, rackAskOffers } from './repeatRack';
import { keepLift, keptRowFor, restoreKept, stopKeeping, TooManyKeptLifts, type KeptLiftRow } from './keptLifts';
import { gymPlatesOf, plateSetupFor } from './plates';
import { PlatesSheet } from './PlatesSheet';
import {
  formatClock,
  formatWeight,
  spokenUnit,
  spokenWeight,
  stepWeight,
  weightStep,
  weightStepText,
} from './plan';
import { sessionTitle } from './sessionTitle';
import { estimateMinutes, rowWeight, startDraft, startInputs } from './preview';
import { firstTimeLine, hintLine, lastLine, lastLineFit, type HintOpts } from './progress';
import { MEASURE_WIDTH } from './lineFit';
import { END_VIBRATION, extendRest, newRest, remainingMs, shortenRest } from './timer';
import {
  Card,
  GYM_TARGET,
  MIN_TARGET,
  GymButton,
  HoldButton,
  Muted,
  Stepper,
  StopSignsIconButton,
  StopSignsSheet,
} from './ui';
import { useProfileToday } from './profileDate';
import { holdsIncrease, markStopSignsSeen, needsRecheck, stopSignsSeen, useReadiness } from './readiness';
import { markSetupSeen, setupSeen } from './setupSeen';
import { holdOf, type IncreaseHold } from './hurtHold';
import { useNumberPad } from './numberPad';
import { useOnePage } from './onePage';
import { isSwipe, lastVoiceSet, nextPageAfter, pageIndex, samePage, swipePages, swipeStep, type PageKey } from './swipePages';
import { stateWord, SwipeNav, SwipeNextButton, SwipeStrip, SwipeVoiceLine, WrapRow } from './SwipeParts';
import { useWorkoutLayout } from './workoutLayout';
import { buildRepeatDraft, repeatHeader, type RepeatRequest } from './repeat';
import { sessionById } from './reviewData';
import { templateFromWarmups, warmupRestSeconds, warmupSpoken, warmupValueText } from './warmup';
import { changePref } from '@/features/preferences/prefs';
import { useWarmupMode } from './warmupSetting';
import { canSaveWarmupTemplate, removeWarmupTemplate, saveWarmupTemplate, TooManyWarmupTemplates, warmupTemplatesMap } from './warmupTemplates';
import { MusicRow } from './MusicRow';
import { useMusicButtons } from './musicButtons';
import { setTickHaptic } from './haptics';
import { RecoveryLine, recoveryLineShows, workingSetDoneOn } from './RecoveryLine';
import { dismissToday, setLighterToday, useRecoveryDay } from './recoveryDay';
import { syncWarmups } from './warmupSync';
import { WarmupSheet } from './WarmupSheet';
import { SetWeightSheet } from './SetWeightSheet';
import { NumberPadSheet } from './NumberPadSheet';
import { closeLiveSession, discardLiveSession } from './live/session';
import { changedByVoice, undoVoiceSkips } from './live/apply';
import { useLiveVoice } from './live/useLiveVoice';
import { labelSlop, MenuItem, SET_LABEL_MIN, SetName, VoiceGlyph } from './SetRowParts';
import { ReadinessFlow, ReadinessGate } from './ReadinessGate';
import { EffortChips, SetTagToggles } from './EffortChips';
import { effortRow, withSetEffort, withSetTag, type SetEffort } from './setEffort';
import { useRateSets } from './rateSets';
import { saveSetupNote, setupNoteFor } from '@/features/gyms/setupNotes';
import { SetupNoteLine, SetupNoteSheet } from './SetupNote';

const TICK_MS = 250;

/**
 * When a card-into-view request (revealCard) expires. Only taps call it, never render: a helper, so
 * the compiler doesn't read a row's Start now (which reaches revealCard) as a render-time clock read.
 */
const cardTopUntil = (): number => Date.now() + CARD_TOP_WAIT_MS;
/** The longest wait before the screen checks its timers again. */
const MAX_WAIT_MS = 30_000;

/** A treadmill walk's first speed when none is known yet: the first − or + sets it (then 0.1 steps). */
const WALK_DEFAULT_MPH = 3.0;
const WALK_DEFAULT_KMH = 5.0;
/** The app is in the foreground (an unknown state counts as foreground, as live voice reads it). */
const inForeground = (s: string | null | undefined = AppState.currentState): boolean => s !== 'background' && s !== 'inactive';

/**
 * Load the persisted draft, or start session N. A stale draft (already saved) is replaced.
 * A new session is at today's gym (gymForSession: the "This session" pick, else the
 * trip, the default, the most recently used), with that gym's equipment frozen into the
 * draft. The screen then consumes the pick, after rendering (the Move card listens to it).
 */
export function initDraft(db: Db, repeat: RepeatRequest | null = null): GymDraft {
  const saved = openDraft(db);
  if (saved) return saved;
  // "Do this again": built here, after the readiness gate, from the same inputs as a plan session.
  const again = repeat ? buildRepeatDraft(db, repeat) : null;
  if (again) {
    saveDraft(again);
    return again;
  }
  // The same inputs and builder the plan preview uses (startDraft), so Start opens what it showed:
  // the active custom plan's next day, else the built-in plan's next session.
  const draft = startDraft(db, newId(), startInputs(db, clockNow()));
  saveDraft(draft);
  return draft;
}

/** The session in progress (the stored draft, when it is still open), else null. */
export function openDraft(db: Db): GymDraft | null {
  const saved = loadDraft();
  // A repeat keeps the plan's number, so a saved one is told apart by its clientId (a kill between
  // its save and clearing the draft).
  if (saved && isOpenDraft(saved, nextSequenceNo(db)) && !(saved.repeatOf && sessionById(db, saved.clientId))) return saved;
  return null;
}

/** The session's gym as its sessions name it; a removed gym still matches its own history. */
function gymKeyOf(db: Db, ref: string | null): GymKey | null {
  if (!ref) return null;
  // Tombstones included: a gym removed mid-session still knows its documentId, so its
  // synced history (keyed by documentId) keeps matching.
  const row = db
    .select({ clientId: gyms.clientId, documentId: gyms.documentId })
    .from(gyms)
    .where(or(eq(gyms.clientId, ref), eq(gyms.documentId, ref)))
    .get();
  return row ?? { clientId: ref, documentId: null };
}

/**
 * "at {gym}" for last time's sets from another gym (brief §3.2, §6.1): its name, or "a gym
 * you removed"; nothing for the null gym, or a gym this device hasn't pulled yet.
 */
export function otherGymWords(db: Db, at: LastWeightAt | undefined): string | null {
  const ref = at && !at.here ? (at.elsewhere?.gymRef ?? null) : null;
  if (!ref) return null;
  const l = gymRefLabel(db, ref);
  if (l.kind === 'live') return l.name;
  if (l.kind === 'removed') {
    const removed = gymsCopy['gyms.deleted.label'];
    return removed.charAt(0).toLowerCase() + removed.slice(1);
  }
  return null;
}

/**
 * Re-render every TICK_MS while something is counting down. `bump` resyncs at once. Only the
 * pieces that show time use it (the rest bar, a running warm-up or finisher), so the tick
 * never re-renders the gym day's list.
 */
function useNow(active: boolean): [number, () => void] {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [active]);
  const bump = useCallback(() => setNow(Date.now()), []);
  return [now, bump];
}

export interface GymDayScreenProps {
  db: Db;
  /** Called after the summary's Done, or after discarding. */
  onDone?: () => void;
  /** After End workout saved the session: the host shows its review (SessionReview) instead of the summary. */
  onSaved?: (clientId: string) => void;
  /** "Back" from the readiness check or the held screen; defaults to onDone. */
  onExit?: () => void;
  /**
   * Keep the screen awake while the gym day is shown (default true). The route passes
   * its focus state, so the wake lock is released whenever the screen isn't focused
   * (another route pushed on top, a tab switch) as well as on unmount.
   */
  keepAwake?: boolean;
  /** Whether the host route is focused (the gym picker reopens after Add a gym only then). Default true. */
  focused?: boolean;
  /** "+ Add a gym" in the gym picker: open Add a gym (the picker reopens on return). */
  onAddGym?: () => void;
  /** A skipped slot's "Change equipment": open that gym's equipment editor. */
  onOpenGymEquipment?: (gymClientId: string) => void;
  /** "Do this again" (startRepeat): with no session open, the new session repeats this saved one. */
  repeat?: RepeatRequest | null;
  /**
   * Whether the user asked to start (Move's Start, the plan preview's Start session, Do this again:
   * sessionStart.ts). Without it and with no session in progress (a link, a reminder, a widget),
   * nothing is created: the plan preview shows, and its Start session starts. A session in progress
   * resumes either way. Default true (the screen alone, as in tests); the route passes its own.
   */
  start?: boolean;
  /**
   * Ask for notifications as a new session starts (after the readiness check, before the sets show):
   * the app's own line first, then the system request; skippable. Never asked over a set. The route
   * turns it on; default off.
   */
  askNotifications?: boolean;
  /**
   * The optional core and stretch extra's row after the finisher: open the extra (its own route).
   * No row without it. Opening it never touches the session (gym-extras.md §1, option A).
   */
  onOpenExtra?: () => void;
  /**
   * "Add a lift" (lift library): the row after the plan's lifts and its picker. The route turns it on
   * only while the server takes added lifts (app-config `liftLibrary`), so `slots` never reach a
   * server without them. Default off. Lifts already added show either way.
   */
  canAddLift?: boolean;
}

/** The keep-awake tag: only the gym day holds it. */
export const KEEP_AWAKE_TAG = 'gym-day';

/** Holds the keep-awake lock while `active`; released on change and on unmount. */
function useGymKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [active]);
}

/**
 * The gym day, gated by the readiness check inside the screen itself, so no
 * host wiring can open the plan while it's held.
 */
export function GymDayScreen({
  db,
  onDone,
  onSaved,
  onExit,
  keepAwake = true,
  focused = true,
  onAddGym,
  onOpenGymEquipment,
  repeat = null,
  start = true,
  askNotifications = false,
  onOpenExtra,
  canAddLift = false,
}: GymDayScreenProps) {
  return (
    <ReadinessGate onExit={onExit ?? onDone} db={db}>
      <SessionEntry db={db} start={start} askNotifications={askNotifications} onLeave={onExit ?? onDone} onAddGym={onAddGym}>
        {(fromPreview) => (
          <GymDay
            db={db}
            onDone={onDone}
            onSaved={onSaved}
            keepAwake={keepAwake}
            focused={focused}
            onAddGym={onAddGym}
            onOpenGymEquipment={onOpenGymEquipment}
            // Started from the plan preview shown here: the plan session it showed, not a repeat.
            repeat={fromPreview ? null : repeat}
            onOpenExtra={onOpenExtra}
            canAddLift={canAddLift}
          />
        )}
      </SessionEntry>
    </ReadinessGate>
  );
}

type EntryPhase = 'preview' | 'checking' | 'ask' | 'exact' | 'day';

/**
 * What comes before the gym day's sets (QA 2's audit), inside the readiness gate so the check and its
 * holds still come first:
 * - a session in progress: the gym day, as before (a link resumes it);
 * - no session and no Start tap (`start` false: a link, a reminder, a widget): the plan preview, with
 *   its Start session; nothing is created until that tap;
 * - a Start: with `askNotifications`, the one in-app line about the rest timer, then the system
 *   request (only when not granted, not permanently denied, never asked and not put off); then, with
 *   notifications on, the one-time Alarms & reminders ask for on-time rest alerts (Android, not
 *   granted, never answered); then the gym day, which creates the session (initDraft). Nothing is
 *   ever asked over a set or a rest (the device pass: the first rest opened the Alarms sheet).
 */
function SessionEntry({
  db,
  start,
  askNotifications,
  onLeave,
  onAddGym,
  children,
}: {
  db: Db;
  start: boolean;
  askNotifications: boolean;
  onLeave?: () => void;
  onAddGym?: () => void;
  children: (fromPreview: boolean) => ReactElement;
}) {
  const { t } = useTheme();
  // Decided once, as the screen opens: a session in progress opens as it is.
  const [phase, setPhase] = useState<EntryPhase>(() =>
    openDraft(db) !== null ? 'day' : !start ? 'preview' : askNotifications ? 'checking' : 'day',
  );
  const [fromPreview, setFromPreview] = useState(false);
  useEffect(() => {
    if (phase !== 'checking') return;
    let live = true;
    void (async () => {
      const next: EntryPhase = (await shouldAskNotifications()) ? 'ask' : await exactNext();
      if (live) setPhase(next);
    })();
    return () => {
      live = false;
    };
  }, [phase]);
  if (phase === 'preview') {
    return (
      <PlanPreview
        db={db}
        onStart={() => {
          setFromPreview(true);
          setPhase(askNotifications ? 'checking' : 'day');
        }}
        onBack={() => onLeave?.()}
        // Nothing to preview after all (another session opened meanwhile): leave, never start one.
        onUnavailable={() => onLeave?.()}
        onAddGym={onAddGym}
      />
    );
  }
  if (phase === 'checking') return <View testID="gym-starting" style={{ flex: 1, backgroundColor: t.gymBg }} />;
  if (phase === 'ask') return <NotifAsk onDone={(granted) => (granted ? void exactNext().then(setPhase) : setPhase('day'))} />;
  if (phase === 'exact') return <ExactAsk onDone={() => setPhase('day')} />;
  return children(fromPreview);
}

/** After the notifications step: the Alarms & reminders ask when it applies (notifications on), else the day. */
async function exactNext(): Promise<EntryPhase> {
  return (await mayNotify()) && (await shouldAskExactAlarm()) ? 'exact' : 'day';
}

/**
 * The one-time Alarms & reminders ask at Start (it was a sheet on the first rest): its line, Allow
 * (remembered, then the system's Alarms & reminders screen) or Not now (remembered). Either way the
 * gym day opens next; Settings › Rest alerts on time still offers it later.
 */
function ExactAsk({ onDone }: { onDone: () => void }) {
  const done = useRef(false);
  const allow = () => {
    if (done.current) return;
    done.current = true;
    rememberExactAsk('asked');
    void requestExactAlarm();
    onDone();
  };
  const notNow = () => {
    if (done.current) return;
    done.current = true;
    rememberExactAsk('declined');
    onDone();
  };
  return (
    <AskCard
      testID="gym-exact-ask"
      line={copy['rest.exact.ask']}
      lineID="gym-exact-why"
      primary={{ testID: 'gym-exact-allow', label: copy['rest.exact.allow'], onPress: allow }}
      secondary={{ testID: 'gym-exact-not-now', label: copy['rest.exact.notNow'], onPress: notNow }}
    />
  );
}

/** The Start asks' card (the gym day's own style): one line, a primary button and a secondary one. */
function AskCard({
  testID,
  line,
  lineID,
  primary,
  secondary,
}: {
  testID: string;
  line: string;
  lineID: string;
  primary: { testID: string; label: string; onPress: () => void };
  secondary: { testID: string; label: string; onPress: () => void };
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
        <Card>
          <View style={{ gap: 16 }}>
            <Text testID={lineID} style={[body, { color: t.text }]}>
              {line}
            </Text>
            <GymButton testID={primary.testID} primary label={primary.label} onPress={primary.onPress} />
            <GymButton testID={secondary.testID} label={secondary.label} onPress={secondary.onPress} />
          </View>
        </Card>
      </ScrollView>
    </View>
  );
}

/**
 * The ask at Start: one line on why (the rest timer on the lock screen, a buzz when the rest ends),
 * Continue (then the system request) or Not now (no rest notification; not offered again). Either way
 * the gym day opens next.
 */
function NotifAsk({ onDone }: { onDone: (granted: boolean) => void }) {
  const busy = useRef(false);
  const go = () => {
    if (busy.current) return;
    busy.current = true;
    void ensurePermission()
      .catch(() => false)
      .then(onDone);
  };
  const notNow = () => {
    if (busy.current) return;
    busy.current = true;
    notificationsNotNow();
    onDone(false);
  };
  return (
    <AskCard
      testID="gym-notif-ask"
      line={copy['start.notif.why']}
      lineID="gym-notif-why"
      primary={{ testID: 'gym-notif-continue', label: copy['start.notif.continue'], onPress: go }}
      secondary={{ testID: 'gym-notif-not-now', label: copy['start.notif.notNow'], onPress: notNow }}
    />
  );
}

function GymDay({
  db,
  onDone,
  onSaved,
  keepAwake,
  focused,
  onAddGym,
  onOpenGymEquipment,
  repeat,
  onOpenExtra,
  canAddLift,
}: {
  db: Db;
  onDone?: () => void;
  onSaved?: (clientId: string) => void;
  keepAwake: boolean;
  focused: boolean;
  onAddGym?: () => void;
  onOpenGymEquipment?: (gymClientId: string) => void;
  repeat: RepeatRequest | null;
  onOpenExtra?: () => void;
  canAddLift: boolean;
}) {
  useGymKeepAwake(keepAwake);
  const { t } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  // Large text: the gym's line stays in the scrolling content, so it never grows the fixed header.
  const largeText = fontScale > 1.3;
  // Two panes whenever both fit (task COVER): a larger Display size shrinks the inner screen's
  // width in dp (752 dp at the default, 564 at "Larger"), and a fixed 600 dp breakpoint then gave
  // the inner screen the cover's single column.
  const { wide, listWidth } = paneLayout(width);
  // The gym day's title on its own row above End workout and the shield (cover, large text).
  const titleOwnRow = largeText && !wide;
  const insets = useSafeAreaInsets();
  // The rest bar is docked at the bottom, over the list (QA: a bar above the list pushed every row
  // down under the finger when a rest started, and a tap meant for the next set unticked the last
  // one). The list keeps room for it under its last item at all times, rested or not, so neither
  // the rows nor the scroll's end move when a rest starts or ends. The room only ever grows: the
  // dock's measured height replaces the estimate when it's taller, and is never given back.
  // At 600 dp and up the dock is the right pane's footer: the rest bar, while resting (End workout is
  // in the top bar and at the end of the list, owner feedback 2026-12-07). Each layout keeps its own
  // measure, so a fold doesn't carry the footer's room into the one column.
  const [dockMeasured, setDockMeasured] = useState({ column: 0, pane: 0 });
  const dockKey = wide ? 'pane' : 'column';
  // Two panes narrower than their full width (a larger Display size): the list's rows take the
  // large-text layout (the warm-up words over their buttons, the Start now cue as an icon) and the
  // pane's rest bar is the one-row bar.
  const narrowPanes = wide && listWidth < LIST_PANE_DP;
  // Music buttons on (Settings › Gym): the rest bar has a row of three 56 dp buttons under it, so the
  // dock is taller and its estimate counts the row from the start.
  const music = useMusicButtons();
  // The frame pads the navigation bar's inset (as #534's frames), so the list and the dock end above
  // the bar: the dock's room no longer counts it.
  const dockRoom = Math.max(
    wide ? paneFooterEstimate(fontScale, 0, width, music) : restDockEstimate(fontScale, 0, music),
    dockMeasured[dockKey],
  );

  // --- the open card stays in view (task GD5) ---------------------------------------------------
  // The rest dock (or the pane's footer) covers the bottom of the list. When a rest starts and the
  // next set's row would sit under it, the list scrolls by exactly that overlap, animated; when the
  // row is clear nothing moves (#158). The weight field is brought above the keyboard and the dock
  // the same way when the keyboard opens. All from onLayout and onScroll: the card's y in the list,
  // the row's box in the card, the list's offset and window; no async measuring.
  const cardScroll = useRef<ScrollViewInstance | null>(null);
  const geom = useRef({ offset: 0, height: 0, card: {} as Record<string, number>, rows: {} as Record<string, Box> });
  // A finger on the list: it's the user's to move, so a rest starting then doesn't scroll it.
  const fingerDown = useRef(false);
  // The row to bring clear of the dock once the dock has been laid out with the bar in it.
  const pendingReveal = useRef<{ exId: string; row: string } | null>(null);
  // The dock's height as last laid out, and whether the rest bar was in it.
  const dockNow = useRef<{ height: number; resting: boolean } | null>(null);
  const keyboardHeight = useRef(0);
  // Android also scrolls a focused field when the keyboard opens (short of the keyboard: its own
  // sum leaves out the navigation bar), and its scroll can land after ours. For a moment after the
  // keyboard opens, the field is checked again once the list stops moving.
  const keyboardSettle = useRef<{ until: number; timer: ReturnType<typeof setTimeout> | null }>({ until: 0, timer: null });
  const weightFocus = useRef<string | null>(null);
  // The ScrollView that holds the open card (the list on the cover, the right pane at 600 dp and
  // up). The pane is remounted per selection, so a new one starts at offset 0.
  const attachCardScroll = useCallback((r: ScrollViewInstance | null) => {
    cardScroll.current = r;
    geom.current.offset = 0;
  }, []);
  const revealRow = useCallback((exId: string, row: string, cover: number, gap: number) => {
    const g = geom.current;
    const cardY = g.card[exId];
    const box = g.rows[`${exId}/${row}`];
    if (cardY === undefined || !box || g.height <= 0) return;
    const dy = revealBy(cardY + box.y, box.height, { offset: g.offset, height: g.height, cover }, gap);
    if (dy > 0) cardScroll.current?.scrollTo({ y: g.offset + dy, animated: true });
  }, []);
  const revealPending = useCallback(
    (cover: number) => {
      const p = pendingReveal.current;
      pendingReveal.current = null;
      if (!p || fingerDown.current) return;
      revealRow(p.exId, p.row, cover, 0);
    },
    [revealRow],
  );
  const revealWeight = useCallback(() => {
    const exId = weightFocus.current;
    if (!exId || keyboardHeight.current <= 0) return;
    // Android's keyboard height leaves out the navigation bar under it, and the list ends above the
    // bar (the frame pads its inset): the keyboard covers its own height of the list.
    const cover = Math.max(keyboardHeight.current, dockNow.current?.height ?? 0);
    revealRow(exId, 'weight', cover, KEYBOARD_GAP);
  }, [revealRow]);
  const cardScrollProps = {
    ref: attachCardScroll,
    scrollEventThrottle: 16,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      geom.current.offset = e.nativeEvent.contentOffset.y;
      const k = keyboardSettle.current;
      if (Date.now() < k.until && weightFocus.current && !fingerDown.current) {
        if (k.timer) clearTimeout(k.timer);
        k.timer = setTimeout(() => {
          k.timer = null;
          revealWeight();
        }, KEYBOARD_SETTLE_IDLE_MS);
      }
    },
    onLayout: (e: LayoutChangeEvent) => {
      geom.current.height = e.nativeEvent.layout.height;
      tryFirstReveal();
    },
    onTouchStart: () => {
      fingerDown.current = true;
      tryFirstReveal();
    },
    onScrollBeginDrag: () => {
      fingerDown.current = true;
      tryFirstReveal();
    },
    onTouchEnd: () => {
      fingerDown.current = false;
    },
    onTouchCancel: () => {
      fingerDown.current = false;
    },
    onScrollEndDrag: () => {
      fingerDown.current = false;
    },
  };
  // The first open of a session's gym day (PM rulings on #564 and P11): the card's head, lines and
  // weight row (and, at 1.0, a first-visit card's links or the recovery line above it) can put the
  // active set below the fold, so once the open card and its rows are laid out the list scrolls the
  // active set into view (with Set 1 under a warm-up row), the way GD5 brings the next set up: only
  // as far as it takes to clear the fold, never snapped to the top, so what's above it (the recovery
  // line) stays on screen where it fits. Nothing moves when it already shows. The screen reader's
  // focus goes to that set's tick. Once per
  // session (firstRevealDone), counted once it has scrolled, found the set already in view, or a
  // finger has touched the list: then never again on a re-render, a return from a sheet, a fold or a
  // resume. Rows not laid out in time (2 s) end this open's try only, so the next open still does it
  // (QA 1). A jump, not an animation, under reduced motion.
  // Armed at every text size (P11; #564 armed it above 1.3 only); the clock starts at the first layout. The draft is read as saved (initDraft
  // saves a new one), since the screen's own draft state comes later in this component.
  const firstRevealRef = useRef<{ until: number | null } | null>({ until: null });
  const firstRevealCard = useRef<string | null>(null);
  const activeTick = useRef<ComponentRef<typeof View>>(null);
  const reduceMotion = useRef(false);
  const firstFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tryFirstReveal = useCallback(() => {
    const p = firstRevealRef.current;
    const exId = firstRevealCard.current;
    if (!p) return;
    const d = loadDraft();
    if (!d || firstRevealDone.has(d.clientId)) {
      firstRevealRef.current = null;
      return;
    }
    // The clock starts at this mount's first layout.
    if (p.until === null) p.until = Date.now() + FIRST_REVEAL_WAIT_MS;
    if (fingerDown.current) {
      firstRevealDone.add(d.clientId);
      firstRevealRef.current = null;
      return;
    }
    if (Date.now() > p.until) {
      firstRevealRef.current = null;
      return;
    }
    const g = geom.current;
    const cardY = exId ? g.card[exId] : undefined;
    const slot = dayExercises(d).find((x) => x.id === exId)?.slot;
    if (!exId || !slot || cardY === undefined || g.height <= 0) return;
    const sets = d.exercises[slot].sets;
    const active = sets.findIndex((x) => !x.done);
    if (active < 0) {
      firstRevealRef.current = null;
      return;
    }
    // A warm-up's row comes with the first working set under it (Set 1 on screen, PM). All warm-ups
    // share one row, laid out under the first one's index, whichever of them is active (QA 1).
    const rowOf = (i: number) => (sets[i].warmup ? sets.findIndex((x) => x.warmup) : i);
    const working = sets[active].warmup ? sets.findIndex((x, i) => i > active && !x.warmup && !x.done) : active;
    const from = g.rows[`${exId}/${rowOf(active)}`];
    const to = g.rows[`${exId}/${rowOf(working < 0 ? active : working)}`];
    if (!from || !to) return;
    // A rest still running (a resume mid-rest) covers the list's end with the dock: wait for its height.
    const dock = dockNow.current;
    if (d.rest && !dock) return;
    firstRevealRef.current = null;
    firstRevealDone.add(d.clientId);
    const top = cardY + from.y;
    const dy = revealBy(top, to.y + to.height - from.y, { offset: g.offset, height: g.height, cover: dock?.height ?? 0 }, CARD_TOP_GAP);
    if (dy > 0) cardScroll.current?.scrollTo({ y: g.offset + dy, animated: !reduceMotion.current });
    firstFocusTimer.current = setTimeout(() => {
      firstFocusTimer.current = null;
      if (activeTick.current) AccessibilityInfo.sendAccessibilityEvent(activeTick.current, 'focus');
    }, CARD_FOCUS_DELAY_MS);
  }, []);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((on) => {
        if (live) reduceMotion.current = on;
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (firstFocusTimer.current) clearTimeout(firstFocusTimer.current);
    };
  }, []);
  // After Start now, Busy or Do later (task QW): the newly current card's top is brought into view
  // once that card is laid out, below the sticky header and above the rest bar, the way GD5 brings
  // the next set up. Never with a finger on the list. The request expires, so a later layout of the
  // same card (a set added) never scrolls by surprise.
  const pendingCardTop = useRef<{ exId: string; until: number } | null>(null);
  const onCardLayout = useCallback((exId: string, y: number) => {
    geom.current.card[exId] = y;
    // The first open's card is the first one laid out (only the open card reports its layout).
    if (firstRevealRef.current && firstRevealCard.current === null) firstRevealCard.current = exId;
    tryFirstReveal();
    const p = pendingCardTop.current;
    if (!p || p.exId !== exId) return;
    pendingCardTop.current = null;
    const g = geom.current;
    if (Date.now() > p.until || fingerDown.current || g.height <= 0) return;
    // The rest dock while resting (the cover), the footer at all times (the right pane).
    const cover = dockNow.current?.height ?? 0;
    const to = cardTopTarget(y, { offset: g.offset, height: g.height, cover }, CARD_HEAD, CARD_TOP_GAP);
    if (to !== null) cardScroll.current?.scrollTo({ y: to, animated: true });
  }, [tryFirstReveal]);
  const onRowLayout = useCallback(
    (exId: string, row: string, box: Box) => {
      geom.current.rows[`${exId}/${row}`] = box;
      tryFirstReveal();
    },
    [tryFirstReveal],
  );
  const onWeightFocus = useCallback(
    (exId: string | null) => {
      weightFocus.current = exId;
      if (exId && Keyboard.isVisible()) revealWeight();
    },
    [revealWeight],
  );
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardHeight.current = e.endCoordinates.height;
      keyboardSettle.current.until = Date.now() + KEYBOARD_SETTLE_MS;
      revealWeight();
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardHeight.current = 0;
      keyboardSettle.current.until = 0;
    });
    const k = keyboardSettle.current;
    return () => {
      shown.remove();
      hidden.remove();
      if (k.timer) clearTimeout(k.timer);
    };
  }, [revealWeight]);

  const [draft, setDraftState] = useState<GymDraft>(() => initDraft(db, repeat));
  // The day's lifts in plan order: a custom plan's day (planDraft.ts), else the six built-in slots
  const dayPlan = draft.plan;
  const DAY = useMemo(() => dayExercises({ plan: dayPlan }), [dayPlan]);
  // The session has its gym now: a "This session" pick is consumed (after render, since the
  // Move card underneath listens to it).
  useEffect(() => useGymChoice.getState().clear(), []);
  const [saved, setSaved] = useState<{
    minutes: number;
    sets: number;
    /** Done warm-up sets, said apart from the working sets ("· 2 warm-ups"). */
    warmups: number;
    skipped: number;
    /** The saved session (the "will sync" line reads its outbox op). */
    clientId: string;
  } | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const readiness = useReadiness();
  const today = useProfileToday();
  // The recovery hint (P11): today's, by the profile's date; its sheet is mounted with the screen's.
  const recoveryHint = useRecoveryHint(today);
  const recoveryDay = useRecoveryDay(today);
  const [recoveryWhy, setRecoveryWhy] = useState(false);
  // Anyone who reached the plan without seeing the full list gets it once, here.
  const [firstStops, setFirstStops] = useState(() => !stopSignsSeen());
  // Exercises whose setup this device has shown before (read once: a save mid-visit marks more).
  const [seenSetup] = useState(() => setupSeen());
  // Keyed on the sessions version: a pull mid-session refreshes "last time" (and the
  // React Compiler can't memoize it on `db` alone).
  const sessionsVersion = useSessionsVersion();
  // A working set already done in a session saved today (the recovery hint's line is then gone).
  const doneEarlierToday = useMemo(
    () => workingSetDoneOn(db, today),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sessionsVersion is a refresh key
    [db, today, sessionsVersion],
  );
  // By gym (brief §3.2): this gym's last sets when there are any, else any gym's.
  const lastAt = useMemo(
    () => lastWeights(db, { gym: gymKeyOf(db, draft.gymClientId) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sessionsVersion is a refresh key
    [db, sessionsVersion, draft.gymClientId],
  );
  const last = useMemo(() => nearestLast(lastAt), [lastAt]);
  const draftRef = useRef(draft);

  // The cover's rest bar shown full (task COVER): for the rest it was opened on only (keyed on the
  // rest's start, which +30 s keeps), so a new rest, or the end of this one, shows the one row again.
  const [restBigAt, setRestBigAt] = useState<number | null>(null);
  const restBig = !wide && draft.rest !== null && restBigAt === restStart(draft.rest);

  const onDockLayout = useCallback(
    (e: LayoutChangeEvent) => {
      // The full bar overlays the list: the room under the list and the next-set reveal stay the one
      // row's (task COVER).
      if (restBig) return;
      const raw = e.nativeEvent.layout.height;
      const h = Math.ceil(raw);
      setDockMeasured((m) => (h > m[dockKey] ? { ...m, [dockKey]: h } : m));
      const resting = draftRef.current.rest !== null;
      dockNow.current = { height: raw, resting };
      if (resting) revealPending(raw);
      tryFirstReveal();
    },
    [dockKey, revealPending, restBig, tryFirstReveal],
  );

  const update = useCallback((fn: (d: GymDraft) => GymDraft) => {
    // Out of the foreground, "Log as planned" may have ticked a set in storage since this screen
    // read the draft (the device pass on 5c93c5a4): an edit then builds on the stored draft, never
    // writes over the tick. In the foreground a tick is taken over at once (onRestActionTicked).
    if (!inForeground()) {
      const stored = adoptStoredTicks(draftRef.current, loadDraft());
      if (stored) draftRef.current = stored;
    }
    const next = fn(draftRef.current);
    draftRef.current = next;
    saveDraft(next);
    setDraftState(next);
  }, []);

  // A foreign 409 re-keyed the session's gym: follow it, so the next edit keeps the new clientId.
  useEffect(() => {
    const off = onDraftGymRekeyed((from, to) => {
      if (draftRef.current.gymClientId === from) update((d) => ({ ...d, gymClientId: to }));
    });
    // Fallback for a re-key whose follow-up is still pending (the root layout normally
    // catches up before any screen renders): run now, outside render; the listener above
    // hears the draft move.
    catchUpGymRekeys(db);
    // A re-key between initDraft's read and this subscription moved only the stored draft:
    // adopt its gym (same session only), so it isn't written back over.
    const stored = loadDraft();
    const cur = draftRef.current;
    if (stored && stored.clientId === cur.clientId && stored.gymClientId !== cur.gymClientId) {
      const gymClientId = stored.gymClientId;
      update((d) => ({ ...d, gymClientId }));
    }
    return off;
  }, [db, update]);

  // The gym chip and picker (brief §3.1): changeable until the first set is logged.
  const [picker, setPicker] = useState<{ open: boolean; ask: string | null }>({ open: false, ask: null });
  // Back from + Add a gym: the picker is open on the gym just added, until it closes.
  const pickerReturn = useGymPickerReturn();
  const returned = focused && pickerReturn.host === 'session' ? pickerReturn.added : null;
  const pickerOpen = picker.open || returned !== null;
  const closePicker = useCallback(() => {
    setPicker({ open: false, ask: null });
    if (useGymPickerReturn.getState().host === 'session') useGymPickerReturn.getState().clear();
  }, []);
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const [lockedHint, setLockedHint] = useState(false);
  const locked = hasLoggedSet(draft);
  // The first set fixes the gym (gym density G). On a visit that opened before it, the chip keeps
  // its place in the list, read-only, until the screen is next opened: taking it out under the
  // finger moved every row up as the first rest started (task GD4). A visit that opens with a set
  // already logged names the gym in the header, as before.
  const [chipStays] = useState(() => !locked);
  const chipInList = !locked || chipStays;
  // gymEdits: a Remove in the swap sheet edits the gym mid-visit, so the row is re-read.
  const [gymEdits, bumpGymEdits] = useState(0);
  // "Add a lift"'s picker (lift library): open or not. A refresh key of the gym row below.
  const [liftPickerOpen, setLiftPickerOpen] = useState(false);
  const gym = useMemo(
    () => findGym(db, draft.gymClientId),
    // liftPickerOpen: the picker reads the gym as it is now, for a safeties downgrade since Start
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sessionsVersion/pickerOpen/focused/gymEdits/liftPickerOpen are refresh keys
    [db, draft.gymClientId, sessionsVersion, pickerOpen, focused, gymEdits, liftPickerOpen],
  );
  // What every safeties gate reads: the session's copy, with a downgrade on its gym since Start (a gone gym: no rack)
  const gateEquip = gateEquipment(draft.equipment, draft.gymClientId, gym?.equipment ?? null);
  // Why this gym can't do a lift as planned, in words (owner feedback 2026-12-30): the swapped card and the skipped row say it
  const whyMissingText = (id: string, name: string): string | undefined => {
    const why = missingReason(gateEquip, id);
    if (!why) return undefined;
    return why.kind === 'safeties' ? fmt('lift.why.safeties', { lift: name }) : fmt('lift.why.missing', { lift: name, equipment: equipmentPhrase(why.families) });
  };
  const pickerGyms = useMemo(() => (pickerOpen ? listGyms(db) : []), [db, pickerOpen]);
  // Plate math (1.5): only when the server stores plates (app-config `gymPlates`) and the gym has them.
  const gymPlatesOn = useAppConfig((s) => s.gymPlates);
  // #950: rate each set: the server stores it and the user turned on "Rate each set"
  const rateSets = useRateSets();
  const effortOn = useAppConfig((s) => s.setEffort) && rateSets;
  const gymPlates = useMemo(() => (gymPlatesOn ? gymPlatesOf(gym) : null), [gymPlatesOn, gym]);
  const [platesFor, setPlatesFor] = useState<SlotId | null>(null);
  // A lift's setup at this gym (gym.md "Setup notes"): only while the server stores them, with a gym
  const setupNotesOn = useAppConfig((s) => s.setupNotes);
  const [noteFor, setNoteFor] = useState<{ variant: string; machine: string } | null>(null);
  const setupNoteOf = (variant: string, machine: string) =>
    setupNotesOn && gym ? { note: setupNoteFor(gym, variant), onPress: () => setNoteFor({ variant, machine }) } : undefined;
  const platesButton = useRef<ComponentRef<typeof View>>(null);
  const platesSetupOf = (slot: SlotId) => {
    const x = draft.exercises[slot];
    const id = x.exercise ?? DAY.find((s) => s.slot === slot)?.id;
    return id ? plateSetupFor(gymPlates, id, x.unit) : null;
  };
  const gymHours = useHoursChipText(gym);
  const gymChipText = gym
    ? chipWords(gym, gymHours, '')
    : draft.gymClientId
      ? gymLabelText(gymRefLabel(db, draft.gymClientId))
      : gymsCopy['gyms.none.label'];
  // Every lift in today's session: the plan's done here and the added ones (a repeat's included)
  const lifts = possibleSlots(draft).length + liveAdded(draft).length;
  // The warm-up and finisher follow this session's snapshot (brief §3.5).
  const cardio = cardioFor(draft);
  const warmupSets = warmupSetsLine(draft);
  const warmupLines = [cardioLine('warmup', cardio.warmup), ...(warmupSets ? [warmupSets] : [])];

  // Warm-up sets (warm-up ramp): each lift's warm-up rows follow the setting, its weight (the ramp
  // comes and goes) and the session's first lift, after every edit (syncWarmups returns the same
  // draft when nothing changes, so this settles at once).
  const warmMode = useWarmupMode();
  // Saved warm-ups per lift (#976): a lift's rows follow its template until the lift begins. Read at
  // open and after a save or removal here (a template saved elsewhere applies from the next session)
  const templatesOn = useAppConfig((c) => c.warmupTemplates);
  const [templatesRead, rereadTemplates] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- templatesRead is the re-read signal
  const warmupTemplates = useMemo(() => warmupTemplatesMap(db), [db, templatesOn, templatesRead]);
  useEffect(() => {
    if (saved) return;
    const next = syncWarmups(draftRef.current, { mode: warmMode, platesOf: platesSetupOf, templateOf: (id) => warmupTemplates.get(id)?.sets });
    if (next !== draftRef.current) update(() => next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- platesSetupOf follows draft and gymPlates
  }, [draft, warmMode, gymPlates, saved, update, warmupTemplates]);
  // A warm-up's weight as shown and saved: its own, else the suggestion (plates included).
  const warmupWeightOf = (slot: SlotId, s: DraftSet) =>
    warmupSetWeight(s, parseWeight(draft.exercises[slot].weightText), draft.exercises[slot].unit, platesSetupOf(slot), emptyBarWeight(draft.exercises[slot].exercise, draft.exercises[slot].unit));
  // The warm-up sheet: which lift's which warm-up (by its step, so the row is found again after edits).
  const [warmupFor, setWarmupFor] = useState<{ slot: SlotId; step: 1 | 2 } | null>(null);
  const warmupButton = useRef<ComponentRef<typeof View>>(null);
  // A working set's weight sheet: which lift's which set (by its setIndex, so the row is found again
  // after a warm-up row comes or goes above it).
  const [setFor, setSetFor] = useState<{ slot: SlotId; setIndex: number } | null>(null);
  // #964: the cover's number pad, for a lift's weight or one set's reps
  const [padFor, setPadFor] = useState<{ slot: SlotId; kind: 'weight' } | { slot: SlotId; kind: 'reps'; row: number } | null>(null);
  const setButton = useRef<ComponentRef<typeof View>>(null);
  // The warm-up row's menu (⋯ on its label): which lift's.
  const [warmupMenuFor, setWarmupMenuFor] = useState<SlotId | null>(null);
  // Its "Turn off warm-up sets" step: the sheet shows the two choices instead (deep dive #2).
  const [warmupOffAsk, setWarmupOffAsk] = useState(false);
  const warmupMenuButton = useRef<ComponentRef<typeof View>>(null);

  // Back without saving a gym (focus returns and nothing was added): the wait is dropped.
  useEffect(() => {
    if (!focused) return;
    const r = useGymPickerReturn.getState();
    if (r.host === 'session' && r.added === null) r.clear();
  }, [focused]);

  // Timers end here (vibrate, end the rest, credit cardio minutes) on a timeout at the earliest
  // end, not on a tick. `recheck` runs the check again (the app came back to the foreground).
  const [wake, recheck] = useReducer((n: number) => n + 1, 0);

  // Gym density A: which exercise is expanded. `pick` is the user's own row tap, or the card a set
  // was just ticked on (it stays open through its rest); otherwise the derived current one.
  const [pick, setPick] = useState<SlotId | null>(null);
  // Added lifts (lift library): the one the user opened (its id), the picker, and the ⋯ menu's lift
  const [addedPick, setAddedPick] = useState<string | null>(null);
  const [addedMoreFor, setAddedMoreFor] = useState<string | null>(null);
  // "Keep {lift} in your next sessions?" after a pick from the picker (never for a kept lift at start)
  const [keepAsk, setKeepAsk] = useState<string | null>(null);
  // The barbell tier note before a first-ever add on a caution or refer day (lift-library.md §3.3)
  // `swap`: the note for a catalogue lift taken from the swap sheet (Add it swaps it in; Pick another reopens the sheet)
  const [tierNoteFor, setTierNoteFor] = useState<{ id: string; opts: { addEquipment?: boolean; rackSafeties?: boolean }; swap?: { slot: SlotId; reason: SwapReason } } | null>(null);
  // The "Stop adding this" toast's Undo: the kept row it removed, while that toast is the one up
  const stopKeepToastFor = useRef<{ seq: number; row: KeptLiftRow; id: string } | null>(null);
  // "Skip it today" on a tier note: its toast's Undo brings the lift back (QA 1 on #790)
  const skipTodayToastFor = useRef<{ seq: number; id: string } | null>(null);
  // Task QW: the cover's row of finished lifts, folded (the default) or showing them.
  const [foldOpen, setFoldOpen] = useState(false);
  // Task ONEPAGE: "One exercise at a time" (a device setting), and this visit's "Show all".
  const onePage = useOnePage();
  // #964: the cover's big number pad (Settings › Gym; on by default)
  const numberPad = useNumberPad();
  const [showAll, setShowAll] = useState(false);
  // Workout layout Swipe (a device setting; the folded screen only): one lift a page. `swipePage` is
  // the page shown, pinned once shown, so the page never moves under you (a voice set on another
  // lift, a rest ending); only a swipe, ‹ ›, a segment, Next or Do later moves it. Null: not yet pinned.
  const layout = useWorkoutLayout();
  const swipeOn = !wide && layout === 'swipe';
  const swipeRef = useRef(swipeOn);
  useEffect(() => {
    swipeRef.current = swipeOn;
  }, [swipeOn]);
  const [swipePage, setSwipePage] = useState<PageKey | null>(null);
  // The newest voice set already seen (or from before this visit): only newer ones get "Go to it".
  const [voiceSeenAt, setVoiceSeenAt] = useState<number>(() => lastVoiceSet(draft)?.at ?? 0);
  const swipeTitle = useRef<ComponentRef<typeof Text>>(null);
  // Bumped when a page change should move the screen reader's focus to its place line
  const [swipeFocus, setSwipeFocus] = useState(0);

  // --- rest timer --------------------------------------------------------
  // Out-of-screen alerts (Rest done, the background countdown, the on-time ask) and the
  // AppState handling live in useRestAlerts; the screen only reports rest changes.
  // "Log as planned" (restAction.ts): a set ticked from the notification while this screen holds the
  // draft is taken over from storage (else the next save would write over it), and the toast tells
  // of it with an Undo. In the foreground at once; from the background, on the return (so the live
  // snapshot republishes then, as after any tick).
  const notifToastFor = useRef<{ seq: number; ids: string[] } | null>(null);
  const showNotifToast = useCallback(() => {
    if (saved) return;
    const ids = unshownNotifTicks(draftRef.current);
    if (ids.length === 0) return;
    update((d) => markNotifTicksShown(d, ids));
    const n = ids.length;
    useGymsNotice.getState().show({ message: fmt('rest.action.logged', { n, setsWord: plural(n, 'set', 'sets') }), change: { label: copy['rest.action.undo'] } });
    notifToastFor.current = { seq: useGymsNotice.getState().seq, ids };
  }, [saved, update]);
  const adoptNotifTicks = useCallback(() => {
    const stored = adoptStoredTicks(draftRef.current, loadDraft());
    if (stored) update(() => stored);
    showNotifToast();
  }, [update, showNotifToast]);
  useEffect(() => {
    installRestActionListener();
    const off = onRestActionTicked(() => {
      if (inForeground()) adoptNotifTicks();
    });
    // Opened by the action (the fallback flag): the same handler on that response, once. Opening
    // the gym day never ticks by itself.
    void handleLastRestActionResponse();
    // Shown now: sets ticked from the notification before this screen opened.
    adoptNotifTicks();
    return off;
  }, [adoptNotifTicks]);

  const alerts = useRestAlerts(
    () => draftRef.current.rest,
    () => {
      adoptNotifTicks();
      recheck();
    },
    (rest) => restActionPlan(draftRef.current, rest, platesSetupOf),
  );
  const { started: restStarted, ended: restEnded } = alerts;

  const startRest = useCallback(
    (nextLabel: string, after: { afterSlot: SlotId; afterIndex: number } | undefined, seconds?: number) => {
      const rest = newRest(Date.now(), nextLabel, seconds, after);
      update((d) => ({ ...d, rest }));
      restStarted(rest);
    },
    [update, restStarted],
  );

  // Live gym logging by voice (mcp-live-gym.md §4): publishes the snapshot, polls for commands and
  // applies them, with app-config `liveCommands` only. A voice set's rest is reported as a tap's.
  const toastShown = useGymsNotice((s) => s.toast !== null);
  // A voice finish (mcp-voice-control.md §4) ends it as End workout does once its sheet is answered.
  const voiceFinish = useRef<() => void>(() => undefined);
  const liveVoice = useLiveVoice({
    draft,
    draftRef,
    update,
    // A custom plan's session too: the snapshot keys lifts by the draft's own (isSlotKey) and says
    // `customPlan` (mcp-voice-control.md §2)
    open: !saved,
    platesOf: platesSetupOf,
    onRest: restStarted,
    onRestEnded: restEnded,
    canAddLift,
    last,
    onFinish: () => voiceFinish.current(),
    tier: readiness?.tier ?? null,
    liveEquipment: gym?.equipment ?? null,
  });

  // The toast's Undo: the notification's sets or the voice's, whichever toast is showing (each
  // checks the toast is still its own).
  const undoToast = () => {
    const sk = skipTodayToastFor.current;
    skipTodayToastFor.current = null;
    if (sk && sk.seq === useGymsNotice.getState().seq) {
      // The note stays answered: the lift just comes back for today
      update((d) => skipAddedLift(d, sk.id, false));
      return;
    }
    const k = stopKeepToastFor.current;
    stopKeepToastFor.current = null;
    if (k && k.seq === useGymsNotice.getState().seq) {
      try {
        restoreKept(db, k.row);
        update((d) => updateAdded(d, k.id, (a) => ({ ...a, kept: true as const })));
      } catch {
        useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
      }
      return;
    }
    const t = notifToastFor.current;
    notifToastFor.current = null;
    if (t && t.seq === useGymsNotice.getState().seq) {
      const before = draftRef.current;
      update((d) => undoNotifTicks(d, t.ids));
      if (before.rest && !draftRef.current.rest) restEnded();
      return;
    }
    liveVoice.undoToast();
  };

  // A swap (or a Busy pick) of the next slot during the rest renames "Next:" in the panel
  // and in the "Rest done" notification, which is rescheduled with the new text.
  const changedRest = alerts.changed;
  useEffect(() => {
    const r = draft.rest;
    if (!r || r.endAt <= Date.now()) return;
    const label = restNextLabel(draft, r);
    if (label === r.nextLabel) return;
    const renamed = { ...r, nextLabel: label };
    update((d) => (d.rest ? { ...d, rest: { ...d.rest, nextLabel: label } } : d));
    changedRest(renamed);
  }, [draft, update, changedRest]);

  const endRest = useCallback(() => {
    const r = draftRef.current.rest;
    if (!r) return;
    restEnded();
    // The list advances now, never on the tick: from the card the rest started on to what the
    // bar named next (that card again while it has a set to do, or the Start now choice). A row
    // tapped meanwhile stays. A Start now choice that is finished (or swapped, or gone) is dropped
    // here, after "Next" was read from it: the day's order is current again.
    const from = r.afterSlot;
    const next = from ? nextSlotAfter(draftRef.current, from, r.afterIndex) : null;
    update((d) => dropStaleStartNow({ ...d, rest: null }));
    if (from) setPick((p) => (p === from ? next : p));
    // An added lift's card stays open while it has a set left; done, the next one (or nothing) opens
    setAddedPick((p) => {
      if (!p) return p;
      const a = liveAdded(draftRef.current).find((x) => x.id === p);
      return a && requiredWorkingLeft(a.sets, addedRequired(draftRef.current, p)) ? p : null;
    });
  }, [update, restEnded]);

  const addRest = () => {
    const r = draftRef.current.rest;
    if (!r) return;
    const extended = extendRest(r, Date.now(), 30);
    update((d) => ({ ...d, rest: extended }));
    alerts.changed(extended);
  };

  // −15 s: the end comes 15 s sooner, and "Rest done" is rescheduled to it, as +30 s does. A cut that
  // reaches or passes now ends the rest as when it runs out: the timer check below vibrates, ends it
  // (cancelling the alert, never scheduling one in the past), advances the list and shows the row.
  const subRest = () => {
    const r = draftRef.current.rest;
    if (!r) return;
    const n = Date.now();
    const shortened = shortenRest(r, n, 15);
    update((d) => ({ ...d, rest: shortened }));
    if (shortened.endAt > n) alerts.changed(shortened);
    else recheck();
  };

  // Timer ends: vibrate, clear the notification, credit cardio minutes. Checked now, and again at
  // the earliest end still to come (capped, so a long countdown is re-checked now and then).
  const restEnd = draft.rest?.endAt ?? null;
  const warmupEnd = draft.warmup.endAt;
  const finisherEnd = draft.finisher.endAt;
  useEffect(() => {
    if (saved) return;
    // Not while the app is in the background (its timers can still run there): a rest ending then
    // is "Rest done"'s to announce, and ending it here would cancel that notification's "Log as
    // planned" before it's pressed (the device pass on 5c93c5a4). The return (recheck, after the
    // tick is taken over) ends what's over, as when the timers were paused.
    if (!inForeground()) return;
    const n = Date.now();
    const d = draftRef.current;
    if (d.rest && remainingMs(d.rest.endAt, n) === 0) {
      Vibration.vibrate(END_VIBRATION);
      endRest();
    }
    for (const kind of ['warmup', 'finisher'] as const) {
      const timer = d[kind];
      if (timer.endAt !== null && remainingMs(timer.endAt, n) === 0) {
        Vibration.vibrate(END_VIBRATION);
        update((x) => ({ ...x, [kind]: cardioDone(x[kind], PLANNED_MINUTES[kind]) }));
      }
    }
    const ends = [restEnd, warmupEnd, finisherEnd].filter((e): e is number => e !== null && e > n);
    if (ends.length === 0) return;
    const id = setTimeout(recheck, Math.min(MAX_WAIT_MS, Math.min(...ends) - n));
    return () => clearTimeout(id);
  }, [saved, restEnd, warmupEnd, finisherEnd, wake, endRest, update]);

  // --- sets ----------------------------------------------------------------
  // A custom plan's own week (its target and reps-in-reserve line), else the built-in plan's
  const week = draft.plan ? draft.plan.weekNo : weekOf(draft.sequenceNo).planWeek;

  const patchExercise = (id: SlotId, fn: (e: SlotDraft) => SlotDraft) =>
    update((d) => ({ ...d, exercises: { ...d.exercises, [id]: fn(d.exercises[id]) } }));

  const toggleSet = (exIdx: number, setIdx: number) => {
    const e = DAY[exIdx];
    const cur = draftRef.current.exercises[e.slot].sets[setIdx];
    const nowDone = !cur.done;
    const at = clockNow();
    // A set keeps what was lifted once ticked (a done set never changes by itself); unticked (and
    // never changed on its own), it follows its default again: the lift's weight, or a warm-up's
    // suggestion from it.
    // Mixed variants (owner feedback 2026-12-16): a set ticked with no variant of its own is done as the
    // one the card shows for it (the last used, with its weight), and the next set then takes it too
    const hold = holdOf(draftRef.current);
    const carried = (x: SlotDraft) => (nowDone ? withCarriedVariant(x, setIdx, last, hold) : x);
    const lifted = setWeight(carried(draftRef.current.exercises[e.slot]), setIdx, platesSetupOf(e.slot));
    patchExercise(e.slot, (x) => {
      const c = carried(x);
      const ticked = { ...c, sets: tickSet(c.sets, setIdx, at, lifted) };
      return nowDone ? carryVariantToNext(ticked, last, hold) : ticked;
    });
    // One light pulse for a working set ticked by tap: never a warm-up or an untick. Voice and
    // "Log as planned" ticks don't come through here (no touch to confirm), nor do SessionEdit's.
    if (nowDone && !cur.warmup) setTickHaptic();
    if (nowDone) {
      // This card stays open through the rest (no yank); the list advances when the rest ends.
      setPick(e.slot);
      // Its next set to do is brought clear of the dock once the dock is laid out (task GD5). The
      // card's last set: nothing to bring up, since the card stays open until the rest ends. Its
      // last working set too, with a warm-up left unticked: the lift is done (warm-ups never hold it).
      const ticked = draftRef.current.exercises[e.slot].sets;
      const nextIdx = workingSetLeft(ticked) ? nextUndoneSet(ticked, setIdx) : null;
      pendingReveal.current = nextIdx === null ? null : { exId: e.id, row: String(nextIdx) };
      // The rest remembers where it started, so "Next" follows later edits (nextSlotAfter).
      const after = { afterSlot: e.slot, afterIndex: slotOrder(draftRef.current).indexOf(e.slot) };
      // A warm-up's rest is shorter: 45 s after warm-up 1, 60 s after the ramp (warmup.ts).
      // A custom plan's lift rests its own time (planRestSeconds); the built-in plan's is 90 s.
      // A superset's working set: the group's rest between lifts or after a round (supersets.md §2);
      // none between (0 s): no timer, the partner's card is current at once
      const grouped = cur.warmup ? undefined : groupRestSec(draftRef.current, e.slot);
      const seconds = cur.warmup ? warmupRestSeconds(cur.step === 2 ? 2 : 1) : (grouped ?? planRestSeconds(draftRef.current, e.slot));
      if (grouped !== 0) startRest(nextLabelAfter(draftRef.current, after.afterSlot, after.afterIndex), after, seconds);
      else if (draftRef.current.rest) {
        // None between (0 s): the partner is next now, so a rest still running (a warm-up's, or the
        // round's) ends here, as the notification's action does (restAction)
        restEnded();
        update((d) => ({ ...d, rest: null }));
      }
      const step = grouped === undefined ? null : groupStep(draftRef.current, e.slot);
      const partner = step?.next && step.next !== e.slot && Object.prototype.hasOwnProperty.call(draftRef.current.exercises, step.next) ? (step.next as SlotId) : null;
      // List: none between (0 s) means no rest to end, so the partner's card opens now (with a rest,
      // the list advances when it ends, as for any lift). QA 2 on #1111.
      if (!swipeOn && grouped === 0 && partner) setPick(partner);
      // Swipe: a superset's next lift is another page, so the page moves to it (a tap's tick, never voice's)
      if (swipeOn && partner) {
        // goTo's steps (it's declared with the pages, below)
        setSwipeFocus((n) => n + 1);
        setSwipePage({ kind: 'slot', slot: partner });
        setPick(partner);
        setAddedPick(null);
      }
    }
  };

  // An added lift's set (lift library): ticked like a plan lift's (what was lifted is kept, one
  // pulse for a working set), and its rest names this lift again while it has a set left, then the
  // next added lift, then the finisher.
  const toggleAdded = (id: string, setIdx: number) => {
    const a = draftRef.current.added?.find((x) => x.id === id);
    const cur = a?.sets[setIdx];
    if (!a || !cur) return;
    const nowDone = !cur.done;
    const at = clockNow();
    const lifted = setWeight(a, setIdx, null);
    update((d) => updateAdded(d, id, (x) => ({ ...x, sets: tickSet(x.sets, setIdx, at, lifted) })));
    if (nowDone && !cur.warmup) setTickHaptic();
    if (nowDone) {
      setAddedPick(id);
      const seconds = cur.warmup ? warmupRestSeconds(cur.step === 2 ? 2 : 1) : undefined;
      startRest(nextLabelAfterAdded(draftRef.current, id), undefined, seconds);
    }
  };

  // A set ticked while the bar is already up: the dock isn't laid out again (same bar), so the
  // next set is brought clear with the dock's last height. A fresh rest waits for the dock's
  // layout (onDockLayout). When the rest ends, nothing is left to bring up, and the cover's dock is gone.
  useEffect(() => {
    if (!draft.rest) {
      pendingReveal.current = null;
      if (dockNow.current) dockNow.current = wide ? { ...dockNow.current, resting: false } : null;
      return;
    }
    if (pendingReveal.current && dockNow.current?.resting) revealPending(dockNow.current.height);
  }, [draft.rest, wide, revealPending]);

  // --- cardio cards --------------------------------------------------------
  // A treadmill walk's speed (owner feedback 2026-12-30): the last walk's, kept on the block when it
  // starts or is marked done, so nothing is typed mid-walk; the card's − / + change it
  // and saved with its unit; a last speed in the other unit isn't offered (Security on #1200)
  const { units } = useUnitPrefs();
  const speedUnit: CardioSpeedUnit = units === 'metric' ? 'km/h' : 'mph';
  const lastSpeed = useMemo(() => lastCardioSpeed(db, speedUnit), [db, speedUnit]);
  const onTreadmill = (kind: 'warmup' | 'finisher') => cardio[kind].equipment === 'treadmill';
  const withSpeed = (kind: 'warmup' | 'finisher', t: CardioTimer): CardioTimer =>
    onTreadmill(kind) && t.speed === undefined && lastSpeed !== null ? { ...t, speed: lastSpeed, speedUnit } : t;
  const stepSpeed = (kind: 'warmup' | 'finisher', dir: 1 | -1) =>
    update((d) => {
      const base = d[kind].speed ?? lastSpeed ?? (speedUnit === 'km/h' ? WALK_DEFAULT_KMH : WALK_DEFAULT_MPH);
      const speed = d[kind].speed === undefined && lastSpeed === null ? base : Math.round(Math.min(25, Math.max(0, base + dir * 0.1)) * 10) / 10;
      return { ...d, [kind]: { ...d[kind], speed, speedUnit: d[kind].speedUnit ?? speedUnit } };
    });
  const startCardio = (kind: 'warmup' | 'finisher') => {
    const n = Date.now();
    update((d) => ({
      ...d,
      [kind]: withSpeed(kind, { endAt: n + PLANNED_MINUTES[kind] * 60_000, startedAt: n, doneMinutes: null, ...(d[kind].speed !== undefined ? { speed: d[kind].speed, speedUnit: d[kind].speedUnit ?? speedUnit } : {}) }),
    }));
  };
  const stopCardio = (kind: 'warmup' | 'finisher') => {
    const timer = draftRef.current[kind];
    const elapsedMin = timer.startedAt ? Math.round((Date.now() - timer.startedAt) / 60_000) : 0;
    update((d) => ({ ...d, [kind]: withSpeed(kind, cardioDone(d[kind], elapsedMin)) }));
  };
  const markCardioDone = (kind: 'warmup' | 'finisher') =>
    update((d) => ({ ...d, [kind]: withSpeed(kind, cardioDone(d[kind], PLANNED_MINUTES[kind])) }));
  const speedFor = (kind: 'warmup' | 'finisher') =>
    onTreadmill(kind) ? { value: draft[kind].speed ?? lastSpeed, unit: draft[kind].speedUnit ?? speedUnit, onStep: (dir: 1 | -1) => stepSpeed(kind, dir) } : undefined;

  // --- finish --------------------------------------------------------------
  const doSave = () => {
    const n = Date.now();
    // A warm-up or finisher countdown still running is stopped and credited, as its own Stop does
    // (mcp-voice-control.md §4: End workout used to drop it).
    const d = creditRunningCardio(draftRef.current, n);
    try {
      saveSession(db, toSessionInput(d, n, platesSetupOf));
    } catch {
      // Keep the draft; nothing is lost. The values on screen are clamped, so this is rare.
      Alert.alert(copy['lift.saveFailed']);
      return;
    }
    // Saved: this session's exercises have had their setup shown; next time it starts closed.
    markSetupSeen(possibleSlots(d).map((s) => d.exercises[s].exercise ?? s));
    restEnded();
    // The summary stays mounted: nothing is resting any more (no countdown on background).
    draftRef.current = { ...d, rest: null };
    clearDraft();
    // Saved: the live snapshot goes (commands still pending are refused by the server, session_closed).
    void closeLiveSession(d);
    setSaved({
      minutes: Math.max(1, Math.round((n - Date.parse(d.startedAt)) / 60_000)),
      sets: doneSetCount(d),
      warmups: doneWarmupCount(d),
      // A repeat's left-out lifts weren't skipped today: they were never in it
      skipped: DAY.filter((e) => !possibleSlots(d).includes(e.slot) && !leftOutOfRepeat(d, e.slot)).length,
      clientId: d.clientId,
    });
    // Last, after all of the save's cleanup: the host may leave for the session's review
    onSaved?.(d.clientId);
  };

  // End workout polls once for voice commands first (at most a few seconds), so a set said just before
  // is in the save. Without voice logging it's as before, at once.
  const finishing = useRef(false);
  const finish = () => {
    if (!liveVoice.polling) return finishNow();
    if (finishing.current) return;
    finishing.current = true;
    void liveVoice.pollBeforeFinish().then(() => {
      finishing.current = false;
      finishNow();
    });
  };
  const finishNow = () => {
    const left = setsLeft(draftRef.current);
    if (left === 0) return doSave();
    // Asks in the app's own sheet (UX review 1.7), not the stock Android dialog
    setFinishLeft(left);
    setFinishAsk(true);
  };
  const [finishAsk, setFinishAsk] = useState(false);
  // Ended by voice: the commands before it are applied, any open rest ends (doSave), and it saves
  // leaving the sets not done, as End workout after its sheet's End. The sheet closes if it's open.
  useEffect(() => {
    voiceFinish.current = () => {
      setFinishAsk(false);
      doSave();
    };
  });
  // Kept after closing, so the title doesn't change while the sheet slides away
  const [finishLeft, setFinishLeft] = useState(0);

  // Discard asks first in the app's own sheet (QA 2's audit: the stock Android alert, and a 56 dp
  // button under Finish one slip away): "Discard this session? Nothing is saved." Keep going / Discard.
  // QA 1 on #620: a second tap on the link (the link low on the cover) landed on the sheet's Discard
  // and lost the session. So the sheet's Discard is press and hold (HoldButton, Hold to finish's
  // pattern): no tap discards. Keep going is a tap, the last button.
  const [discardAsk, setDiscardAsk] = useState(false);
  const discardLink = useRef<ComponentRef<typeof View>>(null);
  const discard = () => setDiscardAsk(true);
  const keepGoing = () => setDiscardAsk(false);
  const discardNow = () => {
    setDiscardAsk(false);
    restEnded();
    // Voice commands still pending are refused (session_closed) and the snapshot goes.
    void discardLiveSession(draftRef.current);
    clearDraft();
    onDone?.();
  };

  // --- the session's gym ---------------------------------------------------
  const pickGym = (p: GymPick) => {
    closePicker();
    if (p.gymClientId && p.until) saveTrip({ gymClientId: p.gymClientId, until: p.until });
    if (hasLoggedSet(draftRef.current)) return;
    if (p.gymClientId === draftRef.current.gymClientId) return;
    const next = p.gymClientId ? findGym(db, p.gymClientId) : null;
    // `last` is the pre-fill source at the gym being left: an untouched pre-fill follows the move.
    update((d) =>
      changeGym(d, { gym: next, lastUsed: lastUsedBySlot(db, next), last: nearestLast(lastWeights(db, { gym: next })), prevLast: last }),
    );
  };
  const addGym = () => {
    closePicker();
    useGymPickerReturn.getState().start('session');
    onAddGym?.();
  };
  const tapChip = () => {
    if (hasLoggedSet(draftRef.current)) setLockedHint(true);
    else setPicker({ open: true, ask: null });
  };

  // --- the swap sheet (brief §3.3) ------------------------------------------
  const [swapFor, setSwapFor] = useState<SlotId | null>(null);
  const closeSwap = () => setSwapFor(null);
  const swapPick = (slot: SlotId, exercise: string, reason: SwapReason) => {
    closeSwap();
    update((d) =>
      // #992: after a done set, the remaining sets only ("Do the rest on…")
      hasDoneSet(d.exercises[slot]) ? finishOn(d, slot, exercise, reason === 'busy', last) : reason === 'busy' ? pickBusy(d, slot, exercise, last) : swapTo(d, slot, exercise, last),
    );
  };
  // A catalogue lift from the swap sheet (the PM, 2026-12-16: bench press for chest press). The rack
  // question's Yes marks the gym's rack and this session's copy, as the lift picker does (#773); a
  // lift with a tier note on a caution or refer day shows its note first, as from the picker.
  const doSwapCatalogue = (slot: SlotId, id: string, reason: SwapReason, rackSafeties: boolean) => {
    if (rackSafeties) {
      const live = findGym(db, draftRef.current.gymClientId);
      if (live) {
        try {
          updateGym(db, live.clientId, { equipment: withRackSafeties(live.equipment, live.preset ?? null) });
          bumpGymEdits((n) => n + 1);
        } catch {
          useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
        }
      }
      update((d) => ({ ...d, equipment: withRackSafeties(d.equipment, null) }));
    }
    update((d) => markTierNoted(hasDoneSet(d.exercises[slot]) ? finishOn(d, slot, id, reason === 'busy', last) : swapToCatalogue(d, slot, id, reason === 'busy', last), id));
  };
  const swapCatalogue = (slot: SlotId, id: string, reason: SwapReason, opts: { rackSafeties?: boolean }) => {
    closeSwap();
    const tier = readiness?.tier;
    if (liftInfo(id)?.tierNote && (tier === 'caution' || tier === 'refer')) {
      setTierNoteFor({ id, opts, swap: { slot, reason } });
      return;
    }
    doSwapCatalogue(slot, id, reason, opts.rackSafeties === true);
  };
  // Not at this gym, Remove: the gym loses the family (one local write plus its op), and so
  // does this session's snapshot, the one live edit an open session takes (§3.1).
  const swapRemove = (slot: SlotId, family: EquipmentFamily) => {
    closeSwap();
    // The gym as it is now (an earlier Remove in this visit already edited it).
    const live = findGym(db, draftRef.current.gymClientId);
    if (live && (live.equipment as Record<string, unknown>)[family] !== undefined) {
      try {
        updateGym(db, live.clientId, { equipment: removeFamily(live.equipment, family) });
        useGymsNotice.getState().show({ message: gfmt('equip.notHere.done', { gym: live.name }) });
        bumpGymEdits((n) => n + 1);
      } catch {
        // The gym couldn't be saved (e.g. a family this app doesn't know fails the schema):
        // this session still takes the edit below.
        useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
      }
    }
    update((d) => notHere(d, slot, family, last));
  };
  // No gym for this session: Add a gym opens with the edit applied (and this session takes it).
  const swapAddGym = (slot: SlotId, family: EquipmentFamily) => {
    closeSwap();
    const equipment = removeFamily(draftRef.current.equipment, family);
    useAddGymDraft.getState().setEquipment({ preset: matchingPreset(equipment) ?? 'big-box', equipment });
    update((d) => notHere(d, slot, family, last));
    useGymPickerReturn.getState().start('session');
    onAddGym?.();
  };
  const swapSkip = (slot: SlotId) => {
    closeSwap();
    update((d) => skipForSession(d, slot));
  };
  const swapLater = (slot: SlotId) => {
    closeSwap();
    laterAndMove(slot, true);
  };
  // Start now (owner feedback: busy machines): a row's exercise becomes the current one. It opens,
  // the rest bar's "Next" and the advance after a rest follow it, and the screen reader's focus
  // goes to its card's title. The choice is kept in the draft (device-only), so a fold, an unfold
  // or a relaunch keeps it; save and discard clear it with the draft.
  // The delay before the newly current card's title takes the focus, or null for none.
  const focusCardTitle = useRef<number | null>(null);
  const cardTitle = useRef<ComponentRef<typeof Text>>(null);
  /** The card to bring into view once it's laid out (task QW). */
  const revealCard = (slot: SlotId | null) => {
    // A card's id is its slot's key (a built-in slot's main lift, or a plan day's lift)
    pendingCardTop.current = slot ? { exId: slot, until: cardTopUntil() } : null;
  };
  const startNowAt = (slot: SlotId) => {
    update((d) => chooseStartNow(d, slot));
    setPick(slot);
    focusCardTitle.current = CARD_FOCUS_DELAY_MS;
    revealCard(slot);
  };
  // Do later moves the slot behind the others, so it isn't the one open any more (a Start now
  // choice of it is dropped too: doLater). The card that opens instead comes into view, and the
  // screen reader's focus goes to its title, as after Start now (task QW).
  const laterAndMove = (slot: SlotId, fromSheet = false) => {
    const nextPick = pick === slot ? null : pick;
    setPick(nextPick);
    update((d) => doLater(d, slot));
    // Swipe: the page moves to the end with the lift, and the lift now current is shown
    if (swipeRef.current) {
      setSwipeFocus((n) => n + 1);
      setSwipePage(null);
    }
    const d = draftRef.current;
    revealCard(nextPick !== null && possibleSlots(d).includes(nextPick) ? nextPick : activeSlot(d));
    // From the ⋯ menu or the swap sheet, after the sheet hands the focus back to ⋯ (its 100 ms).
    focusCardTitle.current = fromSheet ? CARD_FOCUS_AFTER_SHEET_MS : CARD_FOCUS_DELAY_MS;
  };

  // After Start now, the newly current card's title takes the screen reader's focus once it's laid
  // out (on the inner screen the right pane remounts for it).
  useEffect(() => {
    const delay = focusCardTitle.current;
    if (delay === null) return;
    focusCardTitle.current = null;
    const id = setTimeout(() => {
      if (cardTitle.current) AccessibilityInfo.sendAccessibilityEvent(cardTitle.current, 'focus');
    }, delay);
    return () => clearTimeout(id);
  }, [pick, draft.startNow, draft.order]);

  // --- the card's ⋯ menu: Swap (the sheet above) and Do later (the same action) ---------------
  const [moreFor, setMoreFor] = useState<{ slot: SlotId; anchor?: Anchor } | null>(null);
  const closeMore = () => setMoreFor(null);
  const moreSwap = (slot: SlotId) => {
    closeMore();
    setSwapFor(slot);
  };
  const moreLater = (slot: SlotId) => {
    closeMore();
    laterAndMove(slot, true);
  };
  const moreName = moreFor ? slotName(draft, moreFor.slot) : '';
  // Supersets (supersets.md §3): pair with the next lift, or unpair, for this session only
  const supersetsOn = useAppConfig((s) => s.supersets);
  const morePartner = supersetsOn && moreFor ? pairPartner(draft, moreFor.slot) : null;
  const morePaired = supersetsOn && moreFor ? groupOf(draft, moreFor.slot) : null;
  const pairedName = (g: { lifts: string[] }, key: string) =>
    g.lifts
      .filter((k) => k !== key)
      .map((k) => slotName(draft, k as SlotId))
      .join(copy['lift.paired.and']);
  const morePair = (slot: SlotId) => {
    closeMore();
    update((d) => pairWithNext(d, slot, (k) => liftRestSec(d, k)));
  };
  const moreUnpair = (slot: SlotId) => {
    closeMore();
    update((d) => unpair(d, slot));
  };
  // The open card's ⋯: the screen reader's focus goes back to it when its menu or swap sheet closes.
  const moreButton = useRef<ComponentRef<typeof View>>(null);

  // --- Swipe: the pages, the one shown, and getting around ----------------------------------------
  const pages = useMemo(() => (swipeOn ? swipePages(draft, copy['swipe.wrap']) : []), [swipeOn, draft]);
  // Before a page is pinned, what the list would open: a pick, else the current lift, else the added
  // lift up now, else Wrap up.
  const derivedPage = ((): PageKey => {
    if (addedPick !== null && liveAdded(draft).some((a) => a.id === addedPick)) return { kind: 'added', id: addedPick };
    if (pick !== null && possibleSlots(draft).includes(pick)) return { kind: 'slot', slot: pick };
    const cur = activeSlot(draft);
    if (cur !== null) return { kind: 'slot', slot: cur };
    const ca = currentAdded(draft);
    return ca ? { kind: 'added', id: ca.id } : { kind: 'wrap' };
  })();
  // Pinned on first show, so a voice set (or a rest ending) never moves the page under you
  if (swipeOn && !saved && swipePage === null) setSwipePage(derivedPage);
  if (!swipeOn && swipePage !== null) setSwipePage(null);
  const shownAt = swipeOn ? pageIndex(pages, swipePage ?? derivedPage) : 0;
  const goTo = useCallback((key: PageKey) => {
    setSwipeFocus((n) => n + 1);
    setSwipePage(key);
    if (key.kind === 'slot') {
      setPick(key.slot);
      setAddedPick(null);
    } else if (key.kind === 'added') setAddedPick(key.id);
  }, []);
  // A new page's place ("Seated row, lift 3 of 7") takes the screen reader's focus
  useEffect(() => {
    if (swipeFocus === 0) return;
    const id = setTimeout(() => {
      if (swipeTitle.current) AccessibilityInfo.sendAccessibilityEvent(swipeTitle.current, 'focus');
    }, CARD_FOCUS_DELAY_MS);
    return () => clearTimeout(id);
  }, [swipeFocus]);
  // A horizontal swipe on the page: left for the next page, right for the previous one. Vertical
  // moves stay the page's scroll.
  const swipePan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => isSwipe(g.dx, g.dy),
        onPanResponderTerminationRequest: () => true,
        onPanResponderRelease: (_, g) => {
          const step = swipeStep(g.dx);
          const to = step === 0 ? undefined : pages[shownAt + step];
          if (to) goTo(to.key);
        },
      }),
    [pages, shownAt, goTo],
  );

  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };

  if (saved) {
    return (
      <View testID="gym-summary" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <ScrollView contentContainerStyle={[{ padding: 20, gap: 16 }, column]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text accessibilityRole="header" style={[headline, { color: t.text, flex: 1 }]}>
              {copy['summary.title']}
            </Text>
            <StopSignsIconButton />
          </View>
          <Text accessibilityLabel={spokenText(withWarmups(fmt('summary.stats', { min: saved.minutes, sets: saved.sets, setsWord: plural(saved.sets, 'set', 'sets') }), saved.warmups))} style={[title, { color: t.text }]}>
            {withWarmups(fmt('summary.stats', { min: saved.minutes, sets: saved.sets, setsWord: plural(saved.sets, 'set', 'sets') }), saved.warmups)}
          </Text>
          {saved.skipped > 0 ? (
            <Muted testID="summary-skipped">{fmt('summary.skipped', { n: saved.skipped, liftWord: liftWord(saved.skipped) })}</Muted>
          ) : null}
          <WillSyncLine db={db} clientId={saved.clientId} />
          <GymButton testID="summary-done" primary label={copy['summary.done']} onPress={() => onDone?.()} />
        </ScrollView>
      </View>
    );
  }

  // Gym density A: the user's pick while it's still done this session, else the current exercise.
  // The day's order, without a repeat's plan lifts it didn't do (leftOutOfRepeat: no row at all)
  const order = slotOrder(draft).filter((s) => !leftOutOfRepeat(draft, s));
  const open = possibleSlots(draft);
  const current = activeSlot(draft);
  // Added lifts (lift library): the one the user opened, else, once no plan lift is left, the first
  // with a set to do. While one is open, no plan lift's card is.
  const addedList = (draft.added ?? []).filter((a) => !a.notSetUp && !a.skipped);
  // Kept lifts this gym isn't set up for: their own row, skipped unless set up or done anyway
  const notSetUpList = (draft.added ?? []).filter((a) => a.notSetUp && !a.skipped);
  const slotPicked = pick !== null && open.includes(pick);
  const pickedAdded = addedPick !== null && addedList.some((a) => a.id === addedPick) ? addedPick : null;
  // Swipe: the page shown decides which card is open (pinned, so voice or a rest never changes it)
  const swipeSlot = swipeOn && swipePage?.kind === 'slot' && open.includes(swipePage.slot) ? swipePage.slot : null;
  const swipeAdded = swipeOn && swipePage?.kind === 'added' && addedList.some((a) => a.id === swipePage.id) ? swipePage.id : null;
  const openAddedId = swipeOn && swipePage
    ? swipeAdded
    : (pickedAdded ?? (!slotPicked && current === null ? (currentAdded(draft)?.id ?? null) : null));
  const expanded = swipeOn && swipePage ? swipeSlot : openAddedId ? null : slotPicked ? pick : current;

  // The same estimate as the plan preview (estimateMinutes): the lifts possible here, their sets.
  const headerSub = fmt('gym.header.sub', { min: estimateMinutes(draft), n: lifts, liftWord: liftWord(lifts) });
  // "At {gym}" without today's hours (the chip's words), or the chip's fallback for no or a removed gym.
  const headerGym = gym ? chipWords(gym, null, '') : gymChipText;
  // The gym is set once a set is logged: it moves from the chip into the header's sub-line (or,
  // at large text, a line at the top of the list). A tap (hit area grown to 56 dp) still says why
  // it can't change.
  const gymLine = (text: string, textID?: string) => (
    <Pressable
      testID="gym-header-gym"
      accessibilityRole="button"
      accessibilityHint={copy['session.gym.locked']}
      onPress={tapChip}
      onLongPress={tapChip}
      hitSlop={{ top: 19, bottom: 19 }}
      style={{ alignSelf: 'flex-start' }}
    >
      <Muted testID={textID} accessibilityLabel={spokenText(text)}>
        {text}
      </Muted>
    </Pressable>
  );
  // A repeat's header drops its date above 1.1× text (one line on the cover); the spoken label keeps it.
  const headerSpoken = repeatHeader(draft) ?? undefined;
  // A custom plan's day: its name (user text, shown as written) and the plan's own week (sessionTitle)
  const planHeader = draft.plan ? sessionTitle(draft) : null;
  const headerText =
    planHeader ??
    repeatHeader(draft, fontScale) ??
    (week === 1
      ? copy['gym.header.week1']
      : sessionTitle(draft));

  // The session's gym: in the scrolling content, so large text never grows the fixed header. Once a
  // set is logged the gym is fixed; from the next visit it's named in the header instead (gym
  // density G; see chipStays).
  //
  // Task COVER: one compact strip at the top of the list instead of the header's second line, the
  // gym pill and the three-line stop-signs row: the session line and the gym (small inline text) on
  // the left. The stop signs are the top bar's labelled button, which never scrolls away (the
  // strip's link went in the deep dive: one fixed entry).
  const gymSection = (
    <View testID="gym-strip" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
      {/* At large text it takes the whole line (a width, not a basis: on the device a 100% basis
          shrank instead of wrapping). */}
      <View style={largeText || narrowPanes ? { width: '100%' } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }}>
        {locked && !chipInList && !largeText ? (
          gymLine(`${headerSub} · ${headerGym}`, 'gym-header-sub')
        ) : (
          <Muted testID="gym-header-sub" accessibilityLabel={spokenText(headerSub)}>
            {headerSub}
          </Muted>
        )}
        {!chipInList && largeText ? gymLine(headerGym) : null}
        {!chipInList ? null : (
          <GymChip
            inline
            text={gymChipText}
            locked={locked}
            hint={copy['session.gym.locked']}
            onAnchor={setAnchor}
            onPress={tapChip}
            onLongPress={tapChip}
          />
        )}
        {lockedHint ? (
          <Text testID="gym-locked-hint" accessibilityLiveRegion="polite" style={[label, { color: t.text }]}>
            {copy['session.gym.locked']}
          </Text>
        ) : null}
      </View>
    </View>
  );

  // The recovery hint's line (P11), above the first exercise: today's session only, before any
  // working set today, never a repeat or week 1 (already as light as the plan goes). Not in the
  // readiness check: this screen is only reached once ReadinessGate has let the plan through.
  const recoveryShown = recoveryLineShows({
    hint: recoveryHint,
    notToday: recoveryDay.notToday,
    workingSetDone: doneEarlierToday || hasDoneWorkingSet(draft),
    lighterChanges: draft.localDate === today && lighterChanges(draft),
    startLight: holdsIncrease(readiness) || draft.holdIncrease === true,
  });
  // Supersets (supersets.md §3): a "Superset: A and B" line before a group's first lift in the list.
  // A line of its own, never a wrapper, so every row stays a direct child of the list.
  const supersetLine = (slot: SlotId): ReactElement | null => {
    if (!supersetsOn) return null;
    const g = groupOf(draft, slot);
    if (!g) return null;
    const shown = order.filter((s) => g.lifts.includes(s) && possibleSlots(draft).includes(s));
    if (shown[0] !== slot || shown.length < 2) return null;
    const names = shown.map((s) => slotName(draft, s));
    return (
      <Muted key={`superset-${slot}`} testID={`superset-${slot}`}>
        {fmt('lift.superset', { lifts: names.join(copy['lift.paired.and']) })}
      </Muted>
    );
  };
  const recoveryLine = recoveryShown ? (
    <RecoveryLine
      key="recovery-line"
      hint={recoveryShown}
      lighter={draft.lighter === true}
      onLighter={(on) => {
        update((d) => setLighter(d, on));
        setLighterToday(today, on);
      }}
      onWhy={() => setRecoveryWhy(true)}
      onNotToday={() => dismissToday(today)}
    />
  ) : null;

  const warmupRow = (
    <CardioRow
      stacked={narrowPanes}
      testID="warmup-card"
      machine={cardio.warmup.equipment}
      text={cardioRow('warmup', cardio.warmup, PLANNED_MINUTES.warmup, draft.warmup.doneMinutes)}
      lines={warmupLines}
      timer={draft.warmup}
      planned={PLANNED_MINUTES.warmup}
      onStart={() => startCardio('warmup')}
      onStop={() => stopCardio('warmup')}
      onDone={() => markCardioDone('warmup')}
      speed={speedFor('warmup')}
    />
  );
  const finisherRow = (
    <CardioRow
      stacked={narrowPanes}
      testID="finisher-card"
      machine={cardio.finisher.equipment}
      text={cardioRow('finisher', cardio.finisher, PLANNED_MINUTES.finisher, draft.finisher.doneMinutes)}
      lines={[copy['cardio.talk.easy'], copy['cardio.talk.moderate']]}
      timer={draft.finisher}
      planned={PLANNED_MINUTES.finisher}
      onStart={() => startCardio('finisher')}
      onStop={() => stopCardio('finisher')}
      onDone={() => markCardioDone('finisher')}
      speed={speedFor('finisher')}
    />
  );
  // The optional core and stretch extra, collapsed under the finisher: a way into its own screen,
  // never a step of the day (not in End workout, the sets left, the save, the review or the live snapshot).
  const extraRow = onOpenExtra ? <ExtraRow stacked={narrowPanes} onPress={onOpenExtra} /> : null;
  // Out of the list's flow: absolutely placed at the bottom of the frame (which ends above the
  // navigation bar), over the end of the list.
  const dockStyle = {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: DOCK_PAD,
    paddingBottom: DOCK_PAD,
    backgroundColor: t.gymBg,
  };
  // End workout (owner feedback 2026-12-07: an always-there "Finish" under the open card, and in the
  // inner screen's footer, read as "finish this machine"). The full-width button is at the end of the
  // list, after the last exercise and the finisher; the top bar has a compact one (EndWorkoutTop).
  const finishButton = (
    <GymButton testID="finish-save" primary icon="check_circle" label={copy['lift.finish']} onPress={finish} />
  );
  // The cover's dock (task COVER): a one-row bar ("Rest 0:59 · Next: Goblet squat", +30 s, Skip; −15 s
  // only once it's opened, PM: the next name stays readable);
  // a tap on its words shows the full bar (the 88 countdown) over the list, and a tap there (or the
  // rest ending) shows the one row again. The list's room is the one row's, so neither moves it.
  const restDock = draft.rest ? (
    <View testID="rest-dock" onLayout={onDockLayout} style={dockStyle}>
      <View style={column}>
        {restBig ? (
          <Pressable testID="rest-collapse" accessible={false} onPress={() => setRestBigAt(null)}>
            <RestBar rest={draft.rest} onSub={subRest} onAdd={addRest} onSkip={endRest} buttonsFirst />
          </Pressable>
        ) : (
          <CompactRestBar rest={draft.rest} onAdd={addRest} onSkip={endRest} onExpand={() => setRestBigAt(draftRef.current.rest ? restStart(draftRef.current.rest) : null)} />
        )}
      </View>
    </View>
  ) : null;
  // The right pane's footer (600 dp and up): the rest bar, while resting.
  const paneFooter = !draft.rest ? null : (
    <View testID="gym-pane-footer" onLayout={onDockLayout} style={dockStyle}>
      {narrowPanes ? (
        <CompactRestBar rest={draft.rest} onAdd={addRest} onSkip={endRest} inPane />
      ) : (
        <RestBar rest={draft.rest} onSub={subRest} onAdd={addRest} onSkip={endRest} inPane />
      )}
    </View>
  );
  // After End workout at the end of the list (at 600 dp and up, of the left pane): Discard and the
  // readiness link.
  const finishBlock = (
    <>
      {/* A small text link, lighter than End workout and set apart from it (as Workout done's Discard),
          still a 48 dp target; it asks first, in the sheet below. */}
      <Pressable
        ref={discardLink}
        testID="discard"
        accessibilityRole="button"
        accessibilityLabel={copy['lift.discard']}
        onPress={discard}
        style={{ minHeight: MIN_TARGET, minWidth: MIN_TARGET, marginTop: 16, justifyContent: 'center', alignItems: 'center', alignSelf: 'center', paddingHorizontal: 16 }}
      >
        <Text style={[label, { color: t.muted, textAlign: 'center' }]}>{copy['lift.discard']}</Text>
      </Pressable>
      {needsRecheck(readiness, today) ? <Muted testID="recheck-due">{copy['ready.recheck']}</Muted> : null}
      <Pressable
        testID="readiness-open"
        accessibilityRole="button"
        onPress={() => setReadinessOpen(true)}
        style={{ minHeight: 56, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 12 }}
      >
        <Text style={[label, { color: t.muted, textDecorationLine: 'underline' }]}>{copy['ready.redo']}</Text>
      </Pressable>
    </>
  );
  // A slot not possible here (or skipped for this session): its own collapsed row, dimmed (never red).
  const skippedRow = (exIdx: number) => {
    const e = DAY[exIdx];
    if (open.includes(e.slot)) return null;
    // Skipped by voice (and not brought back): "Skipped today" with Undo, never "not possible here"
    const voiceSkip = Object.entries(draft.live?.skips ?? {}).find(([, k]) => k.slot === e.slot && !k.undone);
    if (voiceSkip && draft.exercises[e.slot].skippedForSession) {
      const [id, k] = voiceSkip;
      const name = (k.before?.exercise ? swapInfo(k.before.exercise, e.slot)?.name : undefined) ?? e.name;
      return <SkippedSlotRow key={e.id} slot={e.slot} machine={name} onUndo={() => update((d) => undoVoiceSkips(d, [id]))} />;
    }
    return (
      <SkippedSlotRow
        key={e.id}
        slot={e.slot}
        machine={e.name}
        why={whyMissingText(e.id, e.name)}
        onChangeEquipment={gym && onOpenGymEquipment ? () => onOpenGymEquipment(gym.clientId) : undefined}
      />
    );
  };
  // An exercise as one row; at 600 dp and up `selected` says whether the right pane shows it.
  // A row of an exercise with a required set left is Start now (the whole 64 dp row); any other
  // row (all done: the optional set) opens without changing what's current.
  const exerciseRow = (exIdx: number, selected?: boolean) => {
    const e = DAY[exIdx];
    const startable = e.slot !== expanded && requiredSetLeft(draft, e.slot);
    return (
      <ExerciseRow
        key={e.id}
        index={exIdx}
        lift={draft.plan ? e : undefined}
        week={week}
        required={draftRequired(draft, e.slot)}
        draft={draft.exercises[e.slot]}
        later={movedLater(order, e.slot, DAY)}
        selected={selected}
        startable={startable}
        largeText={largeText || narrowPanes}
        rowWidth={wide ? listWidth : Math.min(width, 720) - 32}
        onOpen={() => {
          setAddedPick(null);
          if (startable) startNowAt(e.slot);
          else setPick(e.slot);
        }}
      />
    );
  };

  // The open exercise's card (the one expanded in the list, or the right pane at 600 dp and up).
  const cardIdx = expanded ? DAY.findIndex((x) => x.slot === expanded) : -1;
  const cardEx = cardIdx >= 0 ? DAY[cardIdx] : null;
  const cardVariant = cardEx ? (draft.exercises[cardEx.slot].exercise ?? cardEx.id) : null;
  const cardGroup = cardEx && supersetsOn ? groupOf(draft, cardEx.slot) : null;
  const cardPaired = cardEx && cardGroup ? pairedName(cardGroup, cardEx.slot) : null;
  const card =
    cardEx && cardVariant ? (
      <MachineCard
        key={cardEx.id}
        testID={wide ? `pane-machine-${cardEx.id}` : undefined}
        index={cardIdx}
        lift={draft.plan ? cardEx : undefined}
        planTarget={draft.plan !== undefined}
        hintOpts={planHintOpts(draft, cardEx.slot)}
        week={week}
        required={draftRequired(draft, cardEx.slot)}
        sessionFull={sessionSetCount(draft) >= MAX_SETS}
        draft={draft.exercises[cardEx.slot]}
        changedByVoice={changedByVoice(draft, cardEx.slot)}
        setupSeen={seenSetup.has(cardVariant)}
        current={cardEx.slot === current}
        titleRef={cardTitle}
        cardWidth={wide ? width - 2 * PANE_PAD - PANE_GAP - listWidth - 24 : Math.min(width, 720) - 32 - 24}
        onBusyLater={() => laterAndMove(cardEx.slot)}
        onOpenPlates={platesSetupOf(cardEx.slot) ? () => setPlatesFor(cardEx.slot) : undefined}
        onEffort={effortOn ? (row, eff) => patchExercise(cardEx.slot, (x) => ({ ...x, sets: withSetEffort(x.sets, row, eff) })) : undefined}
        setupNote={cardVariant ? setupNoteOf(cardVariant, slotName(draft, cardEx.slot)) : undefined}
        whyMissing={(() => {
          // A planned lift done as another because this gym lacks what it needs: say what (owner feedback 2026-12-30)
          if (cardVariant === cardEx.id) return undefined;
          const text = whyMissingText(cardEx.id, cardEx.name);
          if (!text) return undefined;
          return { text, ...(gym && onOpenGymEquipment ? { onSetup: () => onOpenGymEquipment(gym.clientId) } : {}) };
        })()}
        basis={liftBasisText(draft.exercises[cardEx.slot].exercise ?? cardEx.id, gymPlatesOf(gym), draft.exercises[cardEx.slot].unit)}
        basisShort={liftBasisText(draft.exercises[cardEx.slot].exercise ?? cardEx.id, gymPlatesOf(gym), draft.exercises[cardEx.slot].unit, true)}
        platesRef={platesButton}
        last={last[cardVariant]}
        atGym={otherGymWords(db, lastAt[cardVariant])}
        pairedWith={cardPaired}
        holdIncrease={holdOf(draft)}
        suggested={draft.suggested === true}
        onWeightText={(text) => patchExercise(cardEx.slot, (x) => ({ ...x, weightText: text }))}
        onStepWeight={(dir) =>
          patchExercise(cardEx.slot, (x) => {
            const nextW = stepWeight(parseWeight(x.weightText), dir < 0 ? -1 : 1, x.unit, MAX_WEIGHT, emptyBarWeight(x.exercise, x.unit));
            return { ...x, weightText: formatWeight(nextW) };
          })
        }
        onOpenMore={(anchor) => setMoreFor({ slot: cardEx.slot, anchor })}
        moreRef={moreButton}
        onStepReps={(setIdx, dir) =>
          patchExercise(cardEx.slot, (x) => ({
            ...x,
            sets: x.sets.map((s, i) =>
              i === setIdx ? { ...s, reps: Math.max(0, Math.min(50, s.reps + dir)) } : s,
            ),
          }))
        }
        onToggle={(setIdx) => toggleSet(cardIdx, setIdx)}
        variants={slotVariants(draft, cardEx.slot).map((id) => ({ id, name: liftName(id) }))}
        variantOf={(setIdx) => variantOfSet(draft.exercises[cardEx.slot], setIdx)}
        onVariant={(setIdx, id) => patchExercise(cardEx.slot, (x) => chooseVariant(x, setIdx, id, last, holdOf(draftRef.current)))}
        warmupWeights={draft.exercises[cardEx.slot].sets.map((s) => (s.warmup ? warmupWeightOf(cardEx.slot, s) : 0))}
        setWeights={draft.exercises[cardEx.slot].sets.map((_, i) => setWeight(draft.exercises[cardEx.slot], i, platesSetupOf(cardEx.slot)))}
        onAdjustWarmup={(setIdx) => {
          const s = draft.exercises[cardEx.slot].sets[setIdx];
          if (s?.warmup) setWarmupFor({ slot: cardEx.slot, step: s.step === 2 ? 2 : 1 });
        }}
        warmupRef={warmupButton}
        onAdjustSet={(setIdx) => {
          const s = draft.exercises[cardEx.slot].sets[setIdx];
          if (s && !s.warmup) setSetFor({ slot: cardEx.slot, setIndex: s.setIndex });
        }}
        setRef={setButton}
        activeTickRef={activeTick}
        onWarmupMore={() => setWarmupMenuFor(cardEx.slot)}
        warmupMoreRef={warmupMenuButton}
        onCardLayout={onCardLayout}
        onRowLayout={onRowLayout}
        onWeightFocus={onWeightFocus}
        onAddSet={() => patchExercise(cardEx.slot, (x) => addWorkingSet(x, cardEx.repRange[0]))}
        onOpenPad={wide || !numberPad ? undefined : (field) => setPadFor({ slot: cardEx.slot, ...field })}
      />
    ) : null;

  // An added lift's card (lift library): the plan lift's card for a catalogue lift, without Busy,
  // plates or the set sheets; its ⋯ removes it from today before any set is ticked.
  const addedBadge = (a: AddedLift) => copy[a.kept ? 'lift.added.kept.badge' : 'lift.added.badge'];
  const asSlot = (a: AddedLift): SlotDraft => ({ ...a, exercise: a.id, status: 'main' });
  const patchAdded = (id: string, f: (a: AddedLift) => AddedLift) => update((d) => updateAdded(d, id, f));
  const openAdded = openAddedId ? (addedList.find((a) => a.id === openAddedId) ?? null) : null;
  // A barbell lift that came in at Start (kept or repeated) on a caution or refer day: its tier note the
  // first time its card opens today, whatever its history (the tier is about today: the PM). Keep it
  // today or Skip it today settles it for the session.
  const keptNoteFor =
    openAdded && liftInfo(openAdded.id)?.tierNote && (readiness?.tier === 'caution' || readiness?.tier === 'refer') && !draft.tierNoted?.includes(openAdded.id)
      ? openAdded.id
      : null;
  const settleKeptNote = (id: string, skip: boolean) => {
    update((d) => markTierNoted(skip ? skipAddedLift(d, id, true) : d, id));
    if (!skip) return;
    setAddedPick(null);
    useGymsNotice.getState().show({ message: copy['tierNote.kept.skipped'], change: { label: copy['rest.action.undo'] } });
    skipTodayToastFor.current = { seq: useGymsNotice.getState().seq, id };
  };
  const openAddedEx = openAdded ? liftAsExercise(openAdded.id) : null;
  const addedCard =
    openAdded && openAddedEx ? (
      <MachineCard
        key={openAdded.id}
        testID={wide ? `pane-machine-${openAdded.id}` : undefined}
        lift={openAddedEx}
        setupNote={setupNoteOf(openAdded.id, openAddedEx.name)}
        basis={liftBasisText(openAdded.id, gymPlatesOf(gym), openAdded.unit)}
        basisShort={liftBasisText(openAdded.id, gymPlatesOf(gym), openAdded.unit, true)}
        badge={addedBadge(openAdded)}
        index={0}
        week={week}
        required={addedRequired(draft, openAdded.id)}
        sessionFull={sessionSetCount(draft) >= MAX_SETS}
        draft={asSlot(openAdded)}
        changedByVoice={changedByVoice(draft, openAdded.id)}
        setupSeen={seenSetup.has(openAdded.id)}
        current={currentAdded(draft)?.id === openAdded.id}
        titleRef={cardTitle}
        cardWidth={wide ? width - 2 * PANE_PAD - PANE_GAP - listWidth - 24 : Math.min(width, 720) - 32 - 24}
        last={last[openAdded.id]}
        atGym={otherGymWords(db, lastAt[openAdded.id])}
        holdIncrease={holdOf(draft)}
        suggested={draft.suggested === true}
        onWeightText={(text) => patchAdded(openAdded.id, (x) => ({ ...x, weightText: text }))}
        onStepWeight={(dir) =>
          patchAdded(openAdded.id, (x) => ({ ...x, weightText: formatWeight(stepWeight(parseWeight(x.weightText), dir < 0 ? -1 : 1, x.unit, MAX_WEIGHT, emptyBarWeight(x.id, x.unit))) }))
        }
        onOpenMore={() => setAddedMoreFor(openAdded.id)}
        moreRef={moreButton}
        onStepReps={(setIdx, dir) =>
          patchAdded(openAdded.id, (x) => ({
            ...x,
            sets: x.sets.map((s, i) => (i === setIdx ? { ...s, reps: Math.max(0, Math.min(50, s.reps + dir)) } : s)),
          }))
        }
        onToggle={(setIdx) => toggleAdded(openAdded.id, setIdx)}
        warmupWeights={openAdded.sets.map((s) => (s.warmup ? warmupSetWeight(s, parseWeight(openAdded.weightText), openAdded.unit, null, emptyBarWeight(openAdded.id, openAdded.unit)) : 0))}
        setWeights={openAdded.sets.map((_, i) => setWeight(openAdded, i, null))}
        activeTickRef={activeTick}
        onCardLayout={onCardLayout}
        onRowLayout={onRowLayout}
        onWeightFocus={onWeightFocus}
        onAddSet={() => patchAdded(openAdded.id, (x) => ({ ...x, sets: addWorkingSet(asSlot(x), openAddedEx.repRange[0]).sets }))}
      />
    ) : null;
  // Whichever card is open: a plan lift's, else an added lift's.
  const shownCard = card ?? addedCard;
  const addedRow = (a: AddedLift, selected?: boolean) => (
    <ExerciseRow
      key={a.id}
      lift={liftAsExercise(a.id)!}
      badge={addedBadge(a)}
      index={0}
      week={week}
      required={addedRequired(draft, a.id)}
      draft={asSlot(a)}
      later={false}
      selected={selected}
      largeText={largeText || narrowPanes}
      rowWidth={wide ? listWidth : Math.min(width, 720) - 32}
      onOpen={() => {
        setPick(null);
        setAddedPick(a.id);
      }}
    />
  );
  const notSetUpRow = (a: AddedLift) => (
    <NotSetUpRow
      key={a.id}
      id={a.id}
      name={liftAsExercise(a.id)?.name ?? a.id}
      gymName={gym?.name ?? copy['picker.gym.none']}
      gated={safetiesGated(gateEquip, a.id)}
      onAddEquipment={(rackSafeties) => addEquipmentFor(a.id, rackSafeties)}
      onAnyway={() => update((d) => doAddedAnyway(d, a.id))}
    />
  );
  // "Add a lift": after the plan's lifts and the added ones, before the finisher (design goal 2)
  const addLiftRow =
    canAddLift && (draft.added?.length ?? 0) < MAX_ADDED_LIFTS ? <AddLiftRow key="add-lift" onPress={() => setLiftPickerOpen(true)} /> : null;
  // A pick from the picker. `addEquipment`: Add to {gym}. `rackSafeties`: the user's Yes to the rack
  // question (Security and the PM on #773), the only way the rack is marked as catching the bar.
  const addPicked = (id: string, opts: { addEquipment?: boolean; rackSafeties?: boolean } = {}) => {
    setLiftPickerOpen(false);
    if (opts.addEquipment || opts.rackSafeties) {
      const gear = (eq: EquipmentProfileValue, from: PresetId | null) =>
        opts.addEquipment ? withEquipmentFor(eq, id, from, { rackSafeties: opts.rackSafeties }) : withRackSafeties(eq, from);
      const live = findGym(db, draftRef.current.gymClientId);
      if (live) {
        try {
          updateGym(db, live.clientId, { equipment: gear(live.equipment, live.preset ?? null) });
          bumpGymEdits((n) => n + 1);
        } catch {
          useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
        }
      }
      // This session takes it too (its equipment is a copy frozen at start)
      update((d) => ({ ...d, equipment: gear(d.equipment, null) }));
    }
    // A pick settles today's tier note (its own rule ran in pickWithNote)
    update((d) => markTierNoted(addLift(d, id, { last }), id));
    setPick(null);
    setAddedPick(id);
    // A lift already kept comes back every session anyway: no question
    if (draftRef.current.added?.some((a) => a.id === id) && !keptRowFor(db, id)) setKeepAsk(id);
    else if (keptRowFor(db, id)) update((d) => updateAdded(d, id, (a) => ({ ...a, kept: true as const })));
  };
  // A lift with a tier note (the barbell compounds) on a caution or refer day: its note first, with
  // Add it or Pick another (lift-library.md §3.3). Tier none, or no note: added at once.
  const pickWithNote = (id: string, opts: { addEquipment?: boolean; rackSafeties?: boolean }) => {
    const tier = readiness?.tier;
    // Every caution or refer day, whatever the lift's history: the tier is about today (the PM, after Security on #790)
    if (liftInfo(id)?.tierNote && (tier === 'caution' || tier === 'refer')) {
      setLiftPickerOpen(false);
      setTierNoteFor({ id, opts });
      return;
    }
    addPicked(id, opts);
  };
  // "Keep it": the lift is kept for later sessions (App 2's store), and today's card says Kept
  const keepPicked = (id: string) => {
    setKeepAsk(null);
    try {
      keepLift(db, id);
    } catch (e) {
      useGymsNotice.getState().show({ message: e instanceof TooManyKeptLifts ? copy['keep.full'] : gymsCopy['gyms.saveFailed'] });
      return;
    }
    update((d) => updateAdded(d, id, (a) => ({ ...a, kept: true as const })));
    useGymsNotice.getState().show({ message: `${fmt('keep.kept', { lift: liftAsExercise(id)?.name ?? id })} ${copy['keep.kept.where']}` });
  };
  // ⋯ › "Stop adding this": not in next sessions (today's stays), with Undo
  const stopAdding = (id: string) => {
    setAddedMoreFor(null);
    const row = keptRowFor(db, id);
    if (!row) return;
    const removed = stopKeeping(db, row.clientId);
    if (!removed) return;
    update((d) => updateAdded(d, id, ({ kept: _k, ...a }) => a));
    useGymsNotice.getState().show({ message: fmt('lift.menu.stopAdding.done', { lift: liftAsExercise(id)?.name ?? id }), change: { label: copy['rest.action.undo'] } });
    stopKeepToastFor.current = { seq: useGymsNotice.getState().seq, row: removed, id };
  };
  // "Not set up at {gym}" › Add equipment: the gym and this session get what the lift needs. Safeties
  // only from the rack question's Yes (Security and the PM on #773); the lift is then done here if
  // the equipment allows it, else the row stays.
  const addEquipmentFor = (id: string, rackSafeties: boolean) => {
    const gear = (eq: EquipmentProfileValue, from: PresetId | null) => withEquipmentFor(eq, id, from, { rackSafeties });
    const live = findGym(db, draftRef.current.gymClientId);
    if (live) {
      try {
        updateGym(db, live.clientId, { equipment: gear(live.equipment, live.preset ?? null) });
        bumpGymEdits((n) => n + 1);
      } catch {
        useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
      }
    }
    update((d) => withNotSetUpEquipment(d, id, rackSafeties));
  };

  // The warm-up sheet: one warm-up's weight and reps, that set only (never the lift's weight).
  const warmupSlot = warmupFor ? draft.exercises[warmupFor.slot] : null;
  const warmupIdx = warmupFor && warmupSlot ? warmupSlot.sets.findIndex((s) => s.warmup && (s.step === 2 ? 2 : 1) === warmupFor.step) : -1;
  const patchWarmup = (fn: (s: DraftSet, x: SlotDraft) => DraftSet) => {
    if (!warmupFor) return;
    patchExercise(warmupFor.slot, (x) => ({
      ...x,
      sets: x.sets.map((s) => (s.warmup && (s.step === 2 ? 2 : 1) === warmupFor.step ? { ...fn(s, x), adjusted: true as const } : s)),
    }));
  };
  const warmupSheet =
    warmupFor && warmupSlot && warmupIdx >= 0 ? (
      <WarmupSheet
        machine={slotName(draft, warmupFor.slot)}
        n={warmupSlot.sets.slice(0, warmupIdx + 1).filter((s) => s.warmup).length}
        weight={warmupWeightOf(warmupFor.slot, warmupSlot.sets[warmupIdx])}
        reps={warmupSlot.sets[warmupIdx].reps}
        unit={warmupSlot.unit}
        working={parseWeight(warmupSlot.weightText)}
        onStepWeight={(dir) =>
          patchWarmup((s, x) => ({
            ...s,
            weight: stepWeight(warmupSetWeight(s, parseWeight(x.weightText), x.unit, platesSetupOf(warmupFor.slot), emptyBarWeight(x.exercise, x.unit)), dir, x.unit, MAX_WEIGHT, emptyBarWeight(x.exercise, x.unit)),
          }))
        }
        onTypeWeight={(weight) => patchWarmup((s) => ({ ...s, weight }))}
        onUseAfter={
          hasSetAfter(warmupSlot.sets, warmupIdx)
            ? () => {
                const slot = warmupFor.slot;
                patchExercise(slot, (x) => ({ ...x, sets: applyToSetsAfter(x.sets, warmupIdx, setWeight(x, warmupIdx, platesSetupOf(slot))) }));
                setWarmupFor(null);
              }
            : undefined
        }
        onStepReps={(dir) =>
          patchWarmup((s, x) => ({
            ...s,
            // Its weight is kept as shown, so a reps change never moves it.
            weight: warmupSetWeight(s, parseWeight(x.weightText), x.unit, platesSetupOf(warmupFor.slot), emptyBarWeight(x.exercise, x.unit)),
            reps: Math.max(0, Math.min(50, s.reps + dir)),
          }))
        }
        onClose={() => setWarmupFor(null)}
        returnFocusRef={warmupButton}
      />
    ) : null;

  // A working set's weight sheet: that set's own weight (never the lift's), or "Use for the sets after this".
  const setSlot = setFor ? draft.exercises[setFor.slot] : null;
  const setIdx = setFor && setSlot ? setSlot.sets.findIndex((s) => !s.warmup && s.setIndex === setFor.setIndex) : -1;
  const setWeightSheet =
    setFor && setSlot && setIdx >= 0 ? (
      <SetWeightSheet
        machine={slotName(draft, setFor.slot)}
        assisted={exerciseLoad(variantOfSet(setSlot, setIdx) ?? setSlot.exercise ?? setFor.slot) === 'assisted'}
        n={setFor.setIndex}
        weight={setWeight(setSlot, setIdx)}
        unit={setSlot.unit}
        lift={parseWeight(setSlot.weightText)}
        onStep={(dir) =>
          patchExercise(setFor.slot, (x) => ({ ...x, sets: withSetWeight(x.sets, setIdx, stepWeight(setWeight(x, setIdx), dir, x.unit, MAX_WEIGHT, emptyBarWeight(variantOfSet(x, setIdx), x.unit))) }))
        }
        onType={(weight) => patchExercise(setFor.slot, (x) => ({ ...x, sets: withSetWeight(x.sets, setIdx, weight) }))}
        onUseAfter={
          hasSetAfter(setSlot.sets, setIdx)
            ? () => {
                patchExercise(setFor.slot, (x) => ({ ...x, sets: applyToSetsAfter(x.sets, setIdx, setWeight(x, setIdx)) }));
                setSetFor(null);
              }
            : undefined
        }
        onClose={() => setSetFor(null)}
        returnFocusRef={setButton}
      >
        {/* #950: the set's tags, only with the feature on */}
        {effortOn ? (
          <SetTagToggles
            testID="set-tags"
            value={setSlot.sets[setIdx]?.tag}
            onPick={(tag) => patchExercise(setFor.slot, (x) => ({ ...x, sets: withSetTag(x.sets, setIdx, tag) }))}
          />
        ) : null}
      </SetWeightSheet>
    ) : null;

  // The warm-up row's menu: per warm-up, "Make it a working set" and "Remove this warm-up" (one tap,
  // one action each). Either one fixes the lift's warm-up rows (no row comes back by itself).
  const menuSlot = warmupMenuFor ? draft.exercises[warmupMenuFor] : null;
  const menuWarmups = menuSlot ? menuSlot.sets.flatMap((s, i) => (s.warmup ? [i] : [])) : [];
  const closeWarmupMenu = () => {
    setWarmupMenuFor(null);
    setWarmupOffAsk(false);
  };
  // "Just this session": this draft's untouched warm-ups go and none comes back; "Always" also
  // turns the setting off (Settings › Gym › Warm-up sets), so later sessions start without them.
  const warmupsOff = (always: boolean) => {
    closeWarmupMenu();
    if (always) changePref('warmupSets', 'off');
    update(turnOffWarmups);
  };
  const warmupAction = (slot: SlotId, idx: number, action: 'working' | 'remove') => {
    closeWarmupMenu();
    patchExercise(slot, (x) => (action === 'working' ? warmupToWorking(x, idx, setWeight(x, idx, platesSetupOf(slot))) : removeWarmup(x, idx)));
  };
  const warmupMenu = (
    <AdaptiveSheet
      open={warmupMenuFor !== null && menuWarmups.length > 0}
      onClose={closeWarmupMenu}
      cover="bottom"
      inner="anchored"
      title={warmupMenuFor ? (warmupOffAsk ? copy['warmups.more.off'] : fmt('warmups.more.title', { machine: slotName(draft, warmupMenuFor) })) : ''}
      testID={`warmup-menu-${warmupMenuFor ?? 'none'}`}
      returnFocusRef={warmupMenuButton}
    >
      {warmupMenuFor && warmupOffAsk ? (
        <View style={{ gap: 8 }}>
          <MenuItem
            testID="warmups-off-session"
            icon="event_available"
            text={copy['warmups.off.session']}
            hint={copy['warmups.off.session.hint']}
            showHint
            onPress={() => warmupsOff(false)}
          />
          <MenuItem
            testID="warmups-off-always"
            icon="block"
            text={copy['warmups.off.always']}
            hint={copy['warmups.off.always.hint']}
            showHint
            onPress={() => warmupsOff(true)}
          />
          <GymButton testID={`warmup-menu-close-${warmupMenuFor}`} label={copy['lift.more.close']} onPress={closeWarmupMenu} />
        </View>
      ) : warmupMenuFor ? (
        <View style={{ gap: 8 }}>
          {menuWarmups.flatMap((idx, k) => {
            const n = k + 1;
            const two = menuWarmups.length > 1;
            // At the lift's ceiling, a warm-up can't become one more working set (Security on #811)
            const full = draft.exercises[warmupMenuFor].sets.filter((s) => !s.warmup).length >= MAX_SETS_PER_LIFT;
            return [
              full ? null : (
                <MenuItem
                  key={`working-${n}`}
                  testID={`warmup-working-${warmupMenuFor}-${n}`}
                  icon="fitness_center"
                  text={two ? fmt('warmups.more.working.n', { n }) : copy['warmups.more.working']}
                  hint={copy['warmups.more.working.hint']}
                  onPress={() => warmupAction(warmupMenuFor, idx, 'working')}
                />
              ),
              <MenuItem
                key={`remove-${n}`}
                testID={`warmup-remove-${warmupMenuFor}-${n}`}
                icon="remove_circle"
                text={two ? fmt('warmups.more.remove.n', { n }) : copy['warmups.more.remove']}
                hint={copy['warmups.more.remove.hint']}
                onPress={() => warmupAction(warmupMenuFor, idx, 'remove')}
              />,
            ];
          })}
          {(() => {
            // #976: save this lift's warm-up as it is now (its shares of the working weight), or go
            // back to the standard one. Only for a lift that can hold one, with a working weight.
            const x = draft.exercises[warmupMenuFor];
            const id = x.exercise;
            if (!id || !canSaveWarmupTemplate(id)) return null;
            const working = parseWeight(x.weightText);
            const rows = x.sets.filter((s) => s.warmup).map((s) => ({ weight: warmupWeightOf(warmupMenuFor, s), reps: s.reps }));
            const sets = templateFromWarmups(rows, working);
            const has = warmupTemplates.has(id);
            const name = slotName(draft, warmupMenuFor);
            const say = (m: string) => AccessibilityInfo.announceForAccessibility(m);
            return (
              <>
                {sets ? (
                  <MenuItem
                    testID={`warmup-save-${warmupMenuFor}`}
                    icon="bookmark_add"
                    text={fmt(has ? 'warmups.template.update' : 'warmups.template.save', { lift: name })}
                    hint={copy['warmups.template.save.hint']}
                    onPress={() => {
                      closeWarmupMenu();
                      try {
                        saveWarmupTemplate(db, id, sets);
                        rereadTemplates((n) => n + 1);
                        say(fmt('warmups.template.saved', { lift: name }));
                      } catch (e) {
                        say(copy[e instanceof TooManyWarmupTemplates ? 'warmups.template.full' : 'warmups.template.failed']);
                      }
                    }}
                  />
                ) : null}
                {has ? (
                  <MenuItem
                    testID={`warmup-standard-${warmupMenuFor}`}
                    icon="restart_alt"
                    text={copy['warmups.template.standard']}
                    hint={fmt('warmups.template.standard.hint', { lift: name })}
                    onPress={() => {
                      closeWarmupMenu();
                      if (removeWarmupTemplate(db, id)) {
                        rereadTemplates((n) => n + 1);
                        say(fmt('warmups.template.removed', { lift: name }));
                      }
                    }}
                  />
                ) : null}
              </>
            );
          })()}
          <MenuItem
            testID="warmups-off"
            icon="do_not_disturb_on"
            text={copy['warmups.more.off']}
            hint={copy['warmups.more.off.hint']}
            onPress={() => setWarmupOffAsk(true)}
          />
          <GymButton testID={`warmup-menu-close-${warmupMenuFor}`} label={copy['lift.more.close']} onPress={closeWarmupMenu} />
        </View>
      ) : null}
    </AdaptiveSheet>
  );

  // Task QW, the cover only: the lifts that are fully done (every required working set ticked; a
  // warm-up left unticked doesn't count) and not open fold into one row, just above the open card (or, with none open, where the
  // first of them was). It takes the place of the finished lift's own row at the same height, so a
  // lift finishing moves nothing above the next card. Partly done, moved (later) and not-started
  // lifts keep their rows; a skipped or not-possible lift keeps its own dimmed row where it was.
  // A tap shows them, each its own row (re-openable as before); a second tap folds them again.
  const folded = wide ? [] : order.filter((s) => s !== expanded && open.includes(s) && !requiredSetLeft(draft, s));
  const foldAt = folded.length === 0 ? null : expanded !== null ? expanded : folded[0];
  const foldBlock =
    folded.length === 0 ? null : (
      <Fragment key="fold-done">
        <FoldRow
          names={folded.map((s) => slotName(draft, s))}
          open={foldOpen}
          largeText={largeText}
          onToggle={() => setFoldOpen((o) => !o)}
        />
        {foldOpen ? folded.map((s) => exerciseRow(DAY.findIndex((x) => x.slot === s))) : null}
      </Fragment>
    );

  // Task ONEPAGE, the cover only, with the setting on: while a lift other than the open one has a
  // required set left, the list is a page (the warm-up, the fold row, the open card) with one line
  // under the card naming what's next. A tap on the line shows every row again for this visit (and
  // the line then shows one again). It's a filter on what the list renders: the order, Start now,
  // Busy, Do later and the advance after a rest are unchanged, so the next card becomes the page.
  // With no other lift left, the list is the usual one (skipped rows and the finisher).
  const pending = order.filter((s) => s !== expanded && open.includes(s) && requiredSetLeft(draft, s));
  const paging = !wide && onePage && shownCard !== null && pending.length > 0;
  const pageOnly = paging && !showAll;
  const upNext = paging ? (
    <UpNextLine
      key="up-next"
      name={slotName(draft, pending[0])}
      more={pending.length - 1}
      open={showAll}
      largeText={largeText}
      onToggle={() => setShowAll((o) => !o)}
    />
  ) : null;

  // The one-line header (task COVER): the open lift and its next set to do, or the warm-up or
  // finisher while it runs or when no lift is open.
  const cardioNow = (kind: 'warmup' | 'finisher') =>
    fmt(kind === 'warmup' ? 'gym.now.warmup' : 'gym.now.finisher', { min: PLANNED_MINUTES[kind] });
  const nowText = (() => {
    if (draft.warmup.endAt !== null) return cardioNow('warmup');
    if (draft.finisher.endAt !== null) return cardioNow('finisher');
    if (cardEx) {
      const x = draft.exercises[cardEx.slot];
      const machine = slotName(draft, cardEx.slot);
      // A warm-up is next only before the lift's first working set is ticked, and while one is left:
      // once a working set is done, warm-ups left unticked were skipped (deep dive #2).
      const begun = x.sets.some((s) => !s.warmup && s.done);
      const next = x.sets.find((s) => !s.done && (!s.warmup || (!begun && workingSetLeft(x.sets))));
      if (!next) return fmt('gym.now.done', { machine });
      if (next.warmup) return fmt('gym.now.warmupSet', { machine });
      return fmt('gym.now.set', { machine, n: next.setIndex, sets: x.sets.filter((s) => !s.warmup).length });
    }
    if (openAdded && openAddedEx) {
      const x = openAdded;
      const machine = openAddedEx.name;
      const begun = x.sets.some((s) => !s.warmup && s.done);
      const next = x.sets.find((s) => !s.done && (!s.warmup || (!begun && workingSetLeft(x.sets))));
      if (!next) return fmt('gym.now.done', { machine });
      if (next.warmup) return fmt('gym.now.warmupSet', { machine });
      return fmt('gym.now.set', { machine, n: next.setIndex, sets: x.sets.filter((s) => !s.warmup).length });
    }
    if (draft.warmup.doneMinutes === null) return cardioNow('warmup');
    if (draft.finisher.doneMinutes === null) return cardioNow('finisher');
    return '';
  })();

  // --- Swipe: the pages, the one shown, and getting around ----------------------------------------
  const shownPage = swipeOn ? pages[shownAt] : null;
  const voiceSet = swipeOn ? lastVoiceSet(draft) : null;
  // A voice set on the page shown is seen there
  if (shownPage && voiceSet && voiceSet.at > voiceSeenAt && samePage(voiceSet.key, shownPage.key)) setVoiceSeenAt(voiceSet.at);
  let swipeColumn: ReactElement | null = null;
  if (shownPage) {
    const key = shownPage.key;
    const lifts = pages.slice(0, -1);
    const nextOn = shownPage.state === 'done' ? nextPageAfter(pages, shownAt) : null;
    const nextButton = nextOn ? <SwipeNextButton key="swipe-next" to={nextOn} onPress={() => goTo(nextOn.key)} /> : null;
    let content: ReactElement | (ReactElement | null)[] | null;
    if (key.kind === 'slot') {
      const exIdx = DAY.findIndex((x) => x.slot === key.slot);
      // The card is the open one; should another be open (a Start now elsewhere), its row opens this
      // Called from a map, as the list calls it: a direct call trips the compiler's refs rule (skippedRow's Undo)
      content = [exIdx].map((i) => skippedRow(i) ?? (expanded === key.slot ? [card, nextButton] : exerciseRow(i)))[0];
    } else if (key.kind === 'added') {
      const a = addedList.find((x) => x.id === key.id);
      content = openAddedId === key.id ? [addedCard, nextButton] : a ? addedRow(a) : null;
    } else {
      // Wrap up: every lift with its state (a tap goes back), Add a lift, the finisher, End workout
      const working = (sets: readonly DraftSet[]) => sets.filter((x) => !x.warmup);
      let done = 0;
      let left = 0;
      const detail = (p: (typeof pages)[number]) => {
        const sets = p.key.kind === 'slot' ? draft.exercises[p.key.slot].sets : (liveAdded(draft).find((a) => p.key.kind === 'added' && a.id === p.key.id)?.sets ?? []);
        const w = working(sets);
        const n = w.filter((x) => x.done).length;
        if (p.state !== 'skipped') {
          done += n;
          left += w.filter((x) => !x.done).length;
        }
        return p.state === 'skipped' ? stateWord('skipped') : `${n} of ${w.length}`;
      };
      const rows = lifts.map((p, i) => <WrapRow key={`wrap-${i}`} testID={`swipe-wrap-${i}`} page={p} detail={detail(p)} onPress={() => goTo(p.key)} />);
      const skipped = lifts.filter((p) => p.state === 'skipped').length;
      content = [
        <Text key="wrap-stats" testID="swipe-wrap-stats" maxFontSizeMultiplier={1.6} style={[label, { color: t.muted }]}>
          {fmt('swipe.wrap.stats', { done, doneWord: plural(done, 'set', 'sets'), left, leftWord: plural(left, 'set', 'sets') }) +
            (skipped > 0 ? fmt('swipe.wrap.skipped', { k: skipped }) : '')}
        </Text>,
        ...rows,
        ...notSetUpList.map((a) => notSetUpRow(a)),
        addLiftRow,
        finisherRow,
        extraRow,
        finishButton,
        <Fragment key="wrap-finish">{finishBlock}</Fragment>,
      ];
    }
    const voiceLine =
      voiceSet && voiceSet.at > voiceSeenAt && !samePage(voiceSet.key, key) ? (
        <SwipeVoiceLine name={voiceSet.name} setIndex={voiceSet.setIndex} warmup={voiceSet.warmup} onGo={() => goTo(voiceSet.key)} />
      ) : null;
    const pageId = key.kind === 'slot' ? key.slot : key.kind === 'added' ? `added-${key.id}` : 'wrap';
    swipeColumn = (
      <View testID="gym-swipe" style={{ flex: 1 }}>
        <View style={[{ gap: 6, paddingBottom: 4 }, column]}>
          <SwipeStrip ref={swipeTitle} pages={pages} at={shownAt} onJump={(i) => goTo(pages[i].key)} />
          {voiceLine}
        </View>
        <View style={{ flex: 1 }} {...swipePan.panHandlers}>
          {/* A new page starts at the top (keyed on it); room for the rest dock under the last item */}
          <ScrollView
            key={pageId}
            testID="gym-day-list"
            {...cardScrollProps}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[{ paddingHorizontal: 16, paddingTop: 4, gap: 8, paddingBottom: (draft.rest ? dockRoom : 0) + 24 }, column]}
          >
            {shownAt === 0 ? [gymSection, <Fragment key="swipe-warmup">{warmupRow}</Fragment>, recoveryLine] : null}
            {key.kind === 'wrap' ? (
              <Text accessibilityRole="header" style={[title, { color: t.text }]}>
                {copy['swipe.wrap']}
              </Text>
            ) : null}
            {content}
          </ScrollView>
          {restDock}
        </View>
        <View style={column}>
          <SwipeNav
            prev={pages[shownAt - 1] ?? null}
            next={pages[shownAt + 1] ?? null}
            onPrev={() => pages[shownAt - 1] && goTo(pages[shownAt - 1].key)}
            onNext={() => pages[shownAt + 1] && goTo(pages[shownAt + 1].key)}
          />
        </View>
      </View>
    );
  }

  return (
    // The frame, not the list, clears the navigation bar (as #534's frames): on the cover the list
    // ran under the bar, so at first open the "Up next" row sat under it and a tap there went Home.
    <View testID="gym-day" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flex: 1 }}>
        {/* Task COVER: a slim top bar, one line, the stop-signs button inside it (nothing floats over
            the content). Two panes use the whole width; one column stays centred. */}
        <View
          testID="gym-topbar"
          style={[
            { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 16, paddingRight: 8, minHeight: GYM_TARGET },
            // Large text on the cover: the title has the whole width (beside End workout and the
            // shield it had ~120 dp, "Session 1 · Wee.." even on two lines); the buttons go under it.
            titleOwnRow ? { flexWrap: 'wrap', justifyContent: 'flex-end', rowGap: 0 } : null,
            wide ? null : column,
          ]}
        >
          <Text
            accessibilityRole="header"
            accessibilityLabel={headerSpoken}
            testID="gym-header"
            // Two lines, never cut ("Session 1 · W.." at 2.0, deep dive #6)
            numberOfLines={2}
            maxFontSizeMultiplier={1.6}
            style={[title, { color: t.text }, titleOwnRow ? { width: '100%' } : { flex: 1 }]}
          >
            {headerText}
          </Text>
          <EndWorkoutTop onPress={finish} />
          {/* The day's one stop-signs entry, fixed so it never scrolls away mid-set, now labelled
              (deep dive, small gym items; PM, Security and QA 1), with the calm line as its hint. */}
          <StopSignsIconButton hint={copy['stop.summary']} />
        </View>
        {/* What you're on, one line that never scrolls away: "Goblet squat · Set 1 of 3". Always laid
            out (empty when the day is done), so its text changing never moves the list. */}
        <View testID="gym-now-bar" style={[{ paddingHorizontal: 16, paddingBottom: 4, minHeight: 22 }, wide ? null : column]}>
          <Text
            testID="gym-now"
            accessibilityLabel={spokenText(nowText)}
            accessible
            numberOfLines={1}
            maxFontSizeMultiplier={1.6}
            style={[label, { color: t.accent, fontFamily: fonts.body600 }]}
          >
            {nowText}
          </Text>
        </View>
        {/* Gym density H: at 600 dp and up, two panes. The list of rows on the left (a tap selects
            one) and End workout at their end, the selected exercise on the right over the rest bar.
            Each pane scrolls on its own. The cover keeps one column. */}
        {wide ? (
          <View testID="gym-panes" style={{ flex: 1, flexDirection: 'row', gap: PANE_GAP, paddingHorizontal: PANE_PAD }}>
            <ScrollView
              testID="gym-day-list"
              keyboardShouldPersistTaps="handled"
              style={{ width: listWidth, flexGrow: 0, flexShrink: 0 }}
              contentContainerStyle={{ paddingTop: 8, gap: 8, paddingBottom: PANE_BOTTOM }}
            >
              {gymSection}
              {warmupRow}
              {recoveryLine}
              {order.flatMap((slot) => {
                const exIdx = DAY.findIndex((x) => x.slot === slot);
                const skipped = skippedRow(exIdx);
                return skipped ? [skipped] : [supersetLine(slot), exerciseRow(exIdx, slot === expanded)];
              })}
              {addedList.map((a) => addedRow(a, a.id === openAddedId))}
              {notSetUpList.map((a) => notSetUpRow(a))}
              {addLiftRow}
              {finisherRow}
              {extraRow}
              {finishButton}
              {finishBlock}
            </ScrollView>
            <View testID="gym-pane" style={{ flex: 1 }}>
              {/* A new selection starts at the top of the pane (keyed on it). Room for the footer
                  (the rest bar) under the last item at all times, so a rest never moves the card
                  and nothing hides under the footer. */}
              <ScrollView
                key={expanded ?? openAddedId ?? 'none'}
                testID="gym-pane-scroll"
                {...cardScrollProps}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingTop: 8, gap: 12, paddingBottom: dockRoom + PANE_BOTTOM }}
              >
                {shownCard}
              </ScrollView>
              {paneFooter}
            </View>
          </View>
        ) : swipeColumn ? (
          swipeColumn
        ) : (
          <View testID="gym-column" style={{ flex: 1 }}>
            {/* Every card and row is a direct child of the content container, so
                maintainVisibleContentPosition keeps what's on screen in place when a card above it
                collapses (the list advancing after a rest never yanks it). */}
            <ScrollView
              testID="gym-day-list"
              {...cardScrollProps}
              keyboardShouldPersistTaps="handled"
              maintainVisibleContentPosition={MAINTAIN_POSITION}
              contentContainerStyle={[{ paddingHorizontal: 16, paddingTop: 4, gap: 8, paddingBottom: dockRoom + 48 }, column]}
            >
              {gymSection}
              {warmupRow}
              {recoveryLine}
              {/* In the day's order ("Do later" moves a slot; exIdx stays the program index). Only one
                  exercise is expanded (gym density A); the others are one row each. A slot not possible
                  here (or skipped for this session) is its own collapsed row. */}
              {order.flatMap((slot) => {
                const exIdx = DAY.findIndex((x) => x.slot === slot);
                const skipped = skippedRow(exIdx);
                if (skipped) return pageOnly ? [] : [skipped];
                // Task QW: the finished lifts fold into one row above the open card.
                if (folded.includes(slot)) return slot === foldAt ? [foldBlock] : [];
                // Task ONEPAGE: the "Up next" line under the open card.
                const line = supersetLine(slot);
                if (slot === expanded) return [...(slot === foldAt ? [foldBlock] : []), ...(line ? [line] : []), card, ...(upNext ? [upNext] : [])];
                return pageOnly ? [] : [...(line ? [line] : []), exerciseRow(exIdx)];
              })}
              {/* Added lifts (lift library), in the order added, then "Add a lift" */}
              {addedList.flatMap((a) => (a.id === openAddedId ? [addedCard, ...(upNext ? [upNext] : [])] : pageOnly ? [] : [addedRow(a)]))}
              {pageOnly ? null : notSetUpList.map((a) => notSetUpRow(a))}
              {pageOnly ? null : addLiftRow}
              {pageOnly ? null : finisherRow}
              {pageOnly ? null : extraRow}
              {/* With one exercise at a time the list is only the open card, so its end is right
                  under it: End workout is left out there (the top bar has it) until every row shows. */}
              {pageOnly ? null : finishButton}
              {finishBlock}
            </ScrollView>
            {restDock}
          </View>
        )}
      </View>

      {liftPickerOpen ? (
        <LiftPickerSheet
          // A safeties downgrade on the gym since Start applies at once; an upgrade waits for the next session
          equipment={gateEquip}
          hide={inSessionIds(draft)}
          gymName={gym?.name ?? null}
          onClose={() => setLiftPickerOpen(false)}
          onPick={(id, opts) => pickWithNote(id, opts ?? {})}
        />
      ) : null}
      {/* #1004: a repeat kept its library swap pending the rack question; asked once, at the start */}
      {(() => {
        const asking = rackAskOffers(draft);
        if (asking.length === 0) return null;
        const lift = liftAsExercise(asking[0]!.lift)?.name ?? '';
        const answer = (yes: boolean) => {
          if (yes) {
            const live = findGym(db, draftRef.current.gymClientId);
            if (live) {
              try {
                updateGym(db, live.clientId, { equipment: withRackSafeties(live.equipment, live.preset ?? null) });
                bumpGymEdits((n) => n + 1);
              } catch {
                useGymsNotice.getState().show({ message: gymsCopy['gyms.saveFailed'] });
              }
            }
          }
          update((d) => answerRackAsk(d, yes, last));
        };
        return (
          // Closed without an answer: as Not sure, the slot's own lift (never left waiting)
          <AdaptiveSheet open onClose={() => answer(false)} cover="bottom" inner="side" title={gymsCopy['equip.rack.label']} testID="repeat-rack">
            <View testID="repeat-rack-body" style={{ gap: 12 }}>
              <Text style={[body, { color: t.text }]}>{fmt('picker.safeties.ask', { lift })}</Text>
              <GymButton testID="repeat-rack-yes" label={gymsCopy['equip.rack.yes']} onPress={() => answer(true)} />
              <GymButton testID="repeat-rack-no" label={gymsCopy['equip.rack.no']} onPress={() => answer(false)} />
              <GymButton testID="repeat-rack-notSure" label={gymsCopy['equip.attr.notSure']} onPress={() => answer(false)} />
            </View>
          </AdaptiveSheet>
        );
      })()}
      <AdaptiveSheet
        open={tierNoteFor !== null}
        onClose={() => setTierNoteFor(null)}
        cover="bottom"
        inner="side"
        // "Before your first {lift}" only for a first time; a lift done before: "Before your {lift} today"
        title={tierNoteFor ? fmt(last[tierNoteFor.id] ? 'tierNote.kept.title' : 'tierNote.barbell.title', { lift: liftAsExercise(tierNoteFor.id)?.name ?? tierNoteFor.id }) : ''}
        testID="tier-note"
      >
        {tierNoteFor ? (
          <View testID="tier-note-body" style={{ gap: 12 }}>
            <Text style={[body, { color: t.text }]}>{copy['tierNote.barbell.body']}</Text>
            {readiness?.tier === 'refer' ? (
              <Text testID="tier-note-refer" style={[body, { color: t.text }]}>
                {copy['tierNote.barbell.refer']}
              </Text>
            ) : null}
            <Text style={[body, { color: t.text }]}>{copy['tierNote.barbell.breath']}</Text>
            {(() => {
              const add = (
                <GymButton
                  key="add"
                  testID="tier-note-add"
                  primary={readiness?.tier !== 'refer'}
                  label={copy['tierNote.barbell.add']}
                  onPress={() => {
                    const p = tierNoteFor;
                    setTierNoteFor(null);
                    if (p.swap) doSwapCatalogue(p.swap.slot, p.id, p.swap.reason, p.opts.rackSafeties === true);
                    else addPicked(p.id, p.opts);
                  }}
                />
              );
              const other = (
                <GymButton
                  key="other"
                  testID="tier-note-other"
                  primary={readiness?.tier === 'refer'}
                  label={copy['tierNote.barbell.other']}
                  onPress={() => {
                    const p = tierNoteFor;
                    setTierNoteFor(null);
                    if (p.swap) setSwapFor(p.swap.slot);
                    else setLiftPickerOpen(true);
                  }}
                />
              );
              // Refer: Pick another first in focus order (§3.3)
              return readiness?.tier === 'refer' ? [other, add] : [add, other];
            })()}
          </View>
        ) : null}
      </AdaptiveSheet>
      <AdaptiveSheet
        open={keptNoteFor !== null && tierNoteFor === null && keepAsk === null}
        // Closed without an answer: it was shown, and the lift stays as it is
        onClose={() => keptNoteFor && settleKeptNote(keptNoteFor, false)}
        cover="bottom"
        inner="side"
        title={keptNoteFor ? fmt('tierNote.kept.title', { lift: liftAsExercise(keptNoteFor)?.name ?? keptNoteFor }) : ''}
        testID="kept-tier-note"
      >
        {keptNoteFor ? (
          <View testID="kept-tier-note-body" style={{ gap: 12 }}>
            <Text style={[body, { color: t.text }]}>{copy['tierNote.barbell.body']}</Text>
            {readiness?.tier === 'refer' ? (
              <Text testID="kept-tier-note-refer" style={[body, { color: t.text }]}>
                {copy['tierNote.barbell.refer']}
              </Text>
            ) : null}
            <Text style={[body, { color: t.text }]}>{copy['tierNote.barbell.breath']}</Text>
            {(() => {
              const keep = (
                <GymButton key="keep" testID="kept-tier-note-keep" primary={readiness?.tier !== 'refer'} label={copy['tierNote.kept.keep']} onPress={() => settleKeptNote(keptNoteFor, false)} />
              );
              const skip = (
                <GymButton key="skip" testID="kept-tier-note-skip" primary={readiness?.tier === 'refer'} label={copy['tierNote.kept.skip']} onPress={() => settleKeptNote(keptNoteFor, true)} />
              );
              // Refer: Skip it today first in focus order (as Pick another, §3.3)
              return readiness?.tier === 'refer' ? [skip, keep] : [keep, skip];
            })()}
          </View>
        ) : null}
      </AdaptiveSheet>
      <AdaptiveSheet
        open={keepAsk !== null}
        onClose={() => setKeepAsk(null)}
        cover="bottom"
        inner="side"
        title={keepAsk ? fmt('keep.ask', { lift: liftAsExercise(keepAsk)?.name ?? keepAsk }) : ''}
        testID="keep-ask"
      >
        {keepAsk ? (
          <View style={{ gap: 8 }}>
            {/* Just today is the default and first in focus order (design, copy deck) */}
            <GymButton testID="keep-today" primary label={copy['keep.today']} onPress={() => setKeepAsk(null)} />
            <GymButton testID="keep-keep" label={copy['keep.keep']} onPress={() => keepPicked(keepAsk)} />
          </View>
        ) : null}
      </AdaptiveSheet>
      <AdaptiveSheet
        open={addedMoreFor !== null}
        onClose={() => setAddedMoreFor(null)}
        cover="bottom"
        inner="side"
        title={addedMoreFor ? (liftAsExercise(addedMoreFor)?.name ?? addedMoreFor) : ''}
        testID={`added-more-${addedMoreFor ?? 'none'}`}
        returnFocusRef={moreButton}
      >
        {addedMoreFor ? (
          <View style={{ gap: 8 }}>
            {draft.added?.find((a) => a.id === addedMoreFor)?.sets.some((s) => s.done) ? (
              <Muted testID="added-more-logged">{copy['lift.menu.removeToday.logged']}</Muted>
            ) : (
              <MenuItem
                testID={`added-remove-${addedMoreFor}`}
                icon="remove_circle_outline"
                text={copy['lift.menu.removeToday']}
                hint={copy['lift.menu.removeToday.hint']}
                onPress={() => {
                  const id = addedMoreFor;
                  setAddedMoreFor(null);
                  setAddedPick(null);
                  update((d) => removeAddedLift(d, id));
                }}
              />
            )}
            {draft.added?.find((a) => a.id === addedMoreFor)?.kept ? (
              <MenuItem
                testID={`added-stop-${addedMoreFor}`}
                icon="event_busy"
                text={copy['lift.menu.stopAdding']}
                hint={copy['lift.menu.stopAdding.hint']}
                onPress={() => stopAdding(addedMoreFor)}
              />
            ) : null}
            <GymButton testID="added-more-close" label={copy['stop.close']} onPress={() => setAddedMoreFor(null)} />
          </View>
        ) : null}
      </AdaptiveSheet>
      <StopSignsSheet
        open={firstStops}
        onClose={() => {
          markStopSignsSeen();
          setFirstStops(false);
        }}
      />
      <AdaptiveSheet
        open={moreFor !== null}
        onClose={closeMore}
        cover="bottom"
        inner="anchored"
        anchor={moreFor?.anchor}
        title={moreName}
        testID={`more-menu-${moreFor?.slot ?? 'none'}`}
        returnFocusRef={moreButton}
      >
        {moreFor ? (
          <View style={{ gap: 8 }}>
            <MenuItem
              testID={`swap-open-${moreFor.slot}`}
              icon="swap_horiz"
              text={copy['lift.more.swap']}
              hint={copy['lift.more.swap.a11y.hint']}
              onPress={() => moreSwap(moreFor.slot)}
            />
            <MenuItem
              testID={`more-later-${moreFor.slot}`}
              icon="schedule"
              text={copy['lift.more.later']}
              hint={fmt('lift.more.later.a11y.hint', { machine: moreName })}
              onPress={() => moreLater(moreFor.slot)}
            />
            {morePartner !== null ? (
              <MenuItem
                testID={`more-pair-${moreFor.slot}`}
                icon="link"
                text={copy['lift.more.pair']}
                hint={fmt('lift.more.pair.a11y.hint', { partner: slotName(draft, morePartner as SlotId) })}
                onPress={() => morePair(moreFor.slot)}
              />
            ) : null}
            {morePaired !== null ? (
              <MenuItem
                testID={`more-unpair-${moreFor.slot}`}
                icon="link_off"
                text={copy['lift.more.unpair']}
                hint={fmt('lift.more.unpair.a11y.hint', { partner: pairedName(morePaired, moreFor.slot) })}
                onPress={() => moreUnpair(moreFor.slot)}
              />
            ) : null}
            <GymButton testID={`more-close-${moreFor.slot}`} label={copy['lift.more.close']} onPress={closeMore} />
          </View>
        ) : null}
      </AdaptiveSheet>
      {swapFor ? (
        <SwapSheet
          key={swapFor}
          slot={swapFor}
          draft={draft}
          gymName={gym ? gym.name : null}
          onClose={closeSwap}
          onPick={(exercise, reason) => swapPick(swapFor, exercise, reason)}
          equipment={gateEquip}
          onPickCatalogue={(id, reason, opts) => swapCatalogue(swapFor, id, reason, opts)}
          onRemove={(family) => swapRemove(swapFor, family)}
          onAddGym={(family) => swapAddGym(swapFor, family)}
          onSkip={() => swapSkip(swapFor)}
          onLater={() => swapLater(swapFor)}
          returnFocusRef={moreButton}
          plates={gymPlatesOf(gym)}
        />
      ) : null}
      {/* #964: the cover's number pad (the card's weight, or one set's reps with the set before and after) */}
      {padFor && draft.exercises[padFor.slot] ? (
        <CoverPad
          key={padFor.kind === 'weight' ? `pad-${padFor.slot}-w` : `pad-${padFor.slot}-${padFor.row}`}
          at={padFor}
          x={draft.exercises[padFor.slot]}
          machine={slotName(draft, padFor.slot)}
          onWeight={(text) => patchExercise(padFor.slot, (y) => ({ ...y, weightText: text }))}
          onReps={(row, reps) => patchExercise(padFor.slot, (y) => ({ ...y, sets: y.sets.map((r, i) => (i === row ? { ...r, reps } : r)) }))}
          onRow={(row) => setPadFor({ slot: padFor.slot, kind: 'reps', row })}
          onClose={() => setPadFor(null)}
        />
      ) : null}
      {noteFor && gym ? (
        <SetupNoteSheet
          machine={noteFor.machine}
          note={setupNoteFor(gym, noteFor.variant)}
          onSave={(text) => {
            try {
              saveSetupNote(db, gym, noteFor.variant, text);
              bumpGymEdits((n) => n + 1);
              return true;
            } catch {
              return false;
            }
          }}
          onClose={() => setNoteFor(null)}
        />
      ) : null}
      {platesFor && platesSetupOf(platesFor) ? (
        <PlatesSheet
          machine={slotName(draft, platesFor)}
          total={parseWeight(draft.exercises[platesFor].weightText)}
          setup={platesSetupOf(platesFor)!}
          onClose={() => setPlatesFor(null)}
          onUse={(weight) => {
            patchExercise(platesFor, (x) => ({ ...x, weightText: formatWeight(weight) }));
            setPlatesFor(null);
          }}
          onEditPlates={
            gym && onOpenGymEquipment
              ? () => {
                  setPlatesFor(null);
                  onOpenGymEquipment(gym.clientId);
                }
              : undefined
          }
          returnFocusRef={platesButton}
        />
      ) : null}
      {warmupSheet}
      {setWeightSheet}
      {warmupMenu}
      <ConfirmSheet
        open={finishAsk}
        title={fmt('lift.finish.confirm', { n: finishLeft, setsWord: plural(finishLeft, 'set', 'sets') })}
        confirm={copy['lift.finish.yes']}
        cancel={copy['lift.finish.no']}
        onConfirm={() => {
          setFinishAsk(false);
          doSave();
        }}
        onCancel={() => setFinishAsk(false)}
        testID="finish-confirm"
      />
      <AdaptiveSheet
        open={discardAsk}
        onClose={() => setDiscardAsk(false)}
        cover="bottom"
        inner="side"
        title={copy['lift.discard.confirm']}
        testID="discard-sheet"
        returnFocusRef={discardLink}
      >
        <View style={{ gap: 8 }}>
          {/* Discard first and higher; Keep going last, nearest the thumb (a stray second tap keeps). */}
          {/* Press and hold, the workout screen's "Hold to finish" (QA 1's re-check on #620: a second tap
              on the link ~640 ms or 1 s later still landed here; PM). A tap never discards. */}
          <HoldButton
            testID="discard-yes"
            label={copy['lift.discard.hold']}
            release={copy['lift.discard.release']}
            accessibilityLabel={copy['lift.discard.hold.a11y']}
            accessibilityHint={copy['lift.discard.hold.hint']}
            onHeld={discardNow}
          />
          <GymButton testID="discard-keep" label={copy['lift.finish.no']} onPress={keepGoing} />
        </View>
      </AdaptiveSheet>
      {/* The recovery hint's "Why?" (COMMON §3: at screen level, never in the list). */}
      {recoveryShown ? <RecoveryInfoSheet hint={recoveryShown} visible={recoveryWhy} onClose={() => setRecoveryWhy(false)} /> : null}
      {/* Above the rest bar (or the pane's footer), never over it: the voice toast's Undo sat on the
          bar's +30 s, and a tap on it went to the bar (device pass). Drawn last, so it takes its taps.
          Only while a toast shows, so nothing floats over the list otherwise. */}
      {toastShown ? (
        <View
          testID="gym-toast-layer"
          pointerEvents="box-none"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: wide || draft.rest ? dockRoom : 0, zIndex: 10, elevation: 10 }}
        >
          <GymsToastView onChange={undoToast} />
        </View>
      ) : null}
      <GymPicker
        open={pickerOpen}
        ask={returned ?? picker.ask}
        onClose={closePicker}
        gyms={pickerGyms}
        selected={draft.gymClientId}
        today={draft.localDate}
        anchor={anchor}
        onPick={pickGym}
        onAdd={addGym}
      />
      {/* A Modal is its own window: its own SafeAreaProvider measures that window's insets, so the
          check's title clears the status bar (the outer provider's insets read 0 in here; QA 1, as #302). */}
      <Modal visible={readinessOpen} animationType="slide" onRequestClose={() => setReadinessOpen(false)}>
        <SafeAreaProvider testID="readiness-modal-safe-area">
          <ReadinessFlow onDone={() => setReadinessOpen(false)} />
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

// --- pieces -------------------------------------------------------------------

/** Where a press landed, in window coordinates (an anchored menu opens there on the inner screen). */
const anchorOf = (ev?: GestureResponderEvent): Anchor | undefined =>
  ev?.nativeEvent && typeof ev.nativeEvent.pageX === 'number' ? { x: ev.nativeEvent.pageX, y: ev.nativeEvent.pageY } : undefined;

/**
 * "Saved on your phone. It'll sync when you're back online.": only while the session's op is
 * still in the outbox AND either the device is offline or a send was tried and didn't land.
 * Online with the push accepted, it never shows. It re-reads the outbox on every outbox
 * change (`outboxVersion`), so an ack after reconnecting hides it with no reload.
 */
function WillSyncLine({ db, clientId }: { db: Db; clientId: string }) {
  const online = useNetwork((s) => s.online);
  useSyncStatus((s) => s.outboxVersion);
  const { pending, attempted } = pendingOpState(db, 'workout_sessions', clientId);
  const show = pending && (online === false || attempted);
  return show ? <Muted testID="summary-will-sync">{copy['summary.saved.offline']}</Muted> : null;
}

/** Kept stable across renders: the list keeps the first visible card in place when one above it changes size. */
const MAINTAIN_POSITION = { minIndexForVisible: 0 } as const;

// paneLayout lives in its own module (Move shares it); re-exported for the gym day's importers.
export { CARD_PANE_MIN_DP, LIST_PANE_DP, LIST_PANE_MIN_DP, paneLayout, TWO_PANE_MIN_DP };
/** Room under each pane's last item, plus the navigation bar's inset (the taskbar overlays the app). */
const PANE_BOTTOM = 24;
/** Let the newly current card lay out (and TalkBack see it) before its title takes the focus. */
const CARD_FOCUS_DELAY_MS = 100;
/** After Do later from a sheet: later than the sheet's own focus return (100 ms), so the title wins. */
const CARD_FOCUS_AFTER_SHEET_MS = 250;
/** A card's head (its name beside Busy and ⋯): what must show for its top to count as in view (task QW). */
const CARD_HEAD = 64;
/** Room left above a card's top when it's brought into view. */
const CARD_TOP_GAP = 8;
/** How long a card-into-view request waits for the card's layout before it's dropped. */
const CARD_TOP_WAIT_MS = 1000;
/** How long the first open's reveal waits for the open card and its rows to be laid out. */
const FIRST_REVEAL_WAIT_MS = 2000;
/** Sessions whose gym day has had its first-open reveal, for this runtime (see tryFirstReveal). */
const firstRevealDone = new Set<string>();
/** Tests only: forget which sessions had their first-open reveal (a new runtime). */
export function resetFirstRevealForTests(): void {
  firstRevealDone.clear();
}
/** The rest dock's padding above and below the bar (the frame pads the bottom inset under it). */
const DOCK_PAD = 8;
/** Room left between the weight field and the keyboard (or the dock) when it's brought into view. */
const KEYBOARD_GAP = 8;
/** How long after the keyboard opens the field is checked again when the list stops moving, and after how long still. */
const KEYBOARD_SETTLE_MS = 1000;
const KEYBOARD_SETTLE_IDLE_MS = 120;

/**
 * Room the list keeps under its last item for the rest dock, before the dock has been measured:
 * the bar's border and padding, the 88 pt time (capped at 1.6×), the buttons under it and, at
 * large text, the words under the time too; then the dock's own padding and the bottom inset.
 * A guess on the high side; the measured height replaces it once it's larger (see GymDay).
 */
/** The right pane's footer before it has been measured: the rest bar. */
export function paneFooterEstimate(fontScale: number, bottomInset: number, width = Infinity, music = false): number {
  // Narrower than full width, the pane's rest bar is the one-row bar.
  const compact = paneLayout(width).listWidth < LIST_PANE_DP;
  const bar = compact ? restDockEstimate(fontScale, bottomInset, music) : restBarEstimate(fontScale, bottomInset, music);
  return bar;
}

/** The full rest bar (the inner pane's footer, or the cover's bar opened): the 88 time, the words and buttons. */
function restBarEstimate(fontScale: number, bottomInset: number, music = false): number {
  const large = fontScale > 1.3;
  const time = 96 * Math.min(fontScale, 1.6);
  const buttons = Math.max(GYM_TARGET, 24 * fontScale * (large ? 2 : 1) + 16);
  const words = large ? 8 + 40 * fontScale * 1.5 : 0;
  return Math.ceil(2 + 16 + time + 8 + buttons + words + musicRowEstimate(music, 8) + 2 * DOCK_PAD + bottomInset);
}

/**
 * The cover's dock (task COVER): the one-row rest bar. One 48 dp row at normal text; at large text
 * the words take their own line over the buttons. With music buttons on, their 56 dp row goes under
 * it (icons only: the same height at any text size). Its border and padding, the dock's padding and
 * the bottom inset on top. On the high side; a larger measure replaces it.
 */
export function restDockEstimate(fontScale: number, bottomInset: number, music = false): number {
  const large = fontScale > 1.3;
  const buttons = Math.max(MIN_TARGET, 18 * fontScale + 16);
  const words = large ? Math.max(MIN_TARGET, 24 * Math.min(fontScale, 1.6), 18 * fontScale) + 4 : 0;
  return Math.ceil(2 + 8 + words + buttons + musicRowEstimate(music, 4) + 2 * DOCK_PAD + bottomInset);
}

/** The music row in a rest bar: its 56 dp buttons and the bar's row gap above them; nothing when off. */
function musicRowEstimate(music: boolean, rowGap: number): number {
  return music ? GYM_TARGET + rowGap : 0;
}

/** When a rest started (+30 s moves its end and its length together, never this). */
const restStart = (r: RestState) => r.endAt - r.durationMs;

/** m:ss left of a countdown, ticking on its own (the screen around it doesn't re-render). */
function Countdown({ testID, endAt, style, accessibilityLabel, live }: {
  testID: string;
  endAt: number;
  style: TextStyle[];
  accessibilityLabel?: (left: string) => string;
  /** The countdown itself is the polite live region (the cover's one-row bar). */
  live?: boolean;
}) {
  const [now, bump] = useNow(true);
  // A new end (+30 s, a new rest) shows at once, not on the next tick.
  useEffect(() => bump(), [endAt, bump]);
  const left = formatClock(remainingMs(endAt, now));
  return (
    <Text
      testID={testID}
      maxFontSizeMultiplier={1.6}
      style={style}
      accessibilityLabel={accessibilityLabel?.(left)}
      accessibilityLiveRegion={live ? 'polite' : undefined}
    >
      {left}
    </Text>
  );
}

/**
 * The compact rest bar (gym density D): the Display-XL countdown on the left, "Rest", "of 1:30 ·
 * Next: X" and −15 s / +30 s / Skip (hold) beside it. It wraps (the buttons go under the time on the
 * 360 dp cover, and at large text), never clips.
 */
function RestBar({
  rest,
  onSub,
  onAdd,
  onSkip,
  inPane = false,
  buttonsFirst = false,
}: {
  rest: RestState;
  onSub: () => void;
  onAdd: () => void;
  onSkip: () => void;
  inPane?: boolean;
  /**
   * The cover's bar opened from its one row (task COVER, QA): −15 s, +30 s and Skip on top, the time and
   * words under them. The bar grows up from the bottom, so where the one row's words were (the tap
   * that opened it) is now the time, which closes it again; never a button.
   */
  buttonsFirst?: boolean;
}) {
  const { t } = useTheme();
  // PixelRatio, not the window hook, as for the words below: the tick doesn't subscribe the bar.
  const large = PixelRatio.getFontScale() > 1.3;
  const total = formatClock(rest.durationMs);
  const next = fmt('rest.bar.next', { exercise: rest.nextLabel });
  const buttons = (
    <>
      {/* A set basis: the bar wraps by it, so the buttons sit beside the time where about 240 dp is
          left (the inner screen) and go under it otherwise (the cover, large text). Measured by
          content they took the whole width and always wrapped. Their words wrap inside them. */}
      <View
        testID="rest-buttons"
        style={[
          buttonsFirst ? { width: '100%' } : { flexGrow: 1, flexShrink: 1, flexBasis: 240 },
          // They wrap rather than run past the bar's edge (QA on #305: at 200% on the cover the three
          // overflowed and Skip was cut off). At large text Skip (hold) takes its own full row.
          { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
        ]}
      >
        <GymButton
          testID="rest-sub"
          label={copy['rest.bar.sub']}
          accessibilityLabel={copy['rest.bar.sub.a11y']}
          onPress={onSub}
          style={{ flexGrow: 1 }}
        />
        <GymButton
          testID="rest-add"
          label={copy['rest.bar.add']}
          accessibilityLabel={copy['rest.bar.add.a11y']}
          onPress={onAdd}
          style={{ flexGrow: 1 }}
        />
        <GymButton
          testID="rest-skip"
          label={copy['rest.bar.skip']}
          accessibilityLabel={copy['rest.bar.skip.a11y']}
          onLongPress={onSkip}
          style={large ? { flexGrow: 1, flexBasis: '100%' } : { flexGrow: 1 }}
        />
      </View>
    </>
  );
  return (
    <View
      testID="rest-panel"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 12,
        rowGap: 8,
        backgroundColor: t.surfaceHi,
        borderColor: t.accentSoft,
        borderWidth: 1,
        borderRadius: radii.lg,
        // Docked at the bottom: in the right pane (two panes) it lines up with the card above it.
        marginHorizontal: inPane ? 0 : 16,
        paddingVertical: 8,
        paddingHorizontal: 12,
      }}
    >
      {buttonsFirst ? buttons : null}
      <Countdown
        testID="rest-remaining"
        endAt={rest.endAt}
        style={[displayXL, { color: t.text }]}
        accessibilityLabel={(left) => fmt('rest.bar.a11y', { 'm:ss': left, total, exercise: rest.nextLabel })}
      />
      {/* At least 96 dp of words per unit of font scale: at large text they go under the time
          instead of breaking the exercise's name mid-word. (PixelRatio, not the window hook, so
          the tick doesn't subscribe the bar to window changes.) */}
      <View testID="rest-meta" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 96, minWidth: 96 * PixelRatio.getFontScale(), gap: 2 }}>
        <Text style={[label, { color: t.accent }]}>{copy['rest.bar.title'].toUpperCase()}</Text>
        <Muted>{`${fmt('rest.bar.of', { total })} · ${next}`}</Muted>
      </View>
      {buttonsFirst ? null : buttons}
      {/* Music buttons (Settings › Gym), when on: their own row at the bar's bottom, under the time
          and its buttons, where the one-row bar has them too. Nothing when off. */}
      <MusicRow testID="rest-music" />
    </View>
  );
}

/**
 * The cover's rest bar (task COVER): one row, "Rest 0:59 · Next: Goblet squat" (the next name cut
 * with an ellipsis) beside +30 s and Skip (hold), 48 dp each. A tap on the words opens the full bar,
 * which also has −15 s (PM: not on the one row, so the next name stays readable).
 * At large text the words take their own line over the buttons; the name is still one line.
 * Its countdown is the live region and says the whole line ("Rest, 0:59 left of 1:30. Next: …").
 */
function CompactRestBar({
  rest,
  onAdd,
  onSkip,
  onExpand,
  inPane = false,
}: {
  rest: RestState;
  onAdd: () => void;
  onSkip: () => void;
  /** A tap on the words opens the full bar (the cover); none in the narrow right pane. */
  onExpand?: () => void;
  /** In the right pane's footer: it lines up with the card above it. */
  inPane?: boolean;
}) {
  const { t } = useTheme();
  const large = PixelRatio.getFontScale() > 1.3;
  const total = formatClock(rest.durationMs);
  const [before, after = ''] = copy['rest.compact'].split('{time}');
  return (
    <View
      testID="rest-panel"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 8,
        rowGap: 4,
        backgroundColor: t.surfaceHi,
        borderColor: t.accentSoft,
        borderWidth: 1,
        borderRadius: radii.lg,
        marginHorizontal: inPane ? 0 : 16,
        paddingVertical: 4,
        paddingLeft: 12,
        paddingRight: 4,
      }}
    >
      {/* Not its own screen-reader stop: the countdown (the live region) says the whole line. */}
      <Pressable
        testID="rest-expand"
        accessible={false}
        onPress={onExpand}
        disabled={!onExpand}
        style={{
          ...(large ? { width: '100%' as const } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }),
          minHeight: MIN_TARGET,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]} importantForAccessibility="no">
          {before}
        </Text>
        <Countdown
          testID="rest-remaining"
          live
          endAt={rest.endAt}
          style={[COMPACT_TIME, { color: t.text }]}
          accessibilityLabel={(left) => fmt('rest.bar.a11y', { 'm:ss': left, total, exercise: rest.nextLabel })}
        />
        <Text
          testID="rest-next"
          numberOfLines={1}
          importantForAccessibility="no"
          style={[label, { color: t.muted, flexShrink: 1, minWidth: 0 }]}
        >
          {after.replace('{machine}', rest.nextLabel)}
        </Text>
      </Pressable>
      <View testID="rest-buttons" style={{ flexDirection: 'row', gap: 4, flexShrink: 0, marginLeft: 'auto' }}>
        <GymButton
          compact
          testID="rest-add"
          label={copy['rest.bar.add']}
          accessibilityLabel={copy['rest.bar.add.a11y']}
          onPress={onAdd}
        />
        <GymButton
          compact
          testID="rest-skip"
          label={copy['rest.bar.skip.short']}
          accessibilityLabel={copy['rest.bar.skip.a11y']}
          onLongPress={onSkip}
        />
      </View>
      {/* Music buttons (Settings › Gym), when on: a row of their own under the line, centred (three 56 dp
          buttons take about 184 dp of the cover's 328). The line's +30 s and Skip keep their 48 dp. */}
      <MusicRow testID="rest-music" />
    </View>
  );
}

/** The open card's exercise name (task COVER): Space Grotesk at 22, between Headline and Title. */
export const CARD_TITLE: TextStyle = { fontFamily: fonts.numeral600, fontSize: 22, lineHeight: 28 };

/** The one-row bar's countdown: Space Grotesk at Title size, tabular. */
const COMPACT_TIME: TextStyle = { fontFamily: fonts.numeral600, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] };

/**
 * The warm-up or finisher as one row (gym density F): "Warm-up · 5 min easy bike" with Start
 * and Mark done; a tap on the words shows the explanation. Running, it shows the countdown and
 * Stop; done, "Warm-up · done 5 min" with a check (an icon and words, never colour alone).
 */
function CardioRow({
  testID,
  machine,
  text,
  lines,
  timer,
  planned,
  onStart,
  onStop,
  onDone,
  stacked = false,
  speed,
}: {
  testID: string;
  /** A treadmill walk's speed (none known: null) and its − / +; absent on any other machine. */
  speed?: { value: number | null; unit: 'mph' | 'km/h'; onStep: (dir: 1 | -1) => void };
  /** This gym's machine for the block (shared selectCardio): its "What it looks like ↗" link. */
  machine: string | null;
  text: string;
  lines: string[];
  timer: CardioTimer;
  planned: number;
  onStart: () => void;
  onStop: () => void;
  onDone: () => void;
  /** The large-text layout at any size (a narrow list pane): the words over the buttons. */
  stacked?: boolean;
}) {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  const running = timer.endAt !== null;
  const done = timer.doneMinutes !== null;
  // Task COVER: one line at normal text sizes ("Warm-up · 5 min easy bike", cut with an ellipsis
  // when it can't fit beside the buttons; the explanation under it says it whole). At large text the
  // words take the whole first line and wrap at words, and the buttons go under them.
  const large = PixelRatio.getFontScale() > 1.3 || stacked;
  return (
    <View
      testID={testID}
      style={{
        backgroundColor: running ? t.surfaceHi : t.surface,
        borderRadius: radii.lg,
        borderWidth: running ? 1 : 0,
        borderColor: t.accentSoft,
        paddingLeft: 16,
        paddingRight: 4,
        paddingVertical: 4,
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Pressable
          testID={`${testID}-toggle`}
          accessibilityRole="button"
          accessibilityLabel={spokenText(text)}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((o) => !o)}
          // At large text the words take the whole line, so a word never breaks ("Warm-up" did at 200%
          // in the list pane); the countdown, Stop and Mark done go under them. PixelRatio, not the
          // window hook, as in the rest bar.
          style={{
            ...(large ? { width: '100%' as const } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }),
            minHeight: GYM_TARGET,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {done ? <Icon name="check_circle" filled color={t.accent} /> : null}
          <Text
            testID={`${testID}-text`}
            numberOfLines={large ? undefined : 1}
            style={[label, { fontFamily: fonts.body600, color: t.text, flexShrink: 1 }]}
          >
            {text}
          </Text>
          <Icon name={open ? 'expand_less' : 'expand_more'} size={20} color={t.muted} />
        </Pressable>
        {running ? (
          <Countdown testID={`${testID}-remaining`} endAt={timer.endAt!} style={[headline, { color: t.text }]} />
        ) : null}
        {done ? null : running ? (
          <GymButton testID={`${testID}-stop`} label={copy['cardio.stop']} onPress={onStop} />
        ) : (
          <GymButton
            testID={`${testID}-start`}
            iconOnly
            icon="play_arrow"
            label={fmt('cardio.start', { 'm:ss': formatClock(planned * 60_000) })}
            onPress={onStart}
          />
        )}
        {done ? null : (
          <GymButton testID={`${testID}-done`} iconOnly icon="check" label={copy['cardio.markDone']} onPress={onDone} />
        )}
      </View>
      {/* A treadmill walk: its speed, prefilled and never required; incline is never asked for */}
      {speed ? (
        <View testID={`${testID}-speed`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 12, paddingBottom: 4 }}>
          <Text
            testID={`${testID}-speed-value`}
            accessibilityLiveRegion="polite"
            style={[label, { color: t.text, flexGrow: 1, flexShrink: 1 }]}
          >
            {speed.value === null ? copy['cardio.speed.none'] : fmt('cardio.speed', { speed: speed.value.toFixed(1), unit: speed.unit })}
          </Text>
          <GymButton testID={`${testID}-speed-down`} label="−" accessibilityLabel={copy['cardio.speed.less']} onPress={() => speed.onStep(-1)} compact />
          <GymButton testID={`${testID}-speed-up`} label="+" accessibilityLabel={copy['cardio.speed.more']} onPress={() => speed.onStep(1)} compact />
        </View>
      ) : null}
      {/* Music buttons (Settings › Gym), when on: while it runs, under the countdown and Stop. */}
      {running ? <MusicRow testID={`${testID}-music`} style={{ paddingRight: 12, paddingBottom: 4 }} /> : null}
      {open ? (
        <View testID={`${testID}-lines`} style={{ gap: 8, paddingBottom: 12, paddingRight: 12 }}>
          {lines.map((l) => (
            <Text key={l} style={[body, { color: t.muted }]}>
              {l}
            </Text>
          ))}
          {machine ? <ImageSearchLink machine={machine} name={text} testID={`${testID}-look`} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A kept lift this gym isn't set up for (lift library design, PM call 5): "Not set up at {gym}",
 * skipped today unless the equipment is added or it's done anyway. A lift behind the safeties gate
 * (the barbell back squat and bench press) asks the equipment editor's rack question instead of
 * offering "Do it anyway": only Yes marks the rack (Security and the PM on #773).
 */
function NotSetUpRow({
  id,
  name,
  gymName,
  gated,
  onAddEquipment,
  onAnyway,
}: {
  id: string;
  name: string;
  gymName: string;
  gated: boolean;
  onAddEquipment: (rackSafeties: boolean) => void;
  onAnyway: () => void;
}) {
  const { t } = useTheme();
  const [step, setStep] = useState<'row' | 'rack' | 'no'>('row');
  return (
    <View testID={`notsetup-${id}`} style={{ gap: 8, padding: 16, borderRadius: radii.lg, backgroundColor: t.surface }}>
      <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{name}</Text>
      <Text style={[label, { color: t.text }]}>{fmt('lift.notSetUp', { gym: gymName })}</Text>
      {step === 'row' ? (
        <>
          <Muted>{copy[gated ? 'lift.notSetUp.sub.gated' : 'lift.notSetUp.sub']}</Muted>
          <GymButton testID={`notsetup-add-${id}`} label={copy['lift.notSetUp.addEquip']} onPress={() => (gated ? setStep('rack') : onAddEquipment(false))} />
          {gated ? null : <GymButton testID={`notsetup-anyway-${id}`} label={copy['lift.notSetUp.anyway']} onPress={onAnyway} />}
        </>
      ) : step === 'rack' ? (
        <>
          <Text accessibilityRole="header" style={[body, { color: t.text }]}>
            {gymsCopy['equip.rack.label']}
          </Text>
          <GymButton testID={`notsetup-rack-yes-${id}`} label={gymsCopy['equip.rack.yes']} onPress={() => onAddEquipment(true)} />
          <GymButton testID={`notsetup-rack-no-${id}`} label={gymsCopy['equip.rack.no']} onPress={() => setStep('no')} />
          <GymButton testID={`notsetup-rack-notSure-${id}`} label={gymsCopy['equip.attr.notSure']} onPress={() => setStep('no')} />
        </>
      ) : (
        <Muted testID={`notsetup-why-${id}`}>{copy['picker.safeties.why']}</Muted>
      )}
    </View>
  );
}

/** "Add a lift" (lift library): a full-width row that opens the picker. */
function AddLiftRow({ onPress }: { onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID="add-lift"
      accessibilityRole="button"
      accessibilityLabel={copy['lift.add.row']}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        borderRadius: radii.lg,
        borderWidth: 1,
        borderColor: t.border,
        backgroundColor: t.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name="add" color={t.accent} />
      <Text style={[body, { color: t.text, fontFamily: fonts.body600, flexShrink: 1 }]}>{copy['lift.add.row']}</Text>
    </Pressable>
  );
}

/**
 * The optional core and stretch extra's row (gym-extras.md §1): "Extra: core and stretch · about 8
 * min" over "Optional. Doesn't count as a session.", a chevron, one 56 dp row. Spoken as one label
 * with both lines. A tap opens the extra's own screen; nothing here reads or changes the session.
 */
function ExtraRow({ onPress, stacked = false }: { onPress: () => void; stacked?: boolean }) {
  const { t } = useTheme();
  const large = PixelRatio.getFontScale() > 1.3 || stacked;
  return (
    <Pressable
      testID="extra-row"
      accessibilityRole="button"
      accessibilityLabel={fmt('extra.row.a11y', { min: EXTRA_MINUTES })}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        backgroundColor: t.surface,
        borderRadius: radii.lg,
        paddingLeft: 16,
        paddingRight: 12,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          testID="extra-row-text"
          numberOfLines={large ? undefined : 1}
          style={[label, { fontFamily: fonts.body600, color: t.text }]}
        >
          {fmt('extra.row', { min: EXTRA_MINUTES })}
        </Text>
        <Muted testID="extra-row-sub">{copy['extra.row.sub']}</Muted>
      </View>
      <Icon name="chevron_right" size={22} color={t.muted} />
    </Pressable>
  );
}

/**
 * Whether Do later moved `slot` behind the others: a slot that comes later in the program sits
 * before it in the day's order. (Nothing moved: program order, so never.)
 */
function movedLater(order: SlotId[], slot: SlotId, day: readonly ExerciseInfo[] = SLOT_EXERCISES): boolean {
  const program = (s: SlotId) => day.findIndex((x) => x.slot === s);
  const at = order.indexOf(slot);
  return order.slice(0, at).some((s) => program(s) > program(slot));
}


/**
 * Whether a collapsed row's words, weight and Start now cue fit on one line (task COVER, QA): a
 * estimate from the characters (about 7.2 dp each at Body, 6 at Label, times the font scale; read
 * off the emulator's cover), since a row can't measure its words before it's laid out. When they don't, the weight and
 * cue go under the name, so the name keeps the width and wraps at words only.
 */
export function rowFits({
  text,
  trailing,
  startable,
  cueWords,
  chevron,
  rowWidth,
  fontScale = PixelRatio.getFontScale(),
}: {
  text: string;
  trailing: string | null;
  startable: boolean;
  cueWords: boolean;
  chevron: boolean;
  rowWidth: number;
  fontScale?: number;
}): boolean {
  const fs = Math.max(1, fontScale);
  // The row's padding (16 + 12) and border (2 + 2), the status icon and its gap.
  let used = 32 + 24 + 12 + text.length * 7.2 * fs;
  if (trailing) used += 12 + trailing.length * 6 * fs;
  if (startable) used += 12 + 24 + (cueWords ? 2 + copy['lift.row.start'].length * 6 * fs : 0);
  if (chevron) used += 12 + 22;
  return used <= rowWidth;
}

/**
 * The cover's finished lifts as one row (task QW): "3 done · Leg press, Chest press, Seated row",
 * a filled check and the words (never colour alone), one line cut with an ellipsis at normal text
 * and wrapping at words at large text. As tall as an exercise row (64 dp), so it takes a finished
 * row's place without moving anything. One screen-reader stop: "3 lifts done: …. Show them".
 */
function FoldRow({ names, open, largeText, onToggle }: { names: string[]; open: boolean; largeText: boolean; onToggle: () => void }) {
  const { t } = useTheme();
  const n = names.length;
  const list = names.join(', ');
  return (
    <Pressable
      testID="fold-done"
      accessibilityRole="button"
      accessibilityLabel={fmt(open ? 'lift.fold.a11y.hide' : 'lift.fold.a11y.show', { n, liftWord: liftWord(n), names: list })}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingLeft: 16,
        paddingRight: 12,
        paddingVertical: 8,
        borderRadius: radii.lg,
        backgroundColor: t.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name="check_circle" filled color={t.accent} />
      <Text
        testID="fold-done-text"
        numberOfLines={largeText ? undefined : 1}
        style={[body, { fontFamily: fonts.body600, color: t.text, flexGrow: 1, flexShrink: 1, minWidth: 0 }]}
      >
        {fmt('lift.fold', { n, names: list })}
      </Text>
      <Icon testID="fold-done-chevron" name={open ? 'expand_less' : 'expand_more'} size={22} color={t.muted} />
    </Pressable>
  );
}

/**
 * End workout in the gym day's top bar (owner feedback 2026-12-07): a compact text button, a 56 dp
 * target (gym mode). It never shrinks: at large text the header's one line gives way. The same action as the button at the end of the list:
 * the voice poll, then the sets-left confirm.
 */
function EndWorkoutTop({ onPress }: { onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID="end-workout"
      accessibilityRole="button"
      accessibilityLabel={copy['lift.finish']}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        minWidth: GYM_TARGET,
        flexShrink: 0,
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: radii.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text maxFontSizeMultiplier={1.6} style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>
        {copy['lift.finish']}
      </Text>
    </Pressable>
  );
}

/**
 * Task ONEPAGE: the one line under the open card while the cover shows one exercise at a time,
 * "Up next: Chest press · 3 more". One stop for the screen reader; a tap shows every exercise, and
 * the line then reads "Show one exercise". As tall as the fold row's target class (56 dp, gym mode).
 */
function UpNextLine({
  name,
  more,
  open,
  largeText,
  onToggle,
}: {
  name: string;
  /** The lifts with a set left after `name`. */
  more: number;
  open: boolean;
  largeText: boolean;
  onToggle: () => void;
}) {
  const { t } = useTheme();
  const text = open ? copy['gym.showOne'] : more > 0 ? fmt('gym.upNext', { name, k: more }) : fmt('gym.upNext.last', { name });
  const spoken = open
    ? copy['gym.showOne']
    : more > 0
      ? fmt('gym.upNext.a11y', { name, k: more })
      : fmt('gym.upNext.last.a11y', { name });
  return (
    <Pressable
      testID="up-next"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingLeft: 16,
        paddingRight: 12,
        paddingVertical: 8,
        borderRadius: radii.lg,
        borderWidth: 1,
        borderColor: t.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={open ? 'view_agenda' : 'skip_next'} color={t.muted} />
      <Text
        testID="up-next-text"
        numberOfLines={largeText ? undefined : 1}
        style={[body, { color: t.text, flexGrow: 1, flexShrink: 1, minWidth: 0 }]}
      >
        {text}
      </Text>
      <Icon testID="up-next-chevron" name={open ? 'expand_less' : 'expand_more'} size={22} color={t.muted} />
    </Pressable>
  );
}

/**
 * An exercise that isn't the open one (gym density A): one ~64 dp row, "Leg press · 2 of 2 ·
 * 90 lb". Done shows a check icon and the words; a row not started yet shows its weight on the
 * right. A tap opens it.
 */
function ExerciseRow({
  index,
  week,
  required,
  draft: x,
  later,
  selected,
  startable = false,
  largeText = false,
  rowWidth,
  onOpen,
  lift,
  badge,
}: {
  /**
   * An added lift (lift library): the catalogue lift this row shows instead of the slot at `index`.
   * It's never swapped, so its name is its own.
   */
  lift?: ExerciseInfo;
  /** "Added" or "Kept", in words beside the name (an added lift). */
  badge?: string;
  index: number;
  week: number;
  /** A repeat's or the lighter version's working-set count for this slot (draftRequired); absent: the plan week's. */
  required?: number;
  draft: SlotDraft;
  /** Moved by Do later and not started: "{machine} · later". */
  later: boolean;
  /**
   * Two panes (gym density H): whether the right pane shows this exercise. Undefined in one column,
   * where a tap expands the row in place.
   */
  selected?: boolean;
  /** A tap makes it the current exercise (Start now): it has a required set left and isn't open. */
  startable?: boolean;
  /** Large text: the Start now cue is its icon only, so the name keeps its room. */
  largeText?: boolean;
  /** The row's width (the cover's column, or the list pane): whether the weight and cue fit beside the name. */
  rowWidth: number;
  onOpen: () => void;
}) {
  const { t } = useTheme();
  const e = lift ?? SLOT_EXERCISES[index];
  const variantId = x.exercise ?? e.id;
  const swap = x.exercise && x.exercise !== e.id ? (swapInfo(x.exercise, e.slot) ?? undefined) : undefined;
  const name = swap ? swap.name : e.name;
  const requiredSets = required ?? setsFor({ planWeek: week, exercise: e.id, lighterWeek: false }).requiredSets;
  const doneN = x.sets.filter((s) => s.done && !s.warmup).length;
  // Its required working sets all done (a warm-up left unticked never keeps a lift open).
  const allDone = !requiredWorkingLeft(x.sets, requiredSets);
  const state = allDone ? 'done' : doneN > 0 ? 'partial' : later ? 'later' : 'next';
  const weight = rowWeight(x, variantId);
  const spokenW = rowWeight(x, variantId, true);
  // Sets added past the required ones ("+ 2nd set (optional)"). With any, a done or partial row
  // counts the required sets and names the added ones: "Leg press · 1 of 1 · +1 optional · 25 lb".
  const added = x.sets.filter((s) => !s.warmup && s.setIndex > requiredSets);
  const optional =
    added.length > 0
      ? fmt(added.every((s) => s.done) ? 'lift.row.optional.countDone' : 'lift.row.optional.count', { n: added.length })
      : null;
  const sets = state === 'done' && !optional ? Math.max(requiredSets, doneN) : requiredSets;
  const reqDone = optional ? doneN - added.filter((s) => s.done).length : doneN;
  // The selected row beside its card (two panes) says which set is up: "Leg press · set 1 of 2".
  const current = selected === true && state !== 'done';
  const rowText = (weight: string | null) =>
    current
      ? fmt('lift.row.current', { machine: name, n: Math.min(doneN + 1, sets), sets })
      : state === 'next'
        ? fmt('lift.row.next', { machine: name, sets, setsWord: plural(sets, 'set', 'sets') })
        : state === 'later'
          ? fmt('lift.row.later', { machine: name })
          : optional
            ? weight
              ? fmt('lift.row.optional', { machine: name, n: reqDone, sets, optional, weight })
              : fmt('lift.row.optional.noWeight', { machine: name, n: reqDone, sets, optional })
            : weight
              ? fmt(state === 'done' ? 'lift.row.done' : 'lift.row.partial', { machine: name, n: doneN, sets, weight })
              : fmt('lift.row.noWeight', { machine: name, n: doneN, sets });
  const text = rowText(weight);
  // The screen reader hears the status without the name twice, and the unit in words:
  // "Leg press, 2 of 2 · 90 pounds. Tap to open."
  const status = rowText(spokenW).slice(name.length + ' · '.length);
  // A moved row is spoken as "Moved to later", not the bare "later" the row shows (PM)
  const spokenStatus = state === 'later' ? copy['lift.row.later.spoken'] : status;
  const trailing = state === 'next' || state === 'later' ? weight : null;
  // One column: a chevron that expands the row in place. Two panes: the selected row is outlined and
  // points at its pane (an outline and an arrow, not colour alone); the others have no arrow.
  const twoPane = selected !== undefined;
  const chevron = startable ? null : twoPane ? (selected ? 'chevron_right' : null) : 'expand_more';
  const machine = swap ? `${name}, ${fmt('lift.swap.instead', { machine: e.name })}` : name;
  const icon = { done: 'check_circle', partial: 'timelapse', later: 'schedule', next: 'radio_button_unchecked' }[state];
  // The weight and the Start now cue (the icon alone at large text), never colour alone.
  const meta =
    trailing || startable ? (
      <>
        {trailing ? <Muted testID={`row-weight-${e.id}`}>{trailing}</Muted> : null}
        {startable ? (
          <View testID={`row-start-${e.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 }}>
            <Icon name="play_arrow" size={22} color={t.accent} />
            {largeText ? null : <Text style={[label, { color: t.accent }]}>{copy['lift.row.start']}</Text>}
          </View>
        ) : null}
      </>
    ) : null;
  const metaBelow = meta !== null && !rowFits({ text, trailing, startable, cueWords: !largeText, chevron: chevron !== null, rowWidth });
  return (
    <View testID={`machine-${e.id}`}>
      <Pressable
        testID={`row-${e.id}`}
        accessibilityRole="button"
        accessibilityLabel={
          startable && swap
            ? fmt('lift.row.start.swap.a11y', { machine: name, planned: e.name, status: spokenStatus })
            : fmt(startable ? 'lift.row.start.a11y' : 'lift.row.a11y', { machine: badge ? `${machine}, ${badge}` : machine, status: spokenStatus })
        }
        accessibilityState={twoPane ? { selected } : { expanded: false }}
        onPress={onOpen}
        style={({ pressed }) => ({
          minHeight: 64,
          borderWidth: twoPane ? 2 : 0,
          borderColor: selected ? t.accent : 'transparent',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingLeft: 16,
          paddingRight: 12,
          paddingVertical: 8,
          borderRadius: radii.lg,
          backgroundColor: selected ? t.surfaceHi : t.surface,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <Icon name={icon} filled={state === 'done'} color={state === 'done' ? t.accent : t.muted} />
        {/* The name has the row first (QA: beside "40 lb of help" and Start now, "Assisted pull-up
            machine" broke mid-word in the 300 dp list). When the weight and the cue don't fit beside
            it they go on a line under it; the name then wraps at words only. */}
        <View testID={`row-main-${e.id}`} style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 }}>
          <Text testID={`row-text-${e.id}`} style={[body, { fontFamily: fonts.body600, color: t.text, flexShrink: 1, minWidth: 0 }]}>
            {text}
          </Text>
          {badge ? <Muted testID={`row-badge-${e.id}`}>{badge}</Muted> : null}
          {metaBelow && meta ? (
            <View testID={`row-meta-${e.id}`} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
              {meta}
            </View>
          ) : null}
        </View>
        {metaBelow ? null : meta}
        {chevron ? (
          <Icon testID={`row-chevron-${e.id}`} name={chevron} size={22} color={selected ? t.accent : t.muted} />
        ) : null}
      </Pressable>
    </View>
  );
}

export { hintFor } from './progress';

export { hintCopyKey, lastLine } from './progress';

/** The hint line's icon: `pause_circle` (hold) for start light, which keeps last time's weight; else the arrow. */
export function hintIcon(hint: string): string {
  return hint === copy['hint.startLight'] || hint === copy['hint.startLight.assist'] ? 'pause_circle' : 'trending_up';
}

const boxOf = (ev: LayoutChangeEvent): Box => ({ y: ev.nativeEvent.layout.y, height: ev.nativeEvent.layout.height });

/** The Plates button's target: its words (18 dp tall) plus this make at least 48 × 48 dp, with no padding. */
export const PLATES_HIT_SLOP = { top: 15, bottom: 15, left: 12, right: 12 };

/**
 * The warm-ups' one row (warm-up ramp): "Warm-up · 45 × 8 ✓ → 70 × 4 ✓". The numbers open the
 * warm-up sheet; each warm-up has its own tick. Its height is today's warm-up row's: the label as
 * before (its own line at large text), then one line of targets that never wraps (a long number
 * wraps inside its own target instead), at least GYM_TARGET tall. Two warm-ups use 48 dp ticks so both fit on
 * the cover's 360 dp column at 1×.
 */
function WarmupRow({
  exId,
  name,
  rowIndex,
  indices,
  sets,
  weights,
  unit,
  stacked,
  onAdjust,
  onToggle,
  adjustRef,
  onLayout,
  onMore,
  moreRef,
  activeSet,
  activeTickRef,
}: {
  /** The card's active set (its first not done) and its tick's ref, for the first open's focus. */
  activeSet?: number;
  activeTickRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The label's menu (Make it a working set, Remove this warm-up). */
  onMore?: () => void;
  moreRef?: RefObject<ComponentRef<typeof View> | null>;
  exId: string;
  name: string;
  rowIndex: number;
  indices: number[];
  sets: DraftSet[];
  weights?: number[];
  unit: WeightUnit;
  stacked: boolean;
  onAdjust?: (setIdx: number) => void;
  onToggle: (setIdx: number) => void;
  adjustRef?: RefObject<ComponentRef<typeof View> | null>;
  onLayout: (ev: LayoutChangeEvent) => void;
}) {
  const { t } = useTheme();
  const two = indices.length > 1;
  // The label line's laid-out height at large text: its slop makes up the rest of 48 dp.
  const [labelH, setLabelH] = useState<number | null>(null);
  const anyDone = indices.some((i) => sets[i].done);
  const allDone = indices.every((i) => sets[i].done);
  const anyVoice = indices.some((i) => sets[i].byVoice);
  return (
    <View
      testID={`set-${exId}-${rowIndex}`}
      onLayout={onLayout}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        padding: 4,
        paddingLeft: 8,
        borderRadius: radii.md,
        backgroundColor: allDone || (!two && anyDone) ? t.surfaceHi : t.surface2,
      }}
    >
      {/* The label opens the row's menu (⋯): its own target, in the label's place, so the row is
          as wide and as tall as before. At 1× it fills the label's column, the row's height (the ⋯
          under the word); at large text it is the label's own line, the ⋯ after the word, and a slop
          above and below (half of what the line is short of 48 dp, measured: Android's nonlinear
          text scaling makes the 2.0 line about 30 dp, not 36) makes it 48 dp without moving
          anything (the targets, drawn after it, keep their own touches). */}
      <Pressable
        ref={moreRef}
        testID={`warmup-more-${exId}`}
        accessibilityRole="button"
        accessibilityLabel={fmt('warmups.more.a11y', { machine: name })}
        onPress={onMore}
        disabled={!onMore}
        hitSlop={stacked ? labelSlop(labelH) : undefined}
        onLayout={stacked ? (ev) => setLabelH(ev.nativeEvent.layout.height) : undefined}
        style={({ pressed }) => [
          stacked
            ? { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 4 }
            : { flex: 1, minWidth: SET_LABEL_MIN, alignSelf: 'stretch', minHeight: MIN_TARGET, justifyContent: 'center' },
          { opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Text
          testID={`set-label-${exId}-${rowIndex}`}
          accessibilityLabel={copy['lift.warmupSet']}
          // At least as wide as "Warm-up", so the word never breaks (it did as "Warm-up set").
          // At large text it shrinks from the full line to leave the ⋯ its place at the end.
          style={[label, { color: t.muted }, stacked ? { width: '100%', flexShrink: 1 } : { flex: 1, minWidth: SET_LABEL_MIN }]}
        >
          {copy['lift.warmupSet.short']}
          {anyVoice ? <VoiceGlyph testID={`voice-${exId}-${rowIndex}`} /> : null}
        </Text>
        {onMore ? <Icon name="more_horiz" size={18} color={t.muted} /> : null}
      </Pressable>
      {/* box-none: the row itself takes no touch, so the label's slop reaches into it between its
          buttons (the buttons, drawn after the label, keep theirs). */}
      <View
        testID={`warmup-targets-${exId}`}
        pointerEvents="box-none"
        style={{ flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', gap: 4, minHeight: GYM_TARGET, flexShrink: 1 }}
      >
        {indices.map((i, k) => {
          const s = sets[i];
          const w = weights?.[i] ?? 0;
          const n = k + 1;
          return (
            <Fragment key={`w${n}`}>
              {k > 0 ? (
                <Text accessible={false} importantForAccessibility="no" style={[label, { color: t.muted }]}>
                  →
                </Text>
              ) : null}
              <Pressable
                ref={adjustRef && k === 0 ? adjustRef : undefined}
                testID={`warmup-adjust-${exId}-${i}`}
                accessibilityRole="button"
                accessibilityLabel={warmupSpoken(n, w, s.reps, unit)}
                accessibilityHint={copy['warmups.adjust.hint']}
                onPress={onAdjust ? () => onAdjust(i) : undefined}
                style={({ pressed }) => ({
                  minHeight: MIN_TARGET,
                  minWidth: MIN_TARGET,
                  flexShrink: 1,
                  justifyContent: 'center',
                  alignItems: 'center',
                  paddingHorizontal: 4,
                  borderRadius: radii.md,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                {/* Never cut: a long number wraps inside its own target, which keeps the row one line
                    of targets (two label lines stay under the 56 dp row, hence the 1.5 cap). */}
                <Text
                  testID={`warmup-value-${exId}-${i}`}
                  maxFontSizeMultiplier={1.5}
                  style={[label, { color: t.accent, fontFamily: fonts.body600, textDecorationLine: 'underline' }]}
                >
                  {warmupValueText(w, s.reps)}
                </Text>
              </Pressable>
              <GymButton
                testID={`toggle-${exId}-${i}`}
                buttonRef={i === activeSet ? activeTickRef : undefined}
                iconOnly
                compact={two}
                icon={s.done ? 'check_circle' : 'radio_button_unchecked'}
                iconFilled={s.done}
                label={s.done ? copy['lift.done'] : copy['lift.notDone']}
                accessibilityLabel={`${name} ${two ? fmt('warmups.tick', { n }) : copy['lift.warmupSet']}${s.byVoice ? copy['live.byVoice.a11y'] : ''}`}
                accessibilityState={{ checked: s.done }}
                onPress={() => onToggle(i)}
              />
            </Fragment>
          );
        })}
      </View>
    </View>
  );
}

/** 4 → "4th", 11 → "11th", 21 → "21st" (Add a set past the plan's sets). */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

function MachineCard({
  index,
  week,
  required,
  sessionFull,
  draft,
  setupSeen: seen,
  last,
  atGym,
  pairedWith = null,
  holdIncrease = false,
  suggested = false,
  onWeightText,
  onStepWeight,
  onStepReps,
  onToggle,
  onAddSet,
  onOpenPad,
  onOpenMore,
  moreRef,
  testID,
  onCardLayout,
  onRowLayout,
  onWeightFocus,
  current = false,
  titleRef,
  onBusyLater,
  cardWidth,
  onOpenPlates,
  onEffort,
  setupNote,
  whyMissing,
  platesRef,
  warmupWeights,
  onAdjustWarmup,
  warmupRef,
  setWeights,
  onAdjustSet,
  setRef,
  activeTickRef,
  onWarmupMore,
  warmupMoreRef,
  lift,
  badge,
  planTarget = false,
  hintOpts,
  changedByVoice = false,
  variants,
  variantOf,
  onVariant,
  basis,
  basisShort,
}: {
  /**
   * Mixed variants (owner feedback 2026-12-16): the slot's variants (slotVariants) with names; with two
   * or more, the next set to do offers them once a working set is done ("Done as").
   */
  variants?: readonly { id: string; name: string }[];
  /** What set `i` is (or will be) done as (variantOfSet). */
  variantOf?: (setIdx: number) => string | null;
  /** Set `i` done as `id` (chooseVariant). */
  onVariant?: (setIdx: number, id: string) => void;
  /** What the weight number means ("per dumbbell", "stack"; weightBasis.ts), under the label and said with it. */
  basis?: string | null;
  /** The words shown for it on the card, where room is short ("plates only"); default `basis`. */
  basisShort?: string | null;
  /** A voice set_weight changed the weight: "Changed by Claude" under it until the next tick (mcp-voice-control.md §6). */
  changedByVoice?: boolean;
  /** An added lift (lift library): the catalogue lift this card shows instead of the slot at `index`. */
  lift?: ExerciseInfo;
  /** A custom plan's lift: the target line gives its own sets and rep range (`lift`'s), no built-in week. */
  planTarget?: boolean;
  /** A custom plan lift's rep range and progression (planHintOpts): the hint follows them. */
  hintOpts?: HintOpts;
  /** "Added" or "Kept", in words under the name (an added lift). */
  badge?: string;
  /** The active set's tick (the first set not done), for the screen reader's focus at first open. */
  activeTickRef?: RefObject<ComponentRef<typeof View> | null>;
  /** Each set's warm-up weight as shown (its own, else the suggestion); 0 for working sets. */
  warmupWeights?: number[];
  /** Each set's weight as shown and saved (setWeight): a working set's own, else the lift's. */
  setWeights?: number[];
  /** The weight on a working set's row (its set index): the set's weight sheet. */
  onAdjustSet?: (setIdx: number) => void;
  /** The set weight last pressed, for the screen reader's focus to come back to. */
  setRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The warm-up row's label: its menu (Make it a working set, Remove this warm-up). */
  onWarmupMore?: () => void;
  /** The warm-up row's label, for the screen reader's focus to come back to. */
  warmupMoreRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The numbers on a warm-up (its set index): the warm-up sheet. */
  onAdjustWarmup?: (setIdx: number) => void;
  /** The warm-up numbers last pressed, for the screen reader's focus to come back to. */
  warmupRef?: RefObject<ComponentRef<typeof View> | null>;
  /** Plate math applies (app-config `gymPlates`, the gym's `plates`, a plate-loaded machine): "Plates" beside the weight label. */
  onOpenPlates?: () => void;
  /** #950: rate a ticked working set (Easy · OK · Hard), only with the feature on. Absent: no chips. */
  onEffort?: (row: number, effort: SetEffort) => void;
  /** The lift's setup note at this gym (app-config `setupNotes` and a gym): its line, or "Add setup note". Absent: none. */
  setupNote?: { note: string | null; onPress: () => void };
  /** Why the planned lift was swapped (its gym lacks what it needs), and Gym setup to add it. */
  whyMissing?: { text: string; onSetup?: () => void };
  /** The Plates button, for the screen reader's focus to come back to. */
  platesRef?: RefObject<ComponentRef<typeof View> | null>;
  /** The card's inner width (the cover's column, or the right pane): whether the name fits beside Busy and ⋯. */
  cardWidth: number;
  /** The current exercise (Start now, else the day's order): its title says so to screen readers. */
  current?: boolean;
  /** The title, for the screen reader's focus after Start now. */
  titleRef?: RefObject<ComponentRef<typeof Text> | null>;
  /** "Busy, do later": the same action as ⋯ › Do later, in one tap. */
  onBusyLater?: () => void;
  /** Default `machine-<id>`; the right pane's card is `pane-machine-<id>` (its row keeps `machine-<id>`). */
  testID?: string;
  /** The card's y in the list, and a row's box in the card ('weight', or a set's index): GymDay keeps them in view. */
  onCardLayout?: (exId: string, y: number) => void;
  onRowLayout?: (exId: string, row: string, box: Box) => void;
  /** The weight field gained (the exercise's id) or lost (null) focus. */
  onWeightFocus?: (exId: string | null) => void;
  index: number;
  week: number;
  /** A repeat's or the lighter version's working-set count for this slot (draftRequired); absent: the plan week's. */
  required?: number;
  /**
   * The session already holds MAX_SETS sets, the most it can save: Add a set says so instead. Add a
   * set otherwise goes past the plan's sets (owner feedback 2026-12-16), up to MAX_SETS_PER_LIFT.
   */
  sessionFull: boolean;
  draft: SlotDraft;
  /** This exercise's setup was shown in an earlier saved session: "How to set up" starts closed. */
  setupSeen: boolean;
  last: LastWeight | undefined;
  /** Last time's sets are from another gym: its words for "at {gym}". */
  atGym: string | null;
  /** The lifts it's paired with this session (supersets), by name: "Paired with …". */
  pairedWith?: string | null;
  /** The session holds increases (readiness: every lift; a hurt hold, #994: its area's): an increase hint says why the weight stayed. */
  holdIncrease?: IncreaseHold;
  /** The draft pre-filled the suggestion (GymDraft.suggested): an increase or back-off line explains today's weight. */
  suggested?: boolean;
  onWeightText: (text: string) => void;
  onStepWeight: (dir: 1 | -1) => void;
  /** The ⋯ button: Swap and Do later, with where it was pressed (an anchored menu on the inner screen). */
  onOpenMore: (anchor?: Anchor) => void;
  /** The ⋯ button, for the screen reader's focus to come back to. */
  moreRef?: RefObject<ComponentRef<typeof View> | null>;
  onStepReps: (setIdx: number, dir: 1 | -1) => void;
  onToggle: (setIdx: number) => void;
  onAddSet: () => void;
  /**
   * #964, the cover screen: a tap on the weight or a set's reps opens the large number pad instead of
   * the system keyboard. Absent (the inner screen, an added lift): the field and the steppers as before.
   */
  onOpenPad?: (field: { kind: 'weight' } | { kind: 'reps'; row: number }) => void;
}) {
  const { t } = useTheme();
  const e = lift ?? SLOT_EXERCISES[index];
  const weekPlan = setsFor({ planWeek: week, exercise: e.id, lighterWeek: false });
  // A repeat: its own count is required, and adding up to it is always allowed.
  const plan = { ...weekPlan, requiredSets: required ?? weekPlan.requiredSets };
  const rir = rirFor(week);
  const working = draft.sets.filter((s) => !s.warmup).length;
  const warmups = draft.sets.flatMap((s, i) => (s.warmup ? [i] : []));
  const activeSet = draft.sets.findIndex((s) => !s.done);
  // Past the plan's sets too (each one optional), up to the lift's ceiling and the session's
  const addRefusal = working >= MAX_SETS_PER_LIFT ? 'lift' : sessionFull ? 'session' : null;
  const variantId = draft.exercise ?? e.id;
  // Weight per set: every working set shows its weight on its row, except where a move has none
  // (bodyweight and band: the lift has no weight to differ).
  const load = exerciseLoad(variantId);
  const weighted = load !== 'bodyweight' && load !== 'band';
  // "Last time": each weight's sets when they differ, or the top weight's when that list doesn't fit
  // one line of the card (PM ruling 2; measured, the estimate until then, as the Today card's line 3).
  const { fontScale } = useWindowDimensions();
  const [lastWidths, setLastWidths] = useState<Record<string, number>>({});
  const lastKey = (line: string) => `${fontScale}|${line}`;
  const lastCandidates = last ? [lastLine(last, variantId, atGym), lastLine(last, variantId, atGym, false, 'top')] : [];
  const lastForm = last ? lastLineFit(last, variantId, atGym, cardWidth, fontScale, (line) => lastWidths[lastKey(line)]) : 'sets';
  // The same line the plan preview shows (hintLine): null for a first time.
  const hintShown = hintLine({ last, variantId, holdIncrease, suggested, plan: hintOpts });
  const hintSaid = hintLine({ last, variantId, holdIncrease, suggested, spoken: true, plan: hintOpts });
  const target = planTarget
    ? fmt('lift.target.plan', { sets: plan.requiredSets, setsWord: plural(plan.requiredSets, 'set', 'sets'), min: e.repRange[0], max: e.repRange[1] })
    : week === 1
      ? copy['lift.target.week1']
      : fmt('lift.target', { sets: plan.requiredSets, rir, setsWord: plural(plan.requiredSets, 'set', 'sets') });
  // Named by the set it is (P11: after Go lighter, week 2's next set is the 2nd, not the 3rd).
  const optionalName = (n: number) =>
    n <= 2 ? copy['lift.optional2nd'] : n === 3 ? copy['lift.optional3rd'] : fmt('lift.optionalNth', { nth: ordinal(n) });
  const optionalLabel = optionalName(working + 1);
  // The pick when it isn't the slot's main exercise (a swap, or last time's choice).
  const swap = draft.exercise && draft.exercise !== e.id ? (swapInfo(draft.exercise, e.slot) ?? undefined) : undefined;
  const cues = swap ? swap.cues : e.cues;
  const [capNote, setCapNote] = useState(false);
  const [editingWeight, setEditingWeight] = useState(false);
  // Back closes the keyboard but leaves an Android field focused: hand touches back to the list then too.
  useEffect(() => {
    if (!editingWeight) return;
    const sub = Keyboard.addListener('keyboardDidHide', () => setEditingWeight(false));
    return () => sub.remove();
  }, [editingWeight]);
  // Large text: labels take their own line so the 56 dp controls keep their size (never clipped).
  const stacked = fontScale > 1.3;
  const name = swap ? swap.name : e.name;
  // Controls are named for the exercise shown; the header also says which machine was planned
  // ("Bodyweight box squat, Instead of Leg press"), as the visible line under it does.
  const instead = fmt('lift.swap.instead', { machine: e.name });
  const headerName = swap ? `${name}, ${instead}` : name;
  // The name takes its own line under Busy and ⋯ at large text, and when it wouldn't fit in two
  // lines beside them (about 12 dp a character at 22 sp; Busy, ⋯ and the gaps take about 170 dp),
  // so a long name is cut only past two full-width lines (QA/PM).
  const titleOwnLine = stacked || name.length * 12 > 2 * (cardWidth - 170);
  // #950: the chips go under the lift's last ticked working set (setEffort.ts effortRow)
  const effortRowIndex = onEffort ? effortRow(draft.sets) : -1;
  const title = (
    <Text
      ref={titleRef}
      testID={`name-${e.id}`}
      accessibilityRole="header"
      // Always set: Android keeps an old label when the prop goes back to undefined (after a gym change).
      accessibilityLabel={current ? fmt('lift.card.current.a11y', { machine: headerName }) : headerName}
      maxFontSizeMultiplier={1.6}
      // Up to two lines, wrapping at words, cut with an ellipsis only past that (QA/PM: one line cut
      // "Goblet squat to a bench" with room to spare). The header above the list stays one line.
      numberOfLines={2}
      style={[CARD_TITLE, { color: t.text, flexGrow: 1, flexShrink: 1, minWidth: 0 }]}
    >
      {name}
    </Text>
  );
  // The user's own open/close, for the exercise it was made on (a swap starts from its own default).
  // Closed until opened, the first time too (task COVER: open tips pushed the sets off the cover); a
  // never-saved exercise says so on the toggle.
  const [setupPick, setSetupPick] = useState<{ variant: string; open: boolean } | null>(null);
  const setupOpen = setupPick?.variant === variantId ? setupPick.open : false;
  const setupWords = setupOpen ? copy['lift.howTo.expanded'] : seen ? copy['lift.howTo.collapsed'] : copy['lift.howTo.collapsed.first'];

  // What the number means (1.9.1) is said with the label; its own line is for the eye. On a plate-loaded
  // machine it goes under Plates (the label's place keeps label, Plates, then it).
  const basisLine = basis ? (
    <Text testID={`weight-basis-${e.id}`} importantForAccessibility="no" style={[label, { color: t.muted }]}>
      {basisShort ?? basis}
    </Text>
  ) : null;
  // A plate-loaded lift above 1×: "plates only, not the sled" no longer fits beside the 56 dp field with
  // the label and Plates (QA 2 on #816), so it takes its own full-width line under the row
  const basisOwnLine = !!onOpenPlates && !!basis && fontScale > 1;
  // An assisted lift's number is the help (#1125)
  const weightKey = load === 'assisted' ? 'lift.weight.assist' : 'lift.weight';
  const weightLabel = (
    <Text
      testID={`weight-label-${e.id}`}
      accessibilityLabel={fmt(weightKey, { unit: spokenUnit(draft.unit) }) + (basis ? `, ${basis}` : '')}
      style={[label, { color: t.muted }, onOpenPlates ? null : stacked ? { width: '100%' } : { flex: 1, minWidth: 48 }]}
    >
      {fmt(weightKey, { unit: draft.unit })}
      {basisLine && !onOpenPlates ? <Text>{'\n'}</Text> : null}
      {onOpenPlates ? null : basisLine}
    </Text>
  );

  // How to set up and What it looks like, with the tips when open. At large text they follow the
  // sets (cover first): above Set 1 they took two 48 dp lines at 2.0, which with the card's head,
  // lines and weight row pushed Set 1 below the fold at first open. The words and order stay.
  const links = (
    <>
      {/* How to set up, then What it looks like (an image search for what's done here, the swap when
          swapped) on one line (task COVER: they stood on two rows with a gap between them). */}
      <View testID={`card-links-${e.id}`} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 }}>
        <Pressable
          testID={`howto-${e.id}`}
          accessibilityRole="button"
          accessibilityLabel={setupWords}
          accessibilityState={{ expanded: setupOpen }}
          accessibilityHint={fmt('lift.howTo.a11y.hint', { machine: name })}
          onPress={() => setSetupPick({ variant: variantId, open: !setupOpen })}
          style={{ minHeight: MIN_TARGET, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}
        >
          <Icon name={setupOpen ? 'expand_less' : 'expand_more'} size={22} color={t.accent} />
          <Text style={[label, { color: t.accent, flexShrink: 1 }]}>{setupWords}</Text>
        </Pressable>
        <ImageSearchLink exerciseId={variantId} name={name} testID={`look-${e.id}`} />
      </View>
      {setupOpen ? (
        <View testID={`setup-${e.id}`} style={{ gap: 12 }}>
          {cues.map((c) => (
            <Text key={c} style={[body, { color: t.text }]}>
              {c}
            </Text>
          ))}
          {e.warmupSet ? (
            <Muted testID={`warmup-note-${e.id}`}>
              {exerciseLoad(variantId) === 'external' ? copy['lift.warmup'] : copy['lift.warmup.easy']}
            </Muted>
          ) : null}
        </View>
      ) : null}
    </>
  );

  return (
    <Card dense testID={testID ?? `machine-${e.id}`} onLayout={(ev) => onCardLayout?.(e.id, ev.nativeEvent.layout.y)}>
      <View testID={`card-head-${e.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {/* The title takes what's left on the line; Busy and ⋯ keep theirs. At large text the title
            takes its own line under them. */}
        {titleOwnLine ? <View style={{ flexGrow: 1 }} /> : title}
        {/* Busy, do later (task COVER): a small button beside ⋯, always there (never shown or hidden
            by a tick, so nothing under it moves when a set is logged). Its "Busy" label stays at large
            text too (deep dive #6): there the title has its own line, so the row has room. */}
        {onBusyLater ? (
          <Pressable
            testID={`busy-later-${e.id}`}
            accessibilityRole="button"
            accessibilityLabel={fmt('lift.busyLater.a11y', { machine: name })}
            accessibilityHint={fmt('lift.more.later.a11y.hint', { machine: name })}
            onPress={onBusyLater}
            style={({ pressed }) => ({
              minHeight: MIN_TARGET,
              minWidth: MIN_TARGET,
              flexShrink: 0,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              paddingHorizontal: 10,
              borderRadius: radii.full,
              backgroundColor: t.surface2,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Icon name="schedule" size={20} color={t.text} />
            <Text testID={`busy-later-label-${e.id}`} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
              {copy['lift.busyLater.short']}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          ref={moreRef}
          testID={`more-${e.id}`}
          accessibilityRole="button"
          accessibilityLabel={fmt('lift.more.a11y', { machine: name })}
          onPress={(ev) => onOpenMore(anchorOf(ev))}
          style={({ pressed }) => ({
            width: GYM_TARGET,
            height: GYM_TARGET,
            minWidth: GYM_TARGET,
            minHeight: GYM_TARGET,
            flexShrink: 0,
            borderRadius: radii.full,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: t.surface2,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="more_horiz" color={t.text} />
        </Pressable>
      </View>
      {titleOwnLine ? title : null}
      {swap ? <Muted testID={`swapped-${e.id}`}>{instead}</Muted> : null}
      {swap && whyMissing ? (
        <View testID={`why-missing-${e.id}`} style={{ gap: 8 }}>
          <Muted>{whyMissing.text}</Muted>
          {whyMissing.onSetup ? <GymButton testID={`why-missing-setup-${e.id}`} icon="settings" label={copy['lift.why.setup']} onPress={whyMissing.onSetup} /> : null}
        </View>
      ) : null}
      {setupNote ? <SetupNoteLine testID={`setup-note-${e.id}`} machine={name} note={setupNote.note} onPress={setupNote.onPress} /> : null}
      {badge ? <Muted testID={`badge-${e.id}`}>{badge}</Muted> : null}
      <Muted>{target}</Muted>
      {/* A barbell lift never done before: start with the empty bar (lift library §3.2, copy deck), read first (QA 1 on #789) */}
      {!last && liftInfo(variantId)?.equipmentFamily.includes('barbell') ? (
        <Muted testID={`first-bar-${e.id}`}>{copy['lift.firstTime.start']}</Muted>
      ) : null}
      {/* A first time says how to pick a weight with the plan, not behind How to set up (which
          now starts closed, task COVER). */}
      {/* By the exercise's load, the same words as the plan preview (firstTimeLine, PM). */}
      {last ? null : (
        <Muted testID={`first-time-${e.id}`} accessibilityLabel={firstTimeLine(variantId, (swap ?? e).repRange, true)}>
          {firstTimeLine(variantId, (swap ?? e).repRange)}
        </Muted>
      )}
      {pairedWith ? <Muted testID={`paired-${e.id}`}>{fmt('lift.paired', { partner: pairedWith })}</Muted> : null}
      {last ? (
        <Muted testID={`last-${e.id}`} accessibilityLabel={lastLine(last, variantId, atGym, true, lastForm)}>
          {lastLine(last, variantId, atGym, false, lastForm)}
        </Muted>
      ) : null}
      {/* The two "Last time" lines laid out uncut and unseen, to read their widths: never shown,
          touched or spoken (only when the weights differ, so there is a choice to make). */}
      {lastCandidates.length === 2 && lastCandidates[0] !== lastCandidates[1] ? (
        <View
          testID={`lastfit-measure-${e.id}`}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{ position: 'absolute', left: 0, top: 0, width: MEASURE_WIDTH, opacity: 0, alignItems: 'flex-start' }}
        >
          {lastCandidates.map((line) => (
            <Text
              key={lastKey(line)}
              numberOfLines={1}
              onLayout={(ev) => {
                const w = ev.nativeEvent.layout.width;
                setLastWidths((was) => (was[lastKey(line)] === w ? was : { ...was, [lastKey(line)]: w }));
              }}
              style={[label, { color: t.muted }]}
            >
              {line}
            </Text>
          ))}
        </View>
      ) : null}
      {hintShown !== null ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          {/* Start light holds the weight: a neutral "hold" glyph, not an upward arrow (QA nit after #221). */}
          <Icon testID={`hint-icon-${e.id}`} name={hintIcon(hintShown)} color={t.accent} />
          <Text testID={`hint-${e.id}`} accessibilityLabel={hintSaid ?? undefined} style={[label, { color: t.text, flex: 1 }]}>
            {hintShown}
          </Text>
        </View>
      ) : null}
      {/* At normal text the links sit above the weight; at large text they follow the sets. */}
      {stacked ? null : links}
      {/* One row: the label inline, then the stepper. Large text puts the label on its own line. */}
      <View testID={`weight-row-${e.id}`} onLayout={(ev) => onRowLayout?.(e.id, 'weight', boxOf(ev))} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {onOpenPlates ? (
          // Plates (1.5): under the label beside the stepper (two label lines stay shorter than the
          // 56 dp field), or after it on the label's own line at large text, so Set 1 doesn't move.
          <View
            testID={`weight-label-slot-${e.id}`}
            style={[
              stacked ? { width: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 } : { flex: 1, minWidth: 48 },
            ]}
          >
            {weightLabel}
            <Pressable
              ref={platesRef}
              testID={`plates-${e.id}`}
              accessibilityRole="button"
              accessibilityLabel={fmt('plates.button.a11y', { machine: name })}
              accessibilityHint={copy['plates.button.a11y.hint']}
              onPress={onOpenPlates}
              // No padding or min height: the target is the hit slop, so the row keeps its height.
              hitSlop={PLATES_HIT_SLOP}
              style={{ alignSelf: 'flex-start' }}
            >
              <Text numberOfLines={1} style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>
                {copy['plates.button']}
              </Text>
            </Pressable>
            {basisOwnLine ? null : basisLine}
          </View>
        ) : (
          weightLabel
        )}
        <Stepper
          compact
          minusLabel={`${name} ${load === 'assisted' ? 'help' : 'weight'} down ${spokenWeight(weightStep(draft.unit), draft.unit)}`}
          plusLabel={`${name} ${load === 'assisted' ? 'help' : 'weight'} up ${spokenWeight(weightStep(draft.unit), draft.unit)}`}
          minusText={`−${weightStepText(draft.unit)}`}
          plusText={`+${weightStepText(draft.unit)}`}
          onMinus={() => onStepWeight(-1)}
          onPlus={() => onStepWeight(1)}
        >
          {/* An Android text field keeps a drag that starts on it (it asks its parents not to
              intercept), so the list wouldn't scroll from here. Until it's tapped, the View around
              the field takes no touches for it (a native view group honours pointerEvents; the field
              itself doesn't): they land on this Pressable, which hands a drag to the list and turns
              a tap into editing. */}
          {onOpenPad ? (
            // #964: the cover's pad, one large target that says what it changes and the value
            <Pressable
              testID={`weight-pad-${e.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${name} ${load === 'assisted' ? 'help' : 'weight'} in ${spokenUnit(draft.unit)}, ${draft.weightText === '' ? '0' : draft.weightText}`}
              accessibilityHint={copy['pad.open.hint']}
              onPress={() => onOpenPad({ kind: 'weight' })}
              style={({ pressed }) => ({
                minHeight: GYM_TARGET,
                minWidth: 72,
                justifyContent: 'center',
                backgroundColor: t.surface2,
                borderRadius: radii.md,
                paddingHorizontal: 8,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text testID={`weight-${e.id}`} maxFontSizeMultiplier={1.6} style={[headline, { color: draft.weightText === '' ? t.muted : t.text, textAlign: 'center' }]}>
                {draft.weightText === '' ? '0' : draft.weightText}
              </Text>
            </Pressable>
          ) : (
          <Pressable
            testID={`weight-tap-${e.id}`}
            accessible={false}
            onPress={() => setEditingWeight(true)}
          >
            <View testID={`weight-field-${e.id}`} pointerEvents={editingWeight ? 'auto' : 'none'}>
              {/* Remounted with autoFocus on a tap, in the same commit that lets it take touches
                  again (a focus() call from JS was undone right away on Android). */}
              <TextInput
                key={editingWeight ? 'editing' : 'shown'}
                autoFocus={editingWeight}
                testID={`weight-${e.id}`}
                // Typing replaces what's there: "25" over "0" is 25, not 025 (a 0 left alone stays 0).
                selectTextOnFocus
                onFocus={() => {
                  setEditingWeight(true);
                  onWeightFocus?.(e.id);
                }}
                onBlur={() => {
                  setEditingWeight(false);
                  onWeightFocus?.(null);
                }}
                accessibilityLabel={`${name} ${load === 'assisted' ? 'help' : 'weight'} in ${spokenUnit(draft.unit)}`}
                value={draft.weightText}
                onChangeText={(raw) => {
                  const { text, capped } = sanitizeWeightText(raw);
                  setCapNote(capped);
                  onWeightText(text);
                }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={t.muted}
                maxFontSizeMultiplier={1.6}
                style={[
                  headline,
                  {
                    color: t.text,
                    minHeight: GYM_TARGET,
                    minWidth: 72,
                    textAlign: 'center',
                    backgroundColor: t.surface2,
                    borderRadius: radii.md,
                    paddingHorizontal: 8,
                  },
                ]}
              />
            </View>
          </Pressable>
          )}
        </Stepper>
        {basisOwnLine ? (
          <View testID={`weight-basis-line-${e.id}`} style={{ width: '100%' }}>
            {basisLine}
          </View>
        ) : null}
      </View>
      {changedByVoice ? <Muted testID={`weight-by-voice-${e.id}`}>{copy['live.changedWeight']}</Muted> : null}
      {capNote ? (
        <Muted
          testID={`weight-cap-${e.id}`}
          accessibilityLabel={fmt('lift.weight.cap', { max: MAX_WEIGHT, unit: spokenUnit(draft.unit, MAX_WEIGHT) })}
        >
          {fmt('lift.weight.cap', { max: MAX_WEIGHT, unit: draft.unit })}
        </Muted>
      ) : null}

      {draft.sets.map((s, i) => {
        // Warm-up sets (warm-up ramp): one row for all of them, where the first one is. Nothing is
        // added above Set 1 on the cover: one or two tick targets share today's single row.
        if (s.warmup) {
          if (i !== warmups[0]) return null;
          return (
            <WarmupRow
              key="warmups"
              exId={e.id}
              name={name}
              rowIndex={i}
              indices={warmups}
              sets={draft.sets}
              weights={warmupWeights}
              unit={draft.unit}
              stacked={stacked}
              onAdjust={onAdjustWarmup}
              onToggle={onToggle}
              adjustRef={warmupRef}
              onMore={onWarmupMore}
              moreRef={warmupMoreRef}
              activeSet={activeSet}
              activeTickRef={activeTickRef}
              onLayout={(ev) => onRowLayout?.(e.id, String(i), boxOf(ev))}
            />
          );
        }
        // A voice-logged set says so (mcp-live-gym.md §4), on the device only.
        const baseName = s.warmup ? copy['lift.warmupSet'] : fmt('lift.set', { n: s.setIndex });
        const setName = baseName + (s.byVoice ? copy['live.byVoice.a11y'] : '');
        // Task COVER: "Warm-up" on the row, so it fits on one line beside the steppers; spoken in full.
        const shownName = s.warmup ? copy['lift.warmupSet.short'] : baseName;
        const optional = !s.warmup && s.setIndex > plan.requiredSets;
        // A set done (or to be done) as another lift than the card's says that lift (#817, #992)
        const setLift = s.warmup ? variantId : (variantOfSet(draft, i) ?? variantId);
        const rowName = setLift !== variantId ? liftName(setLift) : name;
        // One row per set: name · − reps + · done. It wraps (never clips) when the text is large.
        return (
          <View
            key={`${s.warmup ? 'w' : 's'}${s.setIndex}`}
            testID={`set-${e.id}-${i}`}
            onLayout={(ev) => onRowLayout?.(e.id, String(i), boxOf(ev))}
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 4,
              padding: 4,
              paddingLeft: 8,
              borderRadius: radii.md,
              backgroundColor: s.done ? t.surfaceHi : t.surface2,
            }}
          >
            {weighted ? (
              <SetName
                exId={e.id}
                rowIndex={i}
                n={s.setIndex}
                setName={setName}
                shownName={shownName}
                optionalLabel={optional ? optionalName(s.setIndex) : null}
                weight={setWeights?.[i] ?? 0}
                unit={draft.unit}
                stacked={stacked}
                assisted={load === 'assisted'}
                onPress={onAdjustSet ? () => onAdjustSet(i) : undefined}
                pressRef={setRef}
                byVoice={s.byVoice === true}
              />
            ) : (
              <Text
                testID={`set-label-${e.id}-${i}`}
                accessibilityLabel={optional ? `${setName}, ${optionalName(s.setIndex)}` : setName}
                // At least as wide as "Warm-up", so the word never breaks (it did as "Warm-up set").
                style={[label, { color: t.muted }, stacked ? { width: '100%' } : { flex: 1, minWidth: SET_LABEL_MIN }]}
              >
                {shownName}
                {s.byVoice ? <VoiceGlyph testID={`voice-${e.id}-${i}`} /> : null}
                {optional ? `\n${optionalName(s.setIndex)}` : ''}
              </Text>
            )}
            <Stepper
              compact
              // The lift and the count, so each button says itself (deep dive, small gym items)
              minusLabel={fmt('lift.reps.down.a11y', { machine: rowName, set: baseName, reps: s.reps })}
              plusLabel={fmt('lift.reps.up.a11y', { machine: rowName, set: baseName, reps: s.reps })}
              onMinus={() => onStepReps(i, -1)}
              onPlus={() => onStepReps(i, 1)}
            >
              {onOpenPad ? (
                // #964: the cover's pad for this set's reps
                <Pressable
                  testID={`reps-pad-${e.id}-${i}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${rowName}, ${baseName}, ${s.reps} ${copy['lift.reps']}`}
                  accessibilityHint={copy['pad.open.hint']}
                  onPress={() => onOpenPad({ kind: 'reps', row: i })}
                  style={({ pressed }) => ({ minHeight: GYM_TARGET, minWidth: GYM_TARGET, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
                >
                  <Text testID={`reps-${e.id}-${i}`} maxFontSizeMultiplier={1.6} style={[headline, { color: t.text, textAlign: 'center' }]}>
                    {s.reps}
                  </Text>
                </Pressable>
              ) : (
                <Text
                  testID={`reps-${e.id}-${i}`}
                  maxFontSizeMultiplier={1.6}
                  style={[headline, { color: t.text, textAlign: 'center' }]}
                  accessibilityLabel={`${s.reps} ${copy['lift.reps']}`}
                >
                  {s.reps}
                </Text>
              )}
            </Stepper>
            {/* Done is said by the icon (a check against an empty circle) and to screen readers by
                the checked state, never by colour alone. */}
            <GymButton
              testID={`toggle-${e.id}-${i}`}
              buttonRef={i === activeSet ? activeTickRef : undefined}
              iconOnly
              icon={s.done ? 'check_circle' : 'radio_button_unchecked'}
              iconFilled={s.done}
              label={s.done ? copy['lift.done'] : copy['lift.notDone']}
              accessibilityLabel={`${rowName} ${setName}`}
              accessibilityState={{ checked: s.done }}
              onPress={() => onToggle(i)}
            />
            {/* #950: how it felt, under the last ticked working set only; optional, never asked */}
            {onEffort && i === effortRowIndex ? (
              <EffortChips testID={`effort-${e.id}-${i}`} setName={`${rowName} ${baseName}`} value={s.effort} onPick={(eff) => onEffort(i, eff)} />
            ) : null}
            {(() => {
              // Mixed variants: a set done as another of the slot's variants says which (owner feedback 2026-12-16)
              if (s.warmup || !variants || variants.length < 2 || !variantOf) return null;
              const v = variantOf(i);
              const vName = variants.find((o) => o.id === v)?.name;
              // On the next working set to do (a warm-up left unticked never holds it), once one is done
              const lead = !s.done && i === draft.sets.findIndex((p) => !p.done && !p.warmup) && draft.sets.some((p) => p.done && !p.warmup) && onVariant;
              if (lead) {
                return (
                  <View testID={`variants-${e.id}-${i}`} accessibilityRole="radiogroup" accessibilityLabel={fmt('lift.variant.a11y', { set: baseName })} style={{ width: '100%', gap: 4 }}>
                    <Text style={[label, { color: t.muted }]}>{copy['lift.variant.doneAs']}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {variants.map((o) => {
                        const on = o.id === v;
                        return (
                          <Pressable
                            key={o.id}
                            testID={`variant-${e.id}-${i}-${o.id}`}
                            accessibilityRole="radio"
                            accessibilityLabel={o.name}
                            accessibilityState={{ checked: on }}
                            onPress={() => onVariant(i, o.id)}
                            style={{
                              minHeight: GYM_TARGET,
                              paddingHorizontal: 14,
                              borderRadius: radii.full,
                              borderWidth: on ? 2 : 1,
                              borderColor: on ? t.accent : t.border,
                              backgroundColor: on ? t.surfaceHi : t.surface,
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            {on ? <Icon name="check" size={18} color={t.text} /> : null}
                            <Text style={[body, { color: t.text }]}>{o.name}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              }
              // Any other set done as a variant that isn't the lift's: its name under the row
              return vName && v !== draft.exercise ? (
                <Text testID={`set-variant-${e.id}-${i}`} style={[label, { color: t.muted, width: '100%' }]}>
                  {vName}
                </Text>
              ) : null;
            })()}
          </View>
        );
      })}
      {addRefusal === null ? (
        <GymButton testID={`add-set-${e.id}`} icon="add" label={optionalLabel} onPress={onAddSet} />
      ) : (
        <Muted testID={`add-set-refused-${e.id}`}>
          {addRefusal === 'lift'
            ? fmt('lift.setsCeiling', { max: MAX_SETS_PER_LIFT })
            : fmt('lift.setsSessionFull', { max: MAX_SETS })}
        </Muted>
      )}
      {stacked ? links : null}
    </Card>
  );
}

/**
 * #964: the cover's number pad for one lift: its weight, or one set's reps with the working set before
 * and after. The pad keeps the reps within 0–50 as the steppers do.
 */
export function CoverPad({
  at,
  x,
  machine,
  onWeight,
  onReps,
  onRow,
  onClose,
}: {
  at: { kind: 'weight' } | { kind: 'reps'; row: number };
  x: SlotDraft;
  machine: string;
  onWeight: (text: string) => void;
  onReps: (row: number, reps: number) => void;
  onRow: (row: number) => void;
  onClose: () => void;
}) {
  // "Add the bar" once per opening of the pad (a second tap would add a second bar)
  const [barAdded, setBarAdded] = useState(false);
  if (at.kind === 'weight') {
    const what = exerciseLoad(x.exercise ?? '') === 'assisted' ? fmt('lift.weight.assist', { unit: x.unit }) : fmt('lift.weight', { unit: x.unit });
    // A barbell lift's total includes its bar (owner feedback 2026-12-30): said under the number, and
    // "Add the bar" for a total typed as plates only, once per opening
    const bar = emptyBarWeight(x.exercise, x.unit);
    const barText = `${formatWeight(bar)} ${x.unit}`;
    const typed = parseWeight(x.weightText);
    return (
      <NumberPadSheet
        kind="weight"
        title={fmt('pad.title.weight', { machine, what })}
        value={x.weightText}
        unitWords={spokenUnit(x.unit)}
        onChange={onWeight}
        onClose={onClose}
        note={bar > 0 ? fmt('pad.bar.included', { bar: barText }) : undefined}
        extra={
          bar > 0 && !barAdded && typed > 0 && typed + bar <= MAX_WEIGHT
            ? {
                testID: 'pad-add-bar',
                label: fmt('pad.bar.add', { bar: barText }),
                spoken: fmt('pad.bar.add.spoken', { bar: barText }),
                onPress: () => {
                  const total = formatWeight(typed + bar);
                  onWeight(total);
                  setBarAdded(true);
                  AccessibilityInfo.announceForAccessibility(fmt('pad.bar.added', { total: `${total} ${x.unit}` }));
                },
              }
            : undefined
        }
      />
    );
  }
  const s = x.sets[at.row];
  if (!s) return null;
  const working = x.sets.flatMap((w, i) => (w.warmup ? [] : [i]));
  const here = working.indexOf(at.row);
  const prev = here > 0 ? working[here - 1] : undefined;
  const next = here >= 0 && here < working.length - 1 ? working[here + 1] : undefined;
  return (
    <NumberPadSheet
      kind="reps"
      title={fmt('pad.title.reps', { machine, set: fmt('lift.set', { n: s.setIndex }) })}
      value={String(s.reps)}
      unitWords={copy['lift.reps']}
      onChange={(text) => onReps(at.row, Math.min(50, Number(text) || 0))}
      onClose={onClose}
      onPrev={prev === undefined ? undefined : () => onRow(prev)}
      onNext={next === undefined ? undefined : () => onRow(next)}
    />
  );
}
