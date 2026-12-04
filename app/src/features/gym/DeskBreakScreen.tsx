/**
 * The desk break (gym-extras.md §2, option A, without the ladder or a count), from Move on any day.
 * Route-agnostic: the host says how to leave (always back to Move).
 *
 * 1. "Walk for a few minutes": a big "Start 3 min" and a countdown in the rest timer's numerals. When
 *    it ends the phone vibrates with the rest timer's pattern (END_VIBRATION), no sound, and the
 *    extras open. "I'm back" ends it early. Under it: "Long sitting adds up. Short walks help."
 * 2. "Extras, if you like": the incline push-up (once the readiness check clears the user; until then
 *    a plain line says so), the hip-flexor stretch and the doorway chest stretch,
 *    one row each. A row opens the extra's one-move screen (MoveGuide: the dose, cue, holds with
 *    per-side countdowns, the hurt link) with Back to extras, Skip this one and Stop here. "Done"
 *    skips the rest.
 * 3. "Break done" and Back to Move.
 *
 * Stop here (on every step) and the system Back (the route pops) leave for Move. Nothing is logged:
 * no db, kv, outbox, fetch or count; progress lives in this component's state only. The one
 * notification is the walk's end ("Walk done") for a locked screen: only when notifications are
 * already allowed, hidden in the foreground, and cancelled however the walk ends.
 * Keep-awake is held under its own tag while the screen is focused.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, Vibration, View, useWindowDimensions } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radii } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { BREAK_WALK_MINUTES, deskBreakMoves } from './deskBreak';
import { doseSpoken, stepsOf } from './extra';
import { Countdown, DoneLine, MOVE_TITLE, MoveGuide, navButtonStyle } from './ExtraScreen';
import { installForegroundHandler, setWalkNotification } from './notify';
import { isCleared, useReadiness } from './readiness';
import { END_VIBRATION } from './timer';
import { Card, GYM_TARGET, GymButton, Muted, StopSignsSheet } from './ui';

/** The desk break's keep-awake tag: its own, so neither the gym day nor the extra drops it. */
export const BREAK_KEEP_AWAKE_TAG = 'gym-desk-break';

/**
 * The JS timer ran this late (the screen was off, so JS was paused): if the walk's notification was
 * pending, it already buzzed at the real end, so the screen doesn't buzz again.
 */
export const WALK_LATE_MS = 1500;

export interface DeskBreakScreenProps {
  /** Stop here, the end screen's Back: return to Move. */
  onLeave: () => void;
  /** Hold the keep-awake lock (the route passes its focus). Default true. */
  keepAwake?: boolean;
}

type Step = { kind: 'walk' } | { kind: 'extras' } | { kind: 'move'; id: string } | { kind: 'end' };

function useBreakKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync(BREAK_KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      deactivateKeepAwake(BREAK_KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [active]);
}

