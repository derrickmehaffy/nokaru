/**
 * The optional core and stretch extra (gym-extras.md §1, option A): one move per screen, in
 * library order, from the gym day's row after the finisher or from Move on a day with no gym
 * session. Route-agnostic: the host says where it came from and how to leave.
 *
 * - Header: the move's name, its dose in words, the cue and "What it looks like ↗".
 * - Holds (the plank, the stretches): a big "Start 30 s" (the dose's lower bound) and a countdown in
 *   the rest timer's numerals. When it ends the phone vibrates with the rest timer's pattern
 *   (END_VIBRATION), no sound. A per-side hold is two labelled countdowns, "Left side" then "Right
 *   side"; a 2-set hold is "Set 1 of 2" then "Set 2 of 2".
 * - Rep moves (dead bug, bird dog): a Done per set, "per side" in the dose's words.
 * - Every screen: Next, Skip this one and Stop here; "Stop if it hurts (pain, not just effort)",
 *   which opens the stop signs. Done shows a check and the word "done", never colour alone.
 * - The end: "That's the extra done" and Back.
 *
 * Nothing is logged: the screen takes no db, and its progress lives in this component's state only
 * (no kv, no outbox, no fetch). Leaving at any point goes back where it came from; the gym day's
 * session is never read or changed. Keep-awake is held while the screen is focused.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, Text, Vibration, View, useWindowDimensions, Pressable, type TextStyle, type ViewStyle } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ImageSearchLink } from '@/features/exercises/ImageSearchLink';
import { useTheme } from '@/theme/ThemeProvider';
import { body, fonts, hero, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { doseSpoken, extraMoves, perSet, stepsOf, type ExtraMove, type ExtraStep } from './extra';
import { formatClock } from './plan';
import { END_VIBRATION, remainingMs } from './timer';
import { Card, GYM_TARGET, GymButton, MIN_TARGET, Muted, StopSignsSheet } from './ui';

/** The extra's keep-awake tag: its own, so the gym day's release on blur never drops it. */
export const EXTRA_KEEP_AWAKE_TAG = 'gym-extra';

/** Where the flow was opened from: its end screen's Back says so. */
export type ExtraFrom = 'day' | 'move';

export interface ExtraScreenProps {
  from: ExtraFrom;
  /** Stop here, the end screen's Back: return where the flow came from. */
  onLeave: () => void;
  /** Hold the keep-awake lock (the route passes its focus). Default true. */
  keepAwake?: boolean;
}

const TICK_MS = 250;

/** The move's name: Space Grotesk at 22, as the gym day's open card (CARD_TITLE). */
export const MOVE_TITLE: TextStyle = { fontFamily: fonts.numeral600, fontSize: 22, lineHeight: 28 };

function useExtraKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync(EXTRA_KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      deactivateKeepAwake(EXTRA_KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [active]);
}

/** "Set 1 of 2", "Left side", "Set 1 of 2 · Left side", or "Hold" for a one-set hold with no sides. */
export function stepLabel(m: ExtraMove, step: ExtraStep): string {
  const side = step.side ? copy[step.side === 'left' ? 'extra.side.left' : 'extra.side.right'] : null;
  const set = m.sets > 1 ? fmt('extra.set', { n: step.set, sets: m.sets }) : null;
  if (set && side) return `${set} · ${side}`;
  return set ?? side ?? copy['extra.hold'];
}

/**
 * m:ss left of a timer, ticking on its own; one line, in the rest timer's tabular numerals. Spoken
 * when focused; the start and end are announced by a status line, not every second.
 */
export function Countdown({ endAt, testID = 'extra-remaining' }: { endAt: number; testID?: string }) {
  const { t } = useTheme();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  const left = formatClock(remainingMs(endAt, now));
  return (
    <Text
      testID={testID}
      numberOfLines={1}
      maxFontSizeMultiplier={1.6}
      accessibilityLabel={fmt('extra.left.a11y', { 'm:ss': left })}
      style={[hero, { color: t.text }]}
    >
      {left}
    </Text>
  );
}

