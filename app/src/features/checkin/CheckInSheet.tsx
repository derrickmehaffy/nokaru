/**
 * The weekly check-in sheet (spec §8.5, §10; CheckInSheet-cover / -inner; copy-deck-checkin).
 * The order is fixed: safety → hero and stats → if-then → offer (→ steps, with a steps source).
 *
 * - Cover (under 600 dp): a full-height sheet over Today, one scrolling column.
 * - Inner (600 dp and up): a dialog over Today's right side, as CheckInSheet-inner: the safety
 *   cards across the top, then the hero and the if-then card on the left, the stats and the offer
 *   on the right.
 *
 * It reads the shared week model (model.ts, the banner's too) and writes the answers through
 * complete.ts: every answer is a local row plus an op (offline). An accepted target change (and the
 * fast +200's Undo) is queued as the offline profile patch with its answer (profileSync.ts) and the
 * answer is recorded only once the server has the profile (PM ruling: nothing recorded until
 * saved). Online that is at once; otherwise the card shows the pending state: the choice with
 * `checkin.savePending`, no buttons, until a sync sends it. A refused change (400) shows
 * `checkin.saveFailed` and the offer is open again. Later (the close button) records nothing;
 * Done completes the week (an answer still pending is recorded on the row when it is sent).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CHECKIN_CONSTANTS, dateOfTrackingDay, isCounted, MAINTAIN_CONSTANTS, type IfThenEventRecord, type GoalOfferOption } from '@nokaru/shared';

import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import type { Db } from '@/data/db';
import { syncAll } from '@/data/sync';
import { useLive } from '@/data/live';
import { useWaterSettings } from '@/features/water/settings';
import { formatAmount, unitFor } from '@/features/water/units';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { headline, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { DoctorCard, FastCard, LowIntakeCard } from './cards/SafetyCard';
import { GoalSheet, useCurrentWeightKg } from '@/features/profile/GoalSheet';
import { weightText } from '@/features/profile/logic';
import { HeroCard, StatsCard } from './cards/HeroStats';
import { SleepCard } from './cards/SleepCard';
import { BodyLine } from './cards/BodyLine';
import { TagHoldLine } from './cards/TagHoldLine';
import { CheckInNudges } from './cards/Nudges';
import { LOGGED_TABLES, loggedDaysForRebuild, rebuildingAfterGap } from '@/features/today/comingBack';
import { IfThenCard, type Suggestion } from './cards/IfThenCard';
import { OfferCard } from './cards/OfferCard';
import { StepsCard } from './cards/StepsCard';
import { Buttons, CardButton } from './cards/ui';
import { finishCheckIn, offerAnswer, offerPatch, stepsBase, recordIfThen, recordOffer, recordRemove, recordSkip, undoAnswer, weekAnswers, type OfferedAdjustment } from './complete';
import { cfmt, checkinCopy } from './copy';
import { applyIfThenEvents } from './inputs';
import { useCheckInWeek, type CheckInWeekModel } from './model';
import { queueProfileChange } from './profileSync';
import { reviewWeekDates, weekWater } from './water';
import { applyStepsAtCheckIn, stepsChangeFor, stepsView, autoStepsMarked, canTryAutoSteps, forgetAutoStepsTry, markAutoSteps, noteAutoStepsTried, type StepsChange } from './stepsTarget';
import { useProfilePatch, type PendingCheckIn, type ProfilePatch } from '@/state/profilePatch';
import { useUnitPrefs } from '@/units/display';

type Dismissable = 'fast' | 'doctor' | 'low' | 'offer' | 'steps';
type ChangeCard = 'fast' | 'offer' | 'steps';

export function CheckInSheet({ db, onClose }: { db: Db; onClose: () => void }) {
  const week = useCheckInWeek(db);
  // Closes once: Done completes the week, which also makes it not due
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }, [onClose]);
  // Not due (completed elsewhere, or nothing to review): back to Today
  useEffect(() => {
    if (!week) close();
  }, [week, close]);
  if (!week) return null;
  return <Sheet db={db} week={week} onClose={close} />;
}

function Sheet({ db, week, onClose }: { db: Db; week: CheckInWeekModel; onClose: () => void }) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const [dismissed, setDismissed] = useState<Set<Dismissable>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ChangeCard | null>(null);
  const dismiss = (k: Dismissable) => setDismissed((d) => new Set(d).add(k));

  const { decision, row, profile } = week;
  // The week's water (owner request): read-only, device-local, never stored on the check-in row
  const waterUnit = unitFor(profile.units);
  const waterGoal = useWaterSettings(waterUnit).goalMl;
  const waterDates = reviewWeekDates(profile.startDate, week.weekOf);
  const waterWeek = useLive(() => weekWater(db, waterDates), [db, waterDates.join()], ['water_entries']);
  // Back after a gap (coming-back.md C1): judged on the check-in's own day, the review week's end + 1
  const checkDay = waterDates.length > 0 ? new Date(Date.parse(`${waterDates[waterDates.length - 1]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null;
  const rebuilding = useLive(() => (checkDay ? rebuildingAfterGap(checkDay, loggedDaysForRebuild(db, checkDay)) : false), [db, checkDay], LOGGED_TABLES);
  // The steps ramp's live decision (the shared slow offer already sees the ramp, A33)
  const liveSteps = applyStepsAtCheckIn({ inputs: week.inputs.steps });
  const keys = decision.messages.map((m) => m.key);
  const fast = keys.includes('safety.fast') || keys.includes('safety.fast.med');
  const doctorAlone = !fast && (keys.includes('safety.doctor') || keys.includes('safety.doctor.med'));
  const low = keys.includes('safety.lowWeek');
  const offered = (row?.adjustmentOffered ?? null) as OfferedAdjustment | null;
  const response = row?.adjustmentResponse ?? null;
  const fastAccepted = offered?.key === 'safety.fast' && response === 'accepted' ? offered : null;
  const slowAnswered =
    offered && offered.key !== 'safety.fast' && (response === 'accepted' || response === 'declined') ? { response, option: offered.option } : null;
  const fastMsg = decision.messages.find((m) => m.key === 'safety.fast');

  // Answers waiting for the profile patch (this week's), and the last refused one
  const waiting = useProfilePatch((st) => st.record?.checkIns);
  const rejected = useProfilePatch((st) => st.rejected?.checkIns);
  const pendingOf = (card: ChangeCard) => [...(waiting ?? [])].reverse().find((c) => c.weekOf === week.weekOf && c.card === card) ?? null;
  const pendingFast = pendingOf('fast');
  const pendingOffer = pendingOf('offer');
  const refused = (card: ChangeCard) => (rejected ?? []).some((c) => c.weekOf === week.weekOf && c.card === card);

  /** The profile change and its answer go together; the answer is recorded once the change is saved (PM ruling). */
  // One save at a time: a double tap must not send two changes (state updates too late for that)
  const inFlight = useRef(false);
  /**
   * Resolves with what happened: 'skipped' when another save was in flight (nothing tried), else
   * queueProfileChange's outcome ('failed': tried, but it couldn't even be stored).
   */
  const change = async (
    which: ChangeCard,
    patch: ProfilePatch,
    answer: PendingCheckIn,
  ): Promise<'skipped' | Awaited<ReturnType<typeof queueProfileChange>>> => {
    if (inFlight.current) return 'skipped';
    inFlight.current = true;
    setBusy(true);
    let outcome: Awaited<ReturnType<typeof queueProfileChange>> = 'failed';
    try {
      outcome = await queueProfileChange(db, patch, answer);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    setFailed(outcome === 'failed' || outcome === 'invalid' ? which : null);
    return outcome;
  };

  const acceptFast = () => {
    if (!fastMsg || !('offer' in fastMsg)) return;
    const adj: OfferedAdjustment = { key: 'safety.fast', from: profile.calorieTarget ?? null, newTarget: fastMsg.offer.newTarget };
    void change('fast', { calorieTarget: adj.newTarget }, offerAnswer(week, adj, 'accepted'));
  };
  const undoFast = () => {
    if (!fastAccepted) return;
    void change('fast', { calorieTarget: fastAccepted.from }, undoAnswer(week));
  };
  // "Go back to losing weight" asks for the goal weight first, as Settings › Profile does (QA 2 on
  // #1066, PM 2026-12-21): steady's goal weight is the current weight, a deficit with nothing to lose
  const [restarting, setRestarting] = useState<GoalOfferOption | null>(null);
  const currentKg = useCurrentWeightKg(db, profile.startWeightKg);
  const acceptOffer = (o: GoalOfferOption, goalKg?: number) => {
    if (!decision.offer) return;
    if (o.kind === 'restartLoss' && goalKg === undefined) {
      setRestarting(o);
      return;
    }
    const adj: OfferedAdjustment = { key: decision.offer.key, option: o, options: decision.offer.options };
    const steps = o.kind === 'increaseSteps' ? { action: 'offer' as const, from: profile.stepsTarget ?? 0, to: o.newStepsTarget, undone: false } : undefined;
    void change('offer', offerPatch(o, profile, goalKg), offerAnswer(week, adj, 'accepted', steps));
  };
  const declineOffer = (o: GoalOfferOption) => {
    if (!decision.offer) return;
    recordOffer(db, week, { key: decision.offer.key, option: o, options: decision.offer.options }, 'declined');
  };

  // The steps target (K6): a change waiting in the patch or recorded on the row wins over the live
  // decision (stepsTarget.ts). The slow offer's steps option is the offer card's, not this card's.
  const pendingSteps = pendingOf('steps');
  const offerSteps = (pendingOffer?.answer.stepsChange ?? null) as StepsChange | null;
  const stepsChange = (pendingSteps?.answer.stepsChange ?? offerSteps ?? row?.stepsChange ?? null) as StepsChange | null;
  const stepsShown = week.hasSteps ? stepsView(liveSteps, stepsChange) : null;
  const stepsAnswer = (sc: StepsChange): PendingCheckIn => ({ weekOf: week.weekOf, card: 'steps', base: stepsBase(week), answer: { stepsChange: sc } });
  // The baseline and the raise are applied without Accept (A18, A19): at most once per week on this
  // device (the week's marker, set only once it was queued), and only after a completed check_ins
  // pull (week.stepsAutoReady), so another device's change for the week is seen first. Until then
  // there is no automatic steps card at all (nothing was applied, so nothing is said), and the sheet
  // asks for a sync (online) so the pull usually completes while it is open.
  const toApply =
    stepsShown && (stepsShown.kind === 'baselineSet' || stepsShown.kind === 'raised') && stepsShown.apply ? stepsShown : null;
  const autoWaiting = toApply !== null && !week.stepsAutoReady;
  // Tried on this device already, with no change waiting or recorded and no error of this run to
  // show: it was refused or dropped earlier (a relaunch since), so the target never moved and the
  // card mustn't say it did. It isn't tried again this week (#104 QA)
  const autoSpent =
    toApply !== null && stepsChange === null && failed !== 'steps' && !refused('steps') && autoStepsMarked(week.weekOf);
  const autoBusy = useRef(false);
  const syncAsked = useRef(false);
  useEffect(() => {
    if (!autoWaiting || syncAsked.current || useNetwork.getState().online === false) return;
    syncAsked.current = true;
    syncAll(db, apiFetch, { onForbidden: () => handleForbidden() }).catch((e: unknown) => console.warn('checkin: sync for the steps change failed', e));
  });
  useEffect(() => {
    if (!toApply || !week.stepsAutoReady || autoBusy.current || busy || !canTryAutoSteps(week.weekOf)) return;
    autoBusy.current = true;
    // Counted for this run at once (a remounted sheet must not start a second try meanwhile)
    noteAutoStepsTried(week.weekOf);
    const queued =
      toApply.kind === 'baselineSet'
        ? change('steps', { stepsTarget: toApply.n }, stepsAnswer(stepsChangeFor.baseline(toApply.n)))
        : change('steps', { stepsTarget: toApply.to }, stepsAnswer(stepsChangeFor.raise(toApply.from, toApply.to)));
    void queued.then((outcome) => {
      // Every try that reached queueProfileChange counts for this run (one try per run, even when it
      // couldn't be stored); one skipped for a save in flight doesn't. The device marker is set
      // only once something was queued
      if (outcome === 'skipped') forgetAutoStepsTry(week.weekOf);
      else if (outcome !== 'failed') markAutoSteps(week.weekOf);
      autoBusy.current = false;
    });
  });
  const keepRaise = (old: number) => {
    if (stepsShown?.kind !== 'raised') return;
    void change('steps', { stepsTarget: old }, stepsAnswer(stepsChangeFor.keep(stepsShown.from, stepsShown.to)));
  };
  const setStepBack = (to: number) => {
    if (stepsShown?.kind !== 'stepBackOffer') return;
    void change('steps', { stepsTarget: to }, stepsAnswer(stepsChangeFor.stepBack(stepsShown.from, to)));
  };

  const answers = weekAnswers(week);
  const safetyWeek = decision.messages.length > 0;
  // Plans removed this week (the plan menu): gone at once, their slot and area free (A29, A31).
  // The other answers keep their own flow (a Not really offers the barrier first, not a slot).
  // The plans as they stand now, this week's answers applied (a plan added this week included)
  const current = applyIfThenEvents(week.ifThen.plans, answers);
  const before = new Map(week.ifThen.plans.map((p) => [p.id, p.status]));
  // Removed this week: by what the replay removed, not by the events' ids (a skipped remove counts not)
  const removedNow = new Set(current.filter((p) => p.status === 'removed' && before.get(p.id) !== 'removed').map((p) => p.id));
  const plans = week.ifThen.plans.map((p) => (removedNow.has(p.id) ? { ...p, status: 'removed' as const } : p));
  const counted = plans.filter(isCounted);
  const askDidItStick = week.ifThen.askDidItStick.filter((id) => !removedNow.has(id));
  const ifThenView = {
    plans,
    askDidItStick,
    graduated: week.ifThen.graduated,
    safetyWeek,
    counted: counted.length,
    // The first suggestion is always a gap. Protein's only example uses the gym-session cue, so
    // with no gym plan it isn't the first suggestion (and no other area stands in for it)
    area: week.ifThen.gaps.find((g) => !counted.some((p) => p.area === g) && !(g === 'protein' && !week.hasGym)) ?? null,
    gaps: week.ifThen.gaps,
    canSuggest: !safetyWeek && counted.length < CHECKIN_CONSTANTS.maxActivePlans,
    hasSteps: week.hasSteps,
    planActive: week.inputs.ifThen.area.planActive,
    hasGym: week.hasGym,
    answers,
    skipped: row?.suggestionResponse === 'skipped',
    removable: current.filter(isCounted),
    listed: current.filter((p) => isCounted(p) && !askDidItStick.includes(p.id)),
    removedNow: removedNow.size > 0,
    addedThenRemoved: current.some((p) => p.createdWeek === week.weekNo && p.kind === 'plan' && p.status === 'removed'),
  };
  const onRemove = (id: number) => {
    const plan = current.find((p) => p.id === id);
    if (plan) recordRemove(db, week, plan);
  };
  const onTry = (record: IfThenEventRecord, s: Suggestion | null) =>
    recordIfThen(db, week, [{ ...record, week: week.weekNo }], s ? { suggestion: { ...s }, response: 'tried' } : undefined);
  const onSkip = (s: Suggestion) => recordSkip(db, week, { ...s });
  const onStick = (id: number, yes: boolean) => recordIfThen(db, week, [{ week: week.weekNo, type: yes ? 'stuckYes' : 'stuckNo', id }]);

  const safety: ReactNode[] = [];
  if (fast && !dismissed.has('fast')) {
    safety.push(
      <FastCard
        key="fast"
        messages={decision.messages}
        accepted={fastAccepted ? fastAccepted.newTarget : null}
        pending={pendingFast !== null}
        error={failed === 'fast' || refused('fast')}
        busy={busy}
        onAccept={acceptFast}
        onNotNow={() => dismiss('fast')}
        onUndo={undoFast}
        onOk={() => dismiss('fast')}
      />,
    );
  }
  if (doctorAlone && !dismissed.has('doctor')) safety.push(<DoctorCard key="doctor" messages={decision.messages} onOk={() => dismiss('doctor')} />);
  if (low && !dismissed.has('low')) safety.push(<LowIntakeCard key="low" messages={decision.messages} onOk={() => dismiss('low')} />);

  const hero = (
    <HeroCard
      key="hero"
      stats={week.inputs.stats}
      rate={week.rateShown}
      units={profile.units}
      onTrack={decision.noOfferReason === 'onTrack'}
      atGoal={decision.noOfferReason === 'atGoal'}
      rebuilding={rebuilding}
      edHeld={week.edHeld}
      breakHeld={week.breakHeld}
      steady={
        week.maintain && typeof profile.maintainWeightKg === 'number'
          ? {
              lowKg: profile.maintainWeightKg - MAINTAIN_CONSTANTS.bandKg,
              highKg: profile.maintainWeightKg + MAINTAIN_CONSTANTS.bandKg,
              inBand: decision.noOfferReason === 'steady',
            }
          : null
      }
    />
  );
  const stats = (
    <StatsCard
      key="stats"
      stats={week.inputs.stats}
      showSteps={week.hasSteps}
      targets={week.targets}
      water={{ ...waterWeek, goalMl: waterGoal, amount: (ml) => formatAmount(ml, waterUnit, showBoth) }}
    />
  );
  // Sleep (P7): its own card, worked out from sleep_nights here, never part of the week's stats
  const sleep = <SleepCard key="sleep" db={db} dates={waterDates} />;
  // Day tags (P15, day-tags.md §3): one line under the hero when a water-shift tag held the offer
  const held = week.inputs.decision.contextTag;
  const tagHold =
    decision.noOfferReason === 'contextTag' && held ? (
      <TagHoldLine key="tag-hold" held={{ tag: held.tag, localDate: dateOfTrackingDay(profile.startDate, held.day) }} />
    ) : null;
  // Body (P10): the 4-week waist line, worked out here, never part of the week's stats
  const bodyLine = <BodyLine key="body" db={db} dates={waterDates} units={profile.units} />;
  // Waist and photo nudges ride inside the check-in (the reminder budget, #495), as of the day after the review week
  const lastReviewDay = waterDates[waterDates.length - 1];
  const nudgeDay = lastReviewDay ? new Date(Date.parse(`${lastReviewDay}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null;
  const nudges = nudgeDay ? <CheckInNudges key="nudges" db={db} today={nudgeDay} onClose={onClose} /> : null;
  const ifThen = <IfThenCard key="ifthen" view={ifThenView} onTry={onTry} onSkip={onSkip} onStick={onStick} onRemove={onRemove} />;
  // An answered offer renders from the row: after Accept the live decision is computed from the
  // new target and may have no offer left (noOptionLeft at the floor)
  // A pending Accept renders from what was offered too: the local target has changed already
  const pendingOffered = (pendingOffer?.answer.adjustmentOffered ?? null) as OfferedAdjustment | null;
  const shownOffer =
    slowAnswered && offered && offered.key !== 'safety.fast'
      ? { key: offered.key, options: offered.options }
      : pendingOffered && pendingOffered.key !== 'safety.fast'
        ? { key: pendingOffered.key, options: pendingOffered.options }
        : decision.offer;
  const offer =
    shownOffer && (slowAnswered || pendingOffered || !dismissed.has('offer')) ? (
      <OfferCard
        key="offer"
        offer={shownOffer}
        floor={CHECKIN_CONSTANTS.calorieFloor[profile.formulaBasis ?? profile.sex ?? 'male']}
        medicationMode={week.medicationMode}
        answered={slowAnswered}
        pending={pendingOffered && pendingOffered.key !== 'safety.fast' ? pendingOffered.option : null}
        error={failed === 'offer' || refused('offer')}
        busy={busy}
        onAccept={acceptOffer}
        onDecline={declineOffer}
        onLater={() => dismiss('offer')}
      />
    ) : null;
  const steps =
    stepsShown && !autoWaiting && !autoSpent && !dismissed.has('steps') ? (
      <StepsCard
        key="steps"
        view={stepsShown}
        pending={pendingSteps !== null}
        error={failed === 'steps' || refused('steps')}
        busy={busy}
        onKeep={keepRaise}
        onSet={setStepBack}
        onKeepOffer={() => dismiss('steps')}
      />
    ) : null;

  const done = () => {
    finishCheckIn(db, week);
    onClose();
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.flex}>
        {/* One header stop for TalkBack: "Week 3, Nov 23–29" */}
        <Text importantForAccessibility="no" accessibilityElementsHidden style={[sectionLabel, { color: t.accent }]}>
          {cfmt('checkin.title', { n: week.weekNo })}
        </Text>
        <Text
          accessibilityRole="header"
          accessibilityLabel={`${cfmt('checkin.title', { n: week.weekNo })}, ${weekRange(week)}`}
          style={[headline, { color: t.text }]}
        >
          {weekRange(week)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={checkinCopy['checkin.later']}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onClose}
        style={[styles.close, { backgroundColor: t.surface2, opacity: busy ? 0.6 : 1 }]}
      >
        <Icon name="close" color={t.text} />
      </Pressable>
    </View>
  );
  const footer = (
    <Buttons>
      <CardButton testID="checkin-done" title={checkinCopy['checkin.done']} variant="primary" disabled={busy} onPress={done} />
    </Buttons>
  );

  // While the goal sheet is open the check-in steps back: it stops being the modal view (that hid the
  // goal sheet from screen readers) and is hidden from them, so TalkBack stays in the goal sheet
  const behindGoal = restarting
    ? { importantForAccessibility: 'no-hide-descendants' as const, accessibilityElementsHidden: true }
    : { accessibilityViewIsModal: true };
  // Drawn last, over the sheet; "Not now" keeps steady and the offer open
  const goalSheet = restarting ? (
    <GoalSheet
      units={profile.units}
      kg={profile.goalWeightKg}
      busy={busy}
      toLose={{ belowKg: currentKg, now: weightText(currentKg, profile.units, showBoth) }}
      onSave={(kg) => {
        setRestarting(null);
        acceptOffer(restarting, kg);
      }}
      onDismiss={() => setRestarting(null)}
    />
  ) : null;

  if (wide) {
    return (
      <View testID="checkin" style={[styles.scrim, styles.wideScrim, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <View testID="checkin-sheet" {...behindGoal} style={[styles.dialog, { backgroundColor: t.surface }]}>
          {header}
          <ScrollView testID="checkin-scroll" contentContainerStyle={styles.wideContent}>
            {safety}
            <View testID="checkin-pane" style={styles.columns}>
              <View testID="checkin-col-left" style={styles.column}>
                {hero}
                {tagHold}
                {ifThen}
              </View>
              <View testID="checkin-col-right" style={styles.column}>
                {stats}
                {sleep}
                {bodyLine}
                {nudges}
                {offer}
                {steps}
              </View>
            </View>
            {footer}
          </ScrollView>
        </View>
        {goalSheet}
      </View>
    );
  }
  return (
    <View testID="checkin" style={[styles.scrim, { paddingTop: insets.top + 20 }]}>
      <View testID="checkin-sheet" {...behindGoal} style={[styles.sheet, { backgroundColor: t.surface }]}>
        <View style={[styles.grabber, { backgroundColor: t.border }]} />
        {header}
        <ScrollView testID="checkin-scroll" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 20 }]}>
          {safety}
          {hero}
          {tagHold}
          {stats}
          {sleep}
          {bodyLine}
          {nudges}
          {ifThen}
          {offer}
          {steps}
          {footer}
        </ScrollView>
      </View>
      {goalSheet}
    </View>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The week in review as dates, "Nov 23–29" or "Nov 30–Dec 6" (the mockup's heading). */
export function weekRange(week: CheckInWeekModel): string {
  const from = week.inputs.lossRate.startDate;
  const n = week.weekNo;
  const at = (d: number) => {
    const [y, m, day] = from.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, day + d - 1));
    return { m: MONTHS[x.getUTCMonth()], d: x.getUTCDate() };
  };
  const a = at(7 * n - 6);
  const b = at(7 * n);
  return a.m === b.m ? `${a.m} ${a.d}–${b.d}` : `${a.m} ${a.d}–${b.m} ${b.d}`;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  wideScrim: { justifyContent: 'center', paddingLeft: 112, paddingRight: 24 },
  sheet: {
    flex: 1,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 14,
  },
  dialog: { maxHeight: '100%', borderRadius: radii.lg, padding: 24, gap: 18 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: radii.full },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  flex: { flex: 1, flexShrink: 1, gap: 2 },
  close: { minWidth: 48, minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  content: { gap: 14 },
  wideContent: { gap: 18 },
  columns: { flexDirection: 'row', gap: 18, alignItems: 'flex-start' },
  column: { flex: 1, minWidth: 0, gap: 14 },
});
