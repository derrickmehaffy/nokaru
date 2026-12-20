/**
 * The bonus incline walk (plan I2; spec §9.1–§9.2, brief §3.5, the Cardio mockups). Opened from
 * the Move card from week 5. Route-agnostic: the host passes the db and what to do at the end.
 *
 *  - Before Start: the pain question about the last walk comes first (it changes the step),
 *    then the plan (`inclineStep` at this gym's treadmill cap), the capped line, the blocks
 *    strip and the rail note. With no treadmill: `cardio.incline.unavailable` and the finisher.
 *  - Running (gym mode): incline and speed at 88, time left in the block at 56, the blocks
 *    strip and the Next line; Pause is the primary button, Skip block takes a long-press,
 *    End early saves. At ≥600 dp the numbers sit on the top half and the controls on the bottom
 *    (the inner screen, and its tabletop posture).
 *  - After: the rating chips save the session and the device-only feedback row.
 *  - A stale walk (incline.ts walkIsStale: past its end plus the grace, ended or not) is never
 *    resumed silently: "Finish or discard" first, checked at open, on return to the foreground,
 *    whenever the clock isn't ticking and before any auto-end. The line follows the time walked
 *    (under 5 min: Discard leads, Finish reads Clear; ended: unrated). Finish ends it where the
 *    clock stopped (End early's rules) or opens its rating; Discard, after a confirm, saves nothing.
 *
 * The timer is wall-clock (incline.ts walkPosition) and persisted in kv on every change, so a
 * background, a kill, a remount or an unfold resumes it exactly. It schedules no notification
 * and never touches the rest timer; a block change buzzes only while the screen is up.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, AppState, ScrollView, Text, Vibration, View, useWindowDimensions } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { MAX_WALK_MIN, weekOf, type WalkRating } from '@nokaru/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ImageSearchLink } from '@/features/exercises/ImageSearchLink';
import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, display, displayXL, fonts, headline, label, title } from '@/theme/type';
import { cardioFor, finisherCard } from './cardio';
import { ConfirmSheet } from '@/ui/ConfirmSheet';
import { copy, fmt } from './copy';
import { nextSequenceNo } from './data';
import { newId } from './ids';
import {
  answerPain,
  clearWalk,
  createWalkDraft,
  endWalk,
  loadWalk,
  pauseWalk,
  nextLocalDay,
  nextTimeLine,
  pendingPainAsk,
  walkedUnderHalf,
  walkIsStale,
  MIN_WALK_SAVE_MIN,
  planWalk,
  resumeWalk,
  saveWalk,
  saveWalkDraft,
  skipBlock,
  walkGymNow,
  walkPosition,
  type WalkBlock,
  type WalkDraft,
} from './incline';
import { formatClock, shortDate } from './plan';
import { ReadinessGate } from './ReadinessGate';
import { Card, GymButton, Muted, StopSignsIconButton } from './ui';
import { MusicRow } from './MusicRow';
import { spokenText } from '@/units/display';

const TICK_MS = 250;
const CHANGE_VIBRATION = [0, 400, 200, 400];
const SOON_MS = 10_000;
const SOON_VIBRATION = 150;
export const WALK_KEEP_AWAKE_TAG = 'gym-walk';

/** Steps that keep the time: only then does the capped line say "Same time". */
const TIME_HOLDS = new Set<string>(['hold', 'repeat', 'maxed']);

const RATINGS: WalkRating[] = ['easy', 'moderate', 'hard', 'veryHard'];
const RATING_LABELS = copy['cardio.rate.options'].split(' · ');

export interface InclineWalkScreenProps {
  db: Db;
  /** After the saved screen's Done, or Back from the readiness check. */
  onDone?: () => void;
  /** Keep the screen awake while the walk runs (the route passes its focus). Default true. */
  keepAwake?: boolean;
}

export function InclineWalkScreen({ db, onDone, keepAwake = true }: InclineWalkScreenProps) {
  return (
    <ReadinessGate onExit={onDone} db={db}>
      <Walk db={db} onDone={onDone} keepAwake={keepAwake} />
    </ReadinessGate>
  );
}