/** A check and the words: done is never colour alone. */
export function DoneLine({ text, testID }: { text: string; testID?: string }) {
  const { t } = useTheme();
  return (
    <View testID={testID} accessible accessibilityLabel={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon testID={testID ? `${testID}-check` : undefined} name="check_circle" filled size={22} color={t.accent} />
      <Text style={[body, { color: t.text, flexShrink: 1 }]}>{text}</Text>
    </View>
  );
}

export interface MoveGuideProps {
  move: ExtraMove;
  /** Steps of this move done so far (they're done in order). Kept by the host, in memory only. */
  done: number;
  /** A set (or a side of one) is done: a hold ran out, or a rep set's Done. */
  onStepDone: () => void;
  /** "Stop if it hurts": the host opens the stop signs (a sheet at screen level, never in a card). */
  onHurt: () => void;
  /** A line under the cue (the extra's "what this is" on its first move). */
  about?: ReactNode;
}

/**
 * One move, guided: its card (the name, the dose in words, the cue, "What it looks like ↗"), its
 * steps (a Done per rep set; a Start and a countdown per hold, ending in the rest timer's vibration)
 * and the "Stop if it hurts" link. Shared by the core and stretch extra and the desk break. The host
 * keys it by the move's id, so a hold left running ends when the move changes.
 */
export function MoveGuide({ move: m, done, onStepDone, onHurt, about }: MoveGuideProps) {
  const { t } = useTheme();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > 1.3;
  const steps = stepsOf(m);
  const moveDone = done >= steps.length;
  const [hold, setHold] = useState<{ endAt: number; step: number } | null>(null);
  // The polite live line: changes only when a hold starts or ends.
  const [status, setStatus] = useState('');

  // A hold's end: vibrate as the rest timer does (no sound), count the step, say so once.
  useEffect(() => {
    if (!hold) return;
    const finish = () => {
      Vibration.vibrate(END_VIBRATION);
      onStepDone();
      setStatus(fmt('extra.stepDone', { step: stepLabel(m, steps[hold.step]) }));
      setHold(null);
    };
    const wait = hold.endAt - Date.now();
    if (wait <= 0) {
      finish();
      return;
    }
    const id = setTimeout(finish, wait);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hold is the trigger; the move is fixed (keyed)
  }, [hold]);

  const startHold = () => {
    if (m.holdSeconds === null || moveDone) return;
    setHold({ endAt: Date.now() + m.holdSeconds * 1000, step: done });
    setStatus(fmt('extra.holding', { step: stepLabel(m, steps[done]) }));
  };
  const stopHold = () => {
    setHold(null);
    setStatus('');
  };

  const running = hold !== null;
  return (
    <>
      <Card testID={`extra-move-${m.id}`} dense>
        <Text testID="extra-move-name" accessibilityRole="header" style={[MOVE_TITLE, { color: t.text }]}>
          {m.name}
        </Text>
        {moveDone ? <DoneLine testID="extra-move-done" text={copy['extra.moveDone']} /> : null}
        <Text testID="extra-dose" accessibilityLabel={doseSpoken(m)} style={[title, { color: t.text }]}>
          {m.dose}
        </Text>
        <Text testID="extra-cue" style={[body, { color: t.text }]}>
          {m.cue}
        </Text>
        <ImageSearchLink exerciseId={m.id} name={m.name} testID="extra-look" />
        {about}
      </Card>

      <Card testID="extra-steps" dense>
        {steps.map((step, i) => {
          const text = stepLabel(m, step);
          if (i < done) return <DoneLine key={i} testID={`extra-step-${i}`} text={fmt('extra.stepDone', { step: text })} />;
          // A rep set says the dose's own words for it ("6–8 per side"); a hold, its time ("0:30").
          const words = `${text} · ${m.kind === 'reps' ? perSet(m) : formatClock((m.holdSeconds ?? 0) * 1000)}`;
          return (
            <View
              key={i}
              testID={`extra-step-${i}`}
              style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: m.kind === 'reps' ? GYM_TARGET : undefined }}
            >
              <Text style={[body, { color: t.text }, large ? { width: '100%' } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }]}>
                {words}
              </Text>
              {m.kind === 'reps' && i === done ? (
                <GymButton
                  testID={`extra-rep-done-${i}`}
                  label={copy['extra.repDone']}
                  accessibilityLabel={fmt('extra.repDone.a11y', { step: text })}
                  onPress={onStepDone}
                  style={large ? { flexGrow: 1 } : undefined}
                />
              ) : null}
            </View>
          );
        })}
        {m.kind === 'hold' && !moveDone ? (
          running ? (
            <View testID="extra-hold" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
              <Countdown endAt={hold.endAt} />
              <GymButton
                testID="extra-hold-stop"
                label={copy['extra.hold.stop']}
                accessibilityLabel={copy['extra.hold.stop.a11y']}
                onPress={stopHold}
                style={{ flexGrow: 1 }}
              />
            </View>
          ) : (
            <GymButton
              testID="extra-start"
              primary
              icon="play_arrow"
              label={fmt('extra.start', { s: m.holdSeconds ?? 0 })}
              accessibilityLabel={fmt('extra.start.a11y', { step: stepLabel(m, steps[done]), s: m.holdSeconds ?? 0 })}
              onPress={startHold}
            />
          )
        ) : null}
        {/* The polite live region: a hold's start and its end, never each second. */}
        <Text testID="extra-status" accessibilityLiveRegion="polite" style={[label, { color: t.muted }]}>
          {status}
        </Text>
      </Card>

      <Pressable
        testID="extra-hurt"
        accessibilityRole="link"
        accessibilityHint={copy['extra.hurt.a11y.hint']}
        onPress={onHurt}
        style={{ minHeight: MIN_TARGET, justifyContent: 'center', alignSelf: 'flex-start' }}
      >
        <Text style={[body, { color: t.text, textDecorationLine: 'underline' }]}>{copy['extra.hurt']}</Text>
      </Pressable>
    </>
  );
}