export function DeskBreakScreen({ onLeave, keepAwake = true }: DeskBreakScreenProps) {
  useBreakKeepAwake(keepAwake);
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > 1.3;
  // The push-ups wait for the readiness check, as the gym plan does (held or unanswered: not cleared).
  const pushups = isCleared(useReadiness());
  const moves = useMemo(() => deskBreakMoves({ pushups }), [pushups]);
  const [step, setStep] = useState<Step>({ kind: 'walk' });
  const [walkEndAt, setWalkEndAt] = useState<number | null>(null);
  // Steps done per extra, and the extras skipped. Memory only.
  const [doneSteps, setDoneSteps] = useState<Record<string, number>>({});
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  // The polite live line for the walk: its start and its end, never each second.
  const [status, setStatus] = useState('');
  const [stopsOpen, setStopsOpen] = useState(false);

  // The walk's end notification, for a locked screen (the JS timer below pauses with it): scheduled
  // at Start when notifications are allowed, cancelled when the walk ends any way (I'm back, Stop
  // here, the system Back, unmount). In the foreground it's hidden (foregroundBehavior) and the
  // screen buzzes instead.
  const notified = useRef(false);
  useEffect(() => {
    if (walkEndAt === null) return;
    installForegroundHandler();
    notified.current = false;
    let live = true;
    void setWalkNotification(walkEndAt, copy['break.walk.notif.title'], copy['break.walk.notif.body']).then((ok) => {
      if (live) notified.current = ok;
    });
    return () => {
      live = false;
      void setWalkNotification(null);
    };
  }, [walkEndAt]);

  // The walk's end: vibrate as the rest timer does (no sound), say so once, open the extras. Not when
  // the timer ran late with the notification pending: that one already buzzed.
  useEffect(() => {
    if (walkEndAt === null) return;
    const finish = () => {
      if (!(notified.current && Date.now() - walkEndAt > WALK_LATE_MS)) Vibration.vibrate(END_VIBRATION);
      setStatus(copy['break.walk.ended']);
      setWalkEndAt(null);
      setStep({ kind: 'extras' });
    };
    const wait = walkEndAt - Date.now();
    if (wait <= 0) {
      finish();
      return;
    }
    const id = setTimeout(finish, wait);
    return () => clearTimeout(id);
  }, [walkEndAt]);

  const startWalk = () => {
    setWalkEndAt(Date.now() + BREAK_WALK_MINUTES * 60_000);
    setStatus(copy['break.walk.started']);
  };
  const endWalkEarly = () => {
    setWalkEndAt(null);
    setStatus('');
    setStep({ kind: 'extras' });
  };

  const navButton = navButtonStyle(large);
  const stopHere = <GymButton testID="break-stop" label={copy['extra.stop']} onPress={onLeave} style={navButton} />;

  const frame = (children: ReactNode) => (
    <View testID="break-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: GYM_TARGET }}>
        <Text accessibilityRole="header" numberOfLines={large ? undefined : 1} style={[title, { color: t.text, flex: 1 }]}>
          {copy['break.title']}
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        {children}
        {/* The polite live region: the walk's start and end. Mounted on every step, so the end is
            announced as the extras open. */}
        <Text testID="break-status" accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
          {status}
        </Text>
      </ScrollView>
      {/* Screen level, never inside a card (COMMON §3). */}
      <StopSignsSheet open={stopsOpen} onClose={() => setStopsOpen(false)} />
    </View>
  );

  if (step.kind === 'walk') {
    return frame(
      <>
        <Card testID="break-walk" dense>
          <Text accessibilityRole="header" style={[MOVE_TITLE, { color: t.text }]}>
            {copy['break.walk.title']}
          </Text>
          {walkEndAt === null ? (
            <GymButton
              testID="break-walk-start"
              primary
              icon="directions_walk"
              label={fmt('break.walk.start', { min: BREAK_WALK_MINUTES })}
              accessibilityLabel={fmt('break.walk.start.a11y', { min: BREAK_WALK_MINUTES })}
              onPress={startWalk}
            />
          ) : (
            <View testID="break-walk-running" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
              <Countdown endAt={walkEndAt} testID="break-walk-remaining" />
              <GymButton
                testID="break-walk-back"
                primary
                label={copy['break.walk.back']}
                accessibilityLabel={copy['break.walk.back.a11y']}
                onPress={endWalkEarly}
                style={{ flexGrow: 1 }}
              />
            </View>
          )}
          <Muted testID="break-walk-why">{copy['break.walk.why']}</Muted>
        </Card>
        <View testID="break-nav" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {stopHere}
        </View>
      </>,
    );
  }

  if (step.kind === 'move') {
    const m = moves.find((x) => x.id === step.id)!;
    const moveDone = (doneSteps[m.id] ?? 0) >= stepsOf(m).length;
    return frame(
      <>
        <MoveGuide
          key={m.id}
          move={m}
          done={doneSteps[m.id] ?? 0}
          onStepDone={() => setDoneSteps((d) => ({ ...d, [m.id]: (d[m.id] ?? 0) + 1 }))}
          onHurt={() => setStopsOpen(true)}
        />
        <View testID="break-nav" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <GymButton
            testID="break-move-back"
            primary={moveDone}
            label={copy['break.move.back']}
            onPress={() => setStep({ kind: 'extras' })}
            style={navButton}
          />
          <GymButton
            testID="break-move-skip"
            label={copy['extra.skip']}
            onPress={() => {
              setSkipped((s) => new Set(s).add(m.id));
              setStep({ kind: 'extras' });
            }}
            style={navButton}
          />
          {stopHere}
        </View>
      </>,
    );
  }

  if (step.kind === 'end') {
    return frame(
      <View testID="break-end" style={{ gap: 12 }}>
        <Text accessibilityRole="header" style={[MOVE_TITLE, { color: t.text }]}>
          {copy['break.end.title']}
        </Text>
        <GymButton testID="break-back" primary label={copy['break.end.back']} onPress={onLeave} />
      </View>,
    );
  }

  // The extras: a row per move, its state in words (done with a check, or skipped), then Done.
  return frame(
    <>
      <View testID="break-extras" style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[MOVE_TITLE, { color: t.text }]}>
          {copy['break.extras.title']}
        </Text>
        <Muted>{copy['break.extras.about']}</Muted>
        {pushups ? null : <Muted testID="break-pushups-held">{copy['break.pushup.held']}</Muted>}
        {moves.map((m) => {
          const isDone = (doneSteps[m.id] ?? 0) >= stepsOf(m).length;
          const state = isDone
            ? fmt('extra.end.moveDone', { name: m.name })
            : skipped.has(m.id)
              ? fmt('extra.end.moveSkipped', { name: m.name })
              : null;
          return (
            <Pressable
              key={m.id}
              testID={`break-extra-${m.id}`}
              accessibilityRole="button"
              accessibilityLabel={state ?? fmt('break.extras.row.a11y', { name: m.name, dose: doseSpoken(m) })}
              onPress={() => setStep({ kind: 'move', id: m.id })}
              style={({ pressed }) => ({
                minHeight: GYM_TARGET,
                borderRadius: radii.lg,
                paddingHorizontal: 16,
                paddingVertical: 8,
                backgroundColor: t.surface,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <View style={{ flex: 1, gap: 2 }}>
                {isDone ? (
                  <DoneLine testID={`break-extra-${m.id}-done`} text={state!} />
                ) : (
                  <Text style={[body, { color: t.text }]}>{state ?? m.name}</Text>
                )}
                {state === null ? <Muted>{m.dose}</Muted> : null}
              </View>
              <Icon name="chevron_right" color={t.muted} />
            </Pressable>
          );
        })}
      </View>
      <View testID="break-nav" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <GymButton
          testID="break-extras-done"
          primary
          label={copy['break.extras.done']}
          accessibilityLabel={copy['break.extras.done.a11y']}
          onPress={() => setStep({ kind: 'end' })}
          style={navButton}
        />
        {stopHere}
      </View>
    </>,
  );
}