function Walk({ db, onDone, keepAwake }: { db: Db; onDone?: () => void; keepAwake: boolean }) {
  const { t } = useTheme();
  // Every frame below pads both insets, so its scroll stops above the navigation bar (a button
  // under the bar on the cover takes the tap as Home).
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 600;
  // Large text: the controls stack, so "Skip block (long-press)" never breaks mid-word.
  const half = fontScale > 1.3 ? '100%' : '40%';

  const [draft, setDraftState] = useState<WalkDraft | null>(() => loadWalk());
  const draftRef = useRef(draft);
  const update = useCallback((d: WalkDraft | null) => {
    draftRef.current = d;
    if (d) saveWalkDraft(d);
    else clearWalk();
    setDraftState(d);
  }, []);
  const [saved, setSaved] = useState<{ minutes: number; next: string | null } | null>(null);
  const [painTick, bumpPain] = useReducer((n: number) => n + 1, 0);
  // A stale walk found at open waits for Finish or Discard: no timer, no auto-end, no save.
  const [staleAsk, setStaleAsk] = useState(() => draft !== null && walkIsStale(draft, clockNow()));

  // The walk a Start now would be: this gym's treadmill, the next session's plan week.
  // The same gym as Move (walkGymNow): an open session's gym and frozen equipment win.
  const { sequenceNo, at } = useMemo(() => ({ sequenceNo: nextSequenceNo(db), at: walkGymNow(db, clockNow()) }), [db]);
  const equipment = at.equipment;
  const pain = useMemo(
    () => (draft ? null : pendingPainAsk(db)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- painTick is a refresh key
    [db, draft, painTick],
  );
  const plan = useMemo(
    () => planWalk(db, { sequenceNo, equipment }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- painTick is a refresh key
    [db, sequenceNo, equipment, painTick],
  );

  const locked = draft === null && plan.step.action === 'locked';
  useEffect(() => {
    if (locked) onDone?.();
  }, [locked, onDone]);

  const running = draft !== null && draft.endedAt === null && !staleAsk;
  const ticking = running && draft.timer.pausedAt === null;
  useWalkKeepAwake(keepAwake && running);

  const [now, setNow] = useState(() => clockNow());
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(clockNow()), TICK_MS);
    // Back from the background: re-read the wall clock at once.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setNow(clockNow());
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [ticking]);
  const bump = () => setNow(clockNow());

  // Re-check staleness: on return to the foreground, and once whenever the clock isn't ticking
  // (paused, ended, or a draft waiting). A walk left past its end plus the grace then asks
  // Finish or discard instead of auto-ending (a finisher would otherwise auto-save).
  // The walk the user already chose Finish for: never asked about again.
  const staleChosen = useRef<string | null>(null);
  const checkStale = useCallback(() => {
    const d = draftRef.current;
    if (d && d.clientId !== staleChosen.current && walkIsStale(d, clockNow())) setStaleAsk(true);
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') checkStale();
    });
    return () => sub.remove();
  }, [checkStale]);
  useEffect(() => {
    if (!ticking) checkStale();
  }, [ticking, draft, checkStale]);

  const pos = draft ? walkPosition(draft, running ? now : clockNow()) : null;

  const save = useCallback(
    (d: WalkDraft, rating: WalkRating | null) => {
      try {
        const n = clockNow();
        const row = saveWalk(db, { draft: d, rating, now: n });
        if (row === null) {
          // Too short to count: nothing saved, back to the start.
          update(null);
          Alert.alert(copy['cardio.tooShort']);
          return;
        }
        // "Next time": the next walk's own plan (planWalk, as the walk screen will run it),
        // for the next day at this gym. Same-day walks hold (the pain question waits a day).
        const next =
          d.kind === 'walk'
            ? nextTimeLine(planWalk(db, { sequenceNo: nextSequenceNo(db), equipment, now: nextLocalDay(n) }).step)
            : null;
        update(null);
        setSaved({ minutes: row.cardio[0]?.minutes ?? 0, next });
      } catch {
        Alert.alert(copy['lift.saveFailed']);
      }
    },
    [db, update, equipment],
  );

  // The end of the last block: the walk asks for its rating; the finisher just saves.
  const done = pos?.done ?? false;
  useEffect(() => {
    const d = draftRef.current;
    if (!d || d.endedAt !== null || !done || staleAsk) return;
    // Past the grace (e.g. a tick on return beat the foreground event): ask, don't auto-end.
    if (d.clientId !== staleChosen.current && walkIsStale(d, clockNow())) {
      setStaleAsk(true);
      return;
    }
    Vibration.vibrate(CHANGE_VIBRATION);
    const ended = endWalk(d, clockNow());
    if (ended.kind === 'finisher') save(ended, null);
    else update(ended);
  }, [done, save, update, staleAsk]);

  // Block changes buzz (spec §9.2), and a short buzz 10 s before one. Foreground only.
  const blockIndex = pos?.blockIndex ?? -1;
  const soon = running && pos !== null && pos.blockLeftMs <= SOON_MS && blockIndex < (draft?.blocks.length ?? 0) - 1;
  const seenBlock = useRef(blockIndex);
  const buzzedSoon = useRef(-1);
  useEffect(() => {
    if (blockIndex !== seenBlock.current) {
      if (seenBlock.current >= 0 && blockIndex > seenBlock.current) Vibration.vibrate(CHANGE_VIBRATION);
      seenBlock.current = blockIndex;
    }
  }, [blockIndex]);
  useEffect(() => {
    if (soon && buzzedSoon.current !== blockIndex) {
      buzzedSoon.current = blockIndex;
      Vibration.vibrate(SOON_VIBRATION);
    }
  }, [soon, blockIndex]);

  const start = () => {
    const n = clockNow();
    setNow(n);
    update(createWalkDraft({ clientId: newId(), sequenceNo, gymClientId: at.gymClientId, plan, now: n }));
  };
  const togglePause = () => {
    const d = draftRef.current;
    if (!d) return;
    const n = clockNow();
    setNow(n);
    update(d.timer.pausedAt === null ? pauseWalk(d, n) : resumeWalk(d, n));
  };
  const skip = () => {
    const d = draftRef.current;
    if (!d) return;
    update(skipBlock(d, clockNow()));
    bump();
  };
  const endEarly = () => {
    const d = draftRef.current;
    if (!d) return;
    const n = clockNow();
    const ended = endWalk(d, n);
    // The finisher has no rating; a walk under half its planned time saves unrated (a hold).
    if (ended.kind === 'finisher' || walkedUnderHalf(ended, n)) save(ended, null);
    else update(ended);
  };
  const finishStale = () => {
    staleChosen.current = draftRef.current?.clientId ?? null;
    setStaleAsk(false);
    // Not ended yet: end it where the clock stopped (the planned end, or the pause).
    if (draftRef.current && draftRef.current.endedAt === null) endEarly();
  };
  // Asks in the app's own sheet (UX review 1.7), over the stale walk's question, not the stock dialog
  const [staleDiscardAsk, setStaleDiscardAsk] = useState(false);
  const discardStale = () => setStaleDiscardAsk(true);
  const discardStaleNow = () => {
    setStaleDiscardAsk(false);
    setStaleAsk(false);
    update(null);
  };
  const answer = (hurt: boolean) => {
    if (!pain) return;
    answerPain(db, pain.sessionClientId, hurt);
    bumpPain();
  };

  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };
  const header = (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingTop: 8 }, column]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text accessibilityRole="header" testID="walk-title" style={[headline, { color: t.text }]}>
          {copy['cardio.walk.title']}
        </Text>
        <Muted>{fmt('cardio.walk.sub', { w: draft?.planWeek ?? weekOf(sequenceNo).planWeek })}</Muted>
        <ImageSearchLink exerciseId="incline-walk" name={copy['cardio.walk.title']} testID="walk-look" />
      </View>
      <StopSignsIconButton />
    </View>
  );

  if (saved) {
    return (
      <View testID="walk-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <ScrollView contentContainerStyle={[{ padding: 20, gap: 16 }, column]}>
          <Text testID="walk-saved" accessibilityRole="header" style={[headline, { color: t.text }]}>
            {copy['cardio.saved']}
          </Text>
          <Text accessibilityLabel={spokenText(fmt('cardio.doneLabel', { min: saved.minutes }))} style={[title, { color: t.text }]}>
            {fmt('cardio.doneLabel', { min: saved.minutes })}
          </Text>
          {saved.next ? (
            <Text testID="walk-next-time" style={[body, { color: t.text }]}>
              {saved.next}
            </Text>
          ) : null}
          <GymButton testID="walk-done" primary label={copy['summary.done']} onPress={() => onDone?.()} />
        </ScrollView>
      </View>
    );
  }

  // --- a stale walk: Finish or discard ------------------------------------------------------
  if (draft && staleAsk) {
    // The line follows the time walked: too short to save (Discard leads, Finish reads Clear),
    // ended but unrated, or never finished.
    const walkedMin = Math.round(walkPosition(draft, clockNow()).walkedMs / 60_000);
    const short = walkedMin < MIN_WALK_SAVE_MIN;
    const key = short ? 'cardio.stale.short' : draft.endedAt !== null ? 'cardio.stale.unrated' : 'cardio.stale';
    const finishBtn = (
      <GymButton
        key="finish"
        testID="walk-stale-finish"
        primary={!short}
        label={copy[short ? 'cardio.stale.clear' : 'cardio.stale.finish']}
        onPress={finishStale}
        style={{ flexGrow: 1, flexBasis: half }}
      />
    );
    const discardBtn = (
      <GymButton
        key="discard"
        testID="walk-stale-discard"
        primary={short}
        label={copy['cardio.stale.discard']}
        onPress={discardStale}
        style={{ flexGrow: 1, flexBasis: half }}
      />
    );
    return (
      <View testID="walk-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {header}
        <ScrollView contentContainerStyle={[{ padding: 16, gap: 16 }, column]}>
          <Card active>
            <Text testID="walk-stale" style={[title, { color: t.text }]}>
              {fmt(key, { date: shortDate(draft.localDate) })}
            </Text>
            <View testID="walk-stale-actions" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {short ? [discardBtn, finishBtn] : [finishBtn, discardBtn]}
            </View>
          </Card>
        </ScrollView>
        <ConfirmSheet
          open={staleDiscardAsk}
          title={copy['cardio.stale.discard.confirm']}
          confirm={copy['lift.discard.yes']}
          cancel={copy['cardio.stale.discard.no']}
          onConfirm={discardStaleNow}
          onCancel={() => setStaleDiscardAsk(false)}
          testID="walk-stale-discard-confirm"
        />
      </View>
    );
  }

  // --- the rating ----------------------------------------------------------------------------
  if (draft && draft.endedAt !== null) {
    return (
      <View testID="walk-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {header}
        <ScrollView contentContainerStyle={[{ padding: 16, gap: 16 }, column]}>
          <Text testID="walk-rate" accessibilityRole="header" style={[title, { color: t.text }]}>
            {copy['cardio.rate.ask']}
          </Text>
          <Muted>{copy['cardio.talk.easy']}</Muted>
          <Muted>{copy['cardio.talk.moderate']}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {RATINGS.map((r, i) => (
              <GymButton
                key={r}
                testID={`walk-rate-${r}`}
                label={RATING_LABELS[i]}
                onPress={() => save(draft, r)}
                style={{ flexGrow: 1, flexBasis: wide ? 0 : '40%' }}
              />
            ))}
          </View>
        </ScrollView>
      </View>
    );
  }

  // --- running -------------------------------------------------------------------------------
  if (draft && pos) {
    const block = draft.blocks[pos.blockIndex];
    const next = draft.blocks[pos.blockIndex + 1];
    const paused = draft.timer.pausedAt !== null;
    const finisher = finisherCard(cardioFor({ equipment }).finisher);
    const numbers = (
      <View testID="walk-top" style={{ gap: 12, flex: wide ? 1 : undefined, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
          <Text testID="walk-now" style={[title, { color: t.accent }]}>
            {fmt('cardio.now', { block: block.label })}
          </Text>
          <Text testID="walk-progress" style={[label, { color: t.muted }]}>
            {fmt('cardio.progress', { elapsed: formatClock(pos.positionMs), total: formatClock(pos.totalMs) })}
          </Text>
        </View>
        {draft.kind === 'finisher' ? (
          <View style={{ gap: 4 }}>
            <Text style={[title, { color: t.text }]}>{finisher.title}</Text>
            {finisher.lines.map((l) => (
              <Muted key={l}>{l}</Muted>
            ))}
          </View>
        ) : null}
        {block.inclinePct !== null && block.speed !== null ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 48, rowGap: 8 }}>
            <Big testID="walk-incline" value={`${block.inclinePct} %`} unit={copy['cardio.unit.incline']} />
            <Big testID="walk-speed" value={block.speed.toFixed(1)} unit={copy['cardio.unit.speed']} />
          </View>
        ) : null}
        <View style={{ gap: 2 }}>
          <Text
            testID="walk-left"
            maxFontSizeMultiplier={1.6}
            style={[display, { color: t.text }]}
            accessibilityLabel={`${formatClock(pos.blockLeftMs)} ${copy['cardio.left']}`}
          >
            {formatClock(pos.blockLeftMs)}
          </Text>
          <Muted>{paused ? `${copy['cardio.left']} · ${copy['cardio.paused']}` : copy['cardio.left']}</Muted>
        </View>
      </View>
    );
    const controls = (
      <View testID="walk-bottom" style={{ gap: 12, flex: wide ? 1 : undefined, justifyContent: 'flex-end' }}>
        <BlocksStrip blocks={draft.blocks} current={pos.blockIndex} />
        {soon && next && next.inclinePct !== null && next.speed !== null ? (
          <Text testID="walk-next-soon" accessibilityLiveRegion="polite" style={[title, { color: t.accent }]}>
            {fmt('cardio.next', { incline: next.inclinePct, speed: next.speed.toFixed(1), s: Math.ceil(pos.blockLeftMs / 1000) })}
          </Text>
        ) : null}
        {next ? (
          <View style={{ gap: 2 }}>
            <Text testID="walk-next" accessibilityLabel={spokenText(fmt('cardio.next.block', { block: next.label, min: next.minutes }))} style={[title, { color: t.text }]}>
              {fmt('cardio.next.block', { block: next.label, min: next.minutes })}
            </Text>
            {next.inclinePct !== null && next.speed !== null ? (
              <Muted testID="walk-next-values">{fmt('cardio.block', { incline: next.inclinePct, speed: next.speed.toFixed(1) })}</Muted>
            ) : null}
          </View>
        ) : (
          <Text testID="walk-next" style={[title, { color: t.text }]}>
            {copy['cardio.next.last']}
          </Text>
        )}
        {draft.kind === 'walk' ? <Muted>{copy['cardio.rail']}</Muted> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <GymButton
            testID="walk-pause"
            primary
            label={paused ? copy['cardio.resume'] : copy['cardio.pause']}
            onPress={togglePause}
            style={{ flexGrow: 1, flexBasis: half }}
          />
          {next ? (
            <GymButton testID="walk-skip" label={copy['cardio.skip']} onLongPress={skip} style={{ flexGrow: 1, flexBasis: half }} />
          ) : null}
        </View>
        {/* Music buttons (Settings › Gym), when on: between Pause and End, away from the big numbers. */}
        <MusicRow testID="walk-music" />
        <GymButton testID="walk-end" label={copy['cardio.end']} onPress={endEarly} />
      </View>
    );
    return (
      <View testID="walk-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {header}
        {wide ? (
          <ScrollView contentContainerStyle={[{ flexGrow: 1, padding: 16, gap: 24, paddingBottom: 16 }, column]}>
            {numbers}
            {controls}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={[{ padding: 16, gap: 20, paddingBottom: 32 }, column]}>
            {numbers}
            {controls}
          </ScrollView>
        )}
      </View>
    );
  }

  // --- before Start --------------------------------------------------------------------------
  // Before week 5 (a deep link): no walk to plan; leave (the effect above) and render nothing.
  if (locked) return null;
  let content;
  if (pain) {
    content = (
      <Card active>
        <Text testID="walk-pain" style={[title, { color: t.text }]}>
          {copy['cardio.pain.ask']}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <GymButton testID="walk-pain-yes" label={copy['cardio.pain.yes']} onPress={() => answer(true)} style={{ flex: 1 }} />
          <GymButton testID="walk-pain-no" label={copy['cardio.pain.no']} onPress={() => answer(false)} style={{ flex: 1 }} />
        </View>
      </Card>
    );
  } else if (plan.at.kind === 'unavailable') {
    const finisher = finisherCard(cardioFor({ equipment }).finisher);
    const fallback = createWalkDraft({ clientId: 'preview', sequenceNo, gymClientId: null, plan, now: 0 });
    content = (
      <>
        <Text testID="walk-unavailable" style={[body, { color: t.text }]}>
          {copy['cardio.incline.unavailable']}
        </Text>
        <Card active>
          <Text testID="walk-finisher-title" accessibilityRole="header" style={[title, { color: t.text }]}>
            {finisher.title}
          </Text>
          {finisher.lines.map((l) => (
            <Text key={l} style={[body, { color: t.muted }]}>
              {l}
            </Text>
          ))}
          <GymButton
            testID="walk-start"
            primary
            label={fmt('cardio.start', { 'm:ss': formatClock(fallback.durationMin * 60_000) })}
            onPress={start}
          />
        </Card>
      </>
    );
  } else {
    const at = plan.at;
    const preview = createWalkDraft({ clientId: 'preview', sequenceNo, gymClientId: null, plan, now: 0 });
    content = (
      <Card active>
        <Text testID="walk-plan" accessibilityLabel={spokenText(fmt('cardio.walk.plan', { min: at.durationMin, pct: at.inclinePct }))} style={[title, { color: t.text }]}>
          {fmt('cardio.walk.plan', { min: at.durationMin, pct: at.inclinePct })}
        </Text>
        {at.capped ? (
          <Text testID="walk-capped" style={[body, { color: t.text }]}>
            {fmt(TIME_HOLDS.has(plan.step.action) ? 'cardio.incline.capped' : 'cardio.incline.cappedOnly', { n: at.inclinePct })}
          </Text>
        ) : null}
        {/* "Only the incline goes up": not when nothing goes up any more, or this treadmill is at its top. */}
        {at.durationMin >= MAX_WALK_MIN && plan.step.action !== 'maxed' && (plan.cap === null || at.inclinePct < plan.cap) ? (
          <Text testID="walk-cap45" style={[body, { color: t.text }]}>
            {copy['cardio.cap']}
          </Text>
        ) : null}
        <BlocksStrip blocks={preview.blocks} current={-1} />
        <Text style={[body, { color: t.muted }]}>{copy['cardio.rail']}</Text>
        <GymButton
          testID="walk-start"
          primary
          label={fmt('cardio.start', { 'm:ss': formatClock(at.durationMin * 60_000) })}
          onPress={start}
        />
      </Card>
    );
  }
  return (
    <View testID="walk-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {header}
      <ScrollView contentContainerStyle={[{ padding: 16, gap: 16, paddingBottom: 48 }, column]}>{content}</ScrollView>
    </View>
  );
}