export function ExtraScreen({ from, onLeave, keepAwake = true }: ExtraScreenProps) {
  useExtraKeepAwake(keepAwake);
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > 1.3;
  const moves = useMemo(() => extraMoves(), []);
  const [index, setIndex] = useState(0);
  // Steps done per move (they're done in order), and the moves skipped. Memory only.
  const [doneSteps, setDoneSteps] = useState<Record<string, number>>({});
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [stopsOpen, setStopsOpen] = useState(false);

  const ended = index >= moves.length;
  const move = ended ? null : moves[index];
  const moveDone = move !== null && (doneSteps[move.id] ?? 0) >= stepsOf(move).length;

  const markStep = (id: string) => setDoneSteps((d) => ({ ...d, [id]: (d[id] ?? 0) + 1 }));

  // Next, Skip this one and Stop here: the words wrap inside the buttons; at large text each takes
  // its own full-width row.
  const navButton = navButtonStyle(large);

  const frame = (children: ReactNode) => (
    <View testID="extra-screen" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, minHeight: GYM_TARGET }}>
        <Text accessibilityRole="header" numberOfLines={large ? undefined : 1} style={[title, { color: t.text, flex: 1 }]}>
          {copy['extra.title']}
        </Text>
        {ended ? null : <Muted testID="extra-progress">{fmt('extra.progress', { n: index + 1, total: moves.length })}</Muted>}
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        {children}
      </ScrollView>
      {/* Screen level, never inside a card (COMMON §3). */}
      <StopSignsSheet open={stopsOpen} onClose={() => setStopsOpen(false)} />
    </View>
  );

  if (ended) {
    return frame(
      <View testID="extra-end" style={{ gap: 12 }}>
        <Text accessibilityRole="header" style={[MOVE_TITLE, { color: t.text }]}>
          {copy['extra.end.title']}
        </Text>
        {moves.map((m) =>
          (doneSteps[m.id] ?? 0) >= stepsOf(m).length ? (
            <DoneLine key={m.id} testID={`extra-end-${m.id}`} text={fmt('extra.end.moveDone', { name: m.name })} />
          ) : (
            <Text key={m.id} testID={`extra-end-${m.id}`} style={[body, { color: t.muted }]}>
              {skipped.has(m.id) ? fmt('extra.end.moveSkipped', { name: m.name }) : m.name}
            </Text>
          ),
        )}
        <GymButton
          testID="extra-back"
          primary
          label={copy[from === 'day' ? 'extra.end.back.day' : 'extra.end.back.move']}
          onPress={onLeave}
        />
      </View>,
    );
  }

  const m = move!;
  return frame(
    <>
      <MoveGuide
        key={m.id}
        move={m}
        done={doneSteps[m.id] ?? 0}
        onStepDone={() => markStep(m.id)}
        onHurt={() => setStopsOpen(true)}
        about={index === 0 ? <Muted testID="extra-about">{copy['extra.about']}</Muted> : null}
      />

      <View testID="extra-nav" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <GymButton testID="extra-next" primary={moveDone} label={copy['extra.next']} onPress={() => setIndex(index + 1)} style={navButton} />
        <GymButton
          testID="extra-skip"
          label={copy['extra.skip']}
          onPress={() => {
            setSkipped((s) => new Set(s).add(m.id));
            setIndex(index + 1);
          }}
          style={navButton}
        />
        <GymButton testID="extra-stop" label={copy['extra.stop']} onPress={onLeave} style={navButton} />
      </View>
    </>,
  );
}

/** A nav row's button: the words wrap inside it; at large text each takes its own full-width row. */
export function navButtonStyle(large: boolean): ViewStyle {
  return { flexGrow: 1, ...(large ? { flexBasis: '100%' as const } : null) };
}