/** A gym-mode number (88, capped at 1.6× font scale) over its unit. */
function Big({ testID, value, unit }: { testID: string; value: string; unit: string }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 0 }}>
      <Text testID={testID} maxFontSizeMultiplier={1.6} style={[displayXL, { color: t.text }]} accessibilityLabel={`${value} ${unit}`}>
        {value}
      </Text>
      <Text style={[label, { color: t.muted }]}>{unit}</Text>
    </View>
  );
}

/**
 * The blocks, as wide as their minutes. Done blocks carry a ✓ and the current one is bold and
 * outlined, so state isn't shown by colour alone.
 */
function BlocksStrip({ blocks, current }: { blocks: WalkBlock[]; current: number }) {
  const { t } = useTheme();
  return (
    // Each block grows with its minutes but never squeezes its label below one word's width:
    // at a large font the strip wraps instead of breaking "Cool-down" mid-word.
    <View testID="walk-blocks" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 8 }}>
      {blocks.map((b, i) => {
        const isNow = i === current;
        const isDone = current >= 0 && i < current;
        return (
          <View
            key={`${b.kind}${i}`}
            testID={`walk-block-${i}`}
            accessible
            accessibilityLabel={spokenText(b.inclinePct !== null ? `${b.label}, ${b.minutes} min, ${b.inclinePct} %` : `${b.label}, ${b.minutes} min`)}
            accessibilityState={{ selected: isNow }}
            style={{ flexGrow: b.minutes, flexShrink: 0, flexBasis: 'auto', gap: 4 }}
          >
            <View
              style={{
                height: 12,
                borderRadius: radii.sm,
                backgroundColor: isNow ? t.accent : isDone ? t.muted : t.track,
                borderWidth: isNow ? 2 : 0,
                borderColor: t.accentSoft,
              }}
            />
            <Text style={[label, { color: isNow ? t.text : t.muted, fontFamily: isNow ? fonts.body600 : fonts.body500 }]}>
              {isDone ? `${b.label} ✓` : b.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Holds the walk's keep-awake lock while `active`. */
function useWalkKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync(WALK_KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      deactivateKeepAwake(WALK_KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [active]);
}
