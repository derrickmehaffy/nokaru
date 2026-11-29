/**
 * The gym day: warm-up, the 6 machines in library order, the finisher, save.
 * Route-agnostic: the host passes the db and what to do when it's over.
 * Gym mode: gymBg, keep-awake, ≥56 dp targets, Display-XL rest countdown.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  Vibration,
  View,
  useWindowDimensions,
} from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, displayXL, headline, hero, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { lastWeights, nextSequenceNo, saveSession, type LastWeight } from './data';
import {
  clearDraft,
  createDraft,
  doneSetCount,
  loadDraft,
  PLANNED_MINUTES,
  saveDraft,
  setsLeft,
  toSessionInput,
  type CardioTimer,
  type DraftExercise,
  type GymDraft,
} from './draft';
import { newId } from './ids';
import { cancelScheduled, installForegroundHandler, scheduleRestEnd } from './notify';
import {
  exercises,
  formatClock,
  formatWeight,
  nextWeightHint,
  planWeek,
  SESSION_MINUTES,
  setPlan,
  weightStep,
} from './plan';
import { extendRest, newRest, remainingMs } from './timer';
import { Card, GymButton, Muted, SectionLabel, Stepper, StopSignsIconButton, StopSignsRow } from './ui';
import { localToday, needsRecheck, useReadiness } from './readiness';
import { ReadinessFlow } from './ReadinessGate';

const END_VIBRATION = [0, 400, 200, 400];
const TICK_MS = 250;

/**
 * The device's local calendar date. Track 1 may swap this for
 * localDateOf(now, profile.timezone) once @nokaru/shared resolves in the app.
 */
export function deviceLocalDate(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Load the persisted draft, or start session N. A stale draft (already saved) is replaced. */
function initDraft(db: Db): GymDraft {
  const next = nextSequenceNo(db);
  const saved = loadDraft();
  if (saved && saved.sequenceNo >= next) return saved;
  const now = Date.now();
  const draft = createDraft({
    clientId: newId(),
    sequenceNo: next,
    localDate: deviceLocalDate(now),
    now,
    last: lastWeights(db),
  });
  saveDraft(draft);
  return draft;
}

/** Re-render every TICK_MS while something is counting down. `bump` resyncs at once. */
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
}

export function GymDayScreen({ db, onDone }: GymDayScreenProps) {
  useKeepAwake('gym-day');
  const { t } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const insets = useSafeAreaInsets();

  const [draft, setDraftState] = useState<GymDraft>(() => initDraft(db));
  const [saved, setSaved] = useState<{ minutes: number; sets: number } | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const readiness = useReadiness();
  const last = useMemo(() => lastWeights(db), [db]);
  const draftRef = useRef(draft);

  const update = useCallback((fn: (d: GymDraft) => GymDraft) => {
    const next = fn(draftRef.current);
    draftRef.current = next;
    saveDraft(next);
    setDraftState(next);
  }, []);

  useEffect(() => {
    installForegroundHandler();
  }, []);

  const counting =
    draft.rest !== null || draft.warmup.endAt !== null || draft.finisher.endAt !== null;
  const [now, bumpNow] = useNow(counting && !saved);

  // --- rest timer --------------------------------------------------------

  const startRest = useCallback(
    (nextLabel: string) => {
      const prev = draftRef.current.rest;
      void cancelScheduled(prev?.notificationId);
      const rest = newRest(Date.now(), nextLabel);
      bumpNow();
      update((d) => ({ ...d, rest }));
      void scheduleRestEnd(rest.endAt, copy['rest.notif.title'], fmt('rest.notif.next', { exercise: nextLabel })).then((id) => {
        if (!id) return;
        // Only keep the id if this rest is still the current one.
        if (draftRef.current.rest?.endAt === rest.endAt) {
          update((d) => (d.rest ? { ...d, rest: { ...d.rest, notificationId: id } } : d));
        } else {
          void cancelScheduled(id);
        }
      });
    },
    [update, bumpNow],
  );

  const endRest = useCallback(() => {
    const r = draftRef.current.rest;
    if (!r) return;
    void cancelScheduled(r.notificationId);
    update((d) => ({ ...d, rest: null }));
  }, [update]);

  const addRest = () => {
    const r = draftRef.current.rest;
    if (!r) return;
    void cancelScheduled(r.notificationId);
    const extended = { ...extendRest(r, Date.now(), 30), notificationId: null };
    bumpNow();
    update((d) => ({ ...d, rest: extended }));
    void scheduleRestEnd(extended.endAt, copy['rest.notif.title'], fmt('rest.notif.next', { exercise: extended.nextLabel })).then((id) => {
      if (id && draftRef.current.rest?.endAt === extended.endAt) {
        update((d) => (d.rest ? { ...d, rest: { ...d.rest, notificationId: id } } : d));
      } else void cancelScheduled(id);
    });
  };

  // Timer ends: vibrate, clear the notification, credit cardio minutes.
  useEffect(() => {
    if (saved) return;
    const d = draftRef.current;
    if (d.rest && remainingMs(d.rest.endAt, now) === 0) {
      Vibration.vibrate(END_VIBRATION);
      endRest();
    }
    for (const kind of ['warmup', 'finisher'] as const) {
      const timer = d[kind];
      if (timer.endAt !== null && remainingMs(timer.endAt, now) === 0) {
        Vibration.vibrate(END_VIBRATION);
        update((x) => ({ ...x, [kind]: { endAt: null, startedAt: null, doneMinutes: PLANNED_MINUTES[kind] } }));
      }
    }
  }, [now, saved, endRest, update]);

  // Foreground: the screen shows the timer, so drop the pending notification.
  // Background: make sure one is scheduled for the rest end.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const r = draftRef.current.rest;
      if (!r) return;
      if (state === 'active') {
        bumpNow();
        if (r.notificationId) {
          void cancelScheduled(r.notificationId);
          update((d) => (d.rest ? { ...d, rest: { ...d.rest, notificationId: null } } : d));
        }
      } else if (state === 'background' && !r.notificationId && r.endAt > Date.now()) {
        void scheduleRestEnd(r.endAt, copy['rest.notif.title'], fmt('rest.notif.next', { exercise: r.nextLabel })).then((id) => {
          if (id && draftRef.current.rest?.endAt === r.endAt) {
            update((d) => (d.rest ? { ...d, rest: { ...d.rest, notificationId: id } } : d));
          } else void cancelScheduled(id);
        });
      }
    });
    return () => sub.remove();
  }, [update, bumpNow]);

  // --- sets ----------------------------------------------------------------
  const week = planWeek(draft.sequenceNo);

  const patchExercise = (id: string, fn: (e: DraftExercise) => DraftExercise) =>
    update((d) => ({ ...d, exercises: { ...d.exercises, [id]: fn(d.exercises[id]) } }));

  const toggleSet = (exIdx: number, setIdx: number) => {
    const e = exercises[exIdx];
    const cur = draftRef.current.exercises[e.id].sets[setIdx];
    const nowDone = !cur.done;
    patchExercise(e.id, (x) => ({
      ...x,
      sets: x.sets.map((s, i) => (i === setIdx ? { ...s, done: nowDone } : s)),
    }));
    if (nowDone) {
      const remainingHere = draftRef.current.exercises[e.id].sets.some((s) => !s.done);
      const nextName = remainingHere ? e.name : (exercises[exIdx + 1]?.name ?? copy['finisher.short']);
      startRest(nextName);
    }
  };

  // --- cardio cards --------------------------------------------------------
  const startCardio = (kind: 'warmup' | 'finisher') => {
    const n = Date.now();
    bumpNow();
    update((d) => ({
      ...d,
      [kind]: { endAt: n + PLANNED_MINUTES[kind] * 60_000, startedAt: n, doneMinutes: null },
    }));
  };
  const stopCardio = (kind: 'warmup' | 'finisher') => {
    const timer = draftRef.current[kind];
    const elapsedMin = timer.startedAt ? Math.round((Date.now() - timer.startedAt) / 60_000) : 0;
    update((d) => ({ ...d, [kind]: { endAt: null, startedAt: null, doneMinutes: elapsedMin } }));
  };
  const markCardioDone = (kind: 'warmup' | 'finisher') =>
    update((d) => ({ ...d, [kind]: { endAt: null, startedAt: null, doneMinutes: PLANNED_MINUTES[kind] } }));

  // --- finish --------------------------------------------------------------
  const doSave = () => {
    const d = draftRef.current;
    void cancelScheduled(d.rest?.notificationId);
    const n = Date.now();
    try {
      saveSession(db, toSessionInput(d, n));
    } catch {
      // Keep the draft; nothing is lost. The values on screen are clamped, so this is rare.
      Alert.alert(copy['lift.saveFailed']);
      return;
    }
    clearDraft();
    setSaved({
      minutes: Math.max(1, Math.round((n - Date.parse(d.startedAt)) / 60_000)),
      sets: doneSetCount(d),
    });
  };

  const finish = () => {
    const left = setsLeft(draftRef.current);
    if (left === 0) return doSave();
    Alert.alert(fmt('lift.finish.confirm', { n: left }), undefined, [
      { text: copy['lift.finish.no'], style: 'cancel' },
      { text: copy['lift.finish.yes'], onPress: doSave },
    ]);
  };

  const discard = () => {
    Alert.alert(copy['lift.discard.confirm'], undefined, [
      { text: copy['lift.finish.no'], style: 'cancel' },
      {
        text: copy['lift.discard.yes'],
        style: 'destructive',
        onPress: () => {
          void cancelScheduled(draftRef.current.rest?.notificationId);
          clearDraft();
          onDone?.();
        },
      },
    ]);
  };

  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };

  if (saved) {
    return (
      <View testID="gym-summary" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top }}>
        <ScrollView contentContainerStyle={[{ padding: 20, gap: 16 }, column]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text accessibilityRole="header" style={[headline, { color: t.text, flex: 1 }]}>
              {copy['summary.title']}
            </Text>
            <StopSignsIconButton />
          </View>
          <Text style={[title, { color: t.text }]}>
            {fmt('summary.stats', { min: saved.minutes, sets: saved.sets })}
          </Text>
          <Muted>{copy['summary.saved.offline']}</Muted>
          <GymButton testID="summary-done" primary label={copy['summary.done']} onPress={() => onDone?.()} />
        </ScrollView>
      </View>
    );
  }

  const headerText =
    week === 1
      ? fmt('gym.header.week1', { n: draft.sequenceNo })
      : fmt('gym.header', { n: draft.sequenceNo, w: week });

  return (
    <View testID="gym-day" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top }}>
      <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingTop: 8 }, column]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text accessibilityRole="header" testID="gym-header" style={[headline, { color: t.text }]}>
            {headerText}
          </Text>
          <Muted>{fmt('gym.header.sub', { min: SESSION_MINUTES })}</Muted>
        </View>
        <StopSignsIconButton />
      </View>
      {draft.rest ? (
        <RestPanel
          remaining={remainingMs(draft.rest.endAt, now)}
          total={draft.rest.durationMs}
          next={draft.rest.nextLabel}
          onAdd={addRest}
          onSkip={endRest}
        />
      ) : null}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ padding: 16, gap: 16, paddingBottom: 48 }, column]}
      >
        <StopSignsRow />

        <CardioCard
          testID="warmup-card"
          title={copy['warmup.title']}
          lines={[copy['warmup.body'], copy['warmup.sets']]}
          timer={draft.warmup}
          planned={PLANNED_MINUTES.warmup}
          now={now}
          onStart={() => startCardio('warmup')}
          onStop={() => stopCardio('warmup')}
          onDone={() => markCardioDone('warmup')}
        />

        <View
          style={
            wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 16 } : { gap: 16 }
          }
        >
          {exercises.map((e, exIdx) => (
            <View key={e.id} style={wide ? { width: '48%', flexGrow: 1 } : undefined}>
              <MachineCard
                index={exIdx}
                week={week}
                draft={draft.exercises[e.id]}
                last={last[e.id]}
                onWeightText={(text) => patchExercise(e.id, (x) => ({ ...x, weightText: text }))}
                onStepWeight={(dir) =>
                  patchExercise(e.id, (x) => {
                    const cur = Number.parseFloat(x.weightText) || 0;
                    const nextW = Math.max(0, cur + dir * weightStep(x.unit));
                    return { ...x, weightText: formatWeight(nextW) };
                  })
                }
                onStepReps={(setIdx, dir) =>
                  patchExercise(e.id, (x) => ({
                    ...x,
                    sets: x.sets.map((s, i) =>
                      i === setIdx ? { ...s, reps: Math.max(0, Math.min(50, s.reps + dir)) } : s,
                    ),
                  }))
                }
                onToggle={(setIdx) => toggleSet(exIdx, setIdx)}
                onAddSet={() =>
                  patchExercise(e.id, (x) => {
                    const working = x.sets.filter((s) => !s.warmup);
                    return {
                      ...x,
                      sets: [
                        ...x.sets,
                        { setIndex: working.length + 1, warmup: false, reps: e.repRange[0], done: false },
                      ],
                    };
                  })
                }
              />
            </View>
          ))}
        </View>

        <CardioCard
          testID="finisher-card"
          title={copy['cardio.finisher']}
          lines={[copy['cardio.talk.easy'], copy['cardio.talk.moderate']]}
          timer={draft.finisher}
          planned={PLANNED_MINUTES.finisher}
          now={now}
          onStart={() => startCardio('finisher')}
          onStop={() => stopCardio('finisher')}
          onDone={() => markCardioDone('finisher')}
        />

        <GymButton testID="finish-save" primary icon="check_circle" label={copy['lift.finish']} onPress={finish} />
        <GymButton testID="discard" label={copy['lift.discard']} onPress={discard} />
        {needsRecheck(readiness, localToday()) ? <Muted testID="recheck-due">{copy['ready.recheck']}</Muted> : null}
        <Pressable
          testID="readiness-open"
          accessibilityRole="button"
          onPress={() => setReadinessOpen(true)}
          style={{ minHeight: 56, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 12 }}
        >
          <Text style={[label, { color: t.muted, textDecorationLine: 'underline' }]}>{copy['ready.redo']}</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={readinessOpen} animationType="slide" onRequestClose={() => setReadinessOpen(false)}>
        <ReadinessFlow onDone={() => setReadinessOpen(false)} />
      </Modal>
    </View>
  );
}

// --- pieces -------------------------------------------------------------------

function RestPanel({
  remaining,
  total,
  next,
  onAdd,
  onSkip,
}: {
  remaining: number;
  total: number;
  next: string;
  onAdd: () => void;
  onSkip: () => void;
}) {
  const { t } = useTheme();
  return (
    <View
      testID="rest-panel"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: t.surfaceHi,
        borderColor: t.accentSoft,
        borderWidth: 1,
        borderRadius: radii.lg,
        margin: 12,
        padding: 16,
        gap: 8,
        alignItems: 'center',
      }}
    >
      <Text style={[label, { color: t.accent }]}>{copy['rest.title'].toUpperCase()}</Text>
      <Text
        testID="rest-remaining"
        maxFontSizeMultiplier={1.6}
        style={[displayXL, { color: t.text }]}
        accessibilityLabel={`${copy['rest.title']} ${formatClock(remaining)}`}
      >
        {formatClock(remaining)}
      </Text>
      <Muted>{`of ${formatClock(total)} · ${fmt('rest.notif.next', { exercise: next })}`}</Muted>
      <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
        <GymButton testID="rest-add" label={copy['rest.add']} onPress={onAdd} style={{ flex: 1 }} />
        <GymButton
          testID="rest-skip"
          label={copy['rest.skip']}
          onLongPress={onSkip}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

function CardioCard({
  testID,
  title: heading,
  lines,
  timer,
  planned,
  now,
  onStart,
  onStop,
  onDone,
}: {
  testID: string;
  title: string;
  lines: string[];
  timer: CardioTimer;
  planned: number;
  now: number;
  onStart: () => void;
  onStop: () => void;
  onDone: () => void;
}) {
  const { t } = useTheme();
  const running = timer.endAt !== null;
  const done = timer.doneMinutes !== null;
  return (
    <Card testID={testID} active={running}>
      <Text accessibilityRole="header" style={[title, { color: t.text }]}>
        {heading}
      </Text>
      {lines.map((l) => (
        <Text key={l} style={[body, { color: t.muted }]}>
          {l}
        </Text>
      ))}
      {running ? (
        <Text
          testID={`${testID}-remaining`}
          maxFontSizeMultiplier={1.6}
          style={[hero, { color: t.text, textAlign: 'center' }]}
        >
          {formatClock(remainingMs(timer.endAt, now))}
        </Text>
      ) : null}
      {done ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="check_circle" filled color={t.accent} />
          <Text style={[title, { color: t.text }]}>
            {fmt('cardio.doneLabel', { min: timer.doneMinutes ?? 0 })}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {running ? (
            <GymButton testID={`${testID}-stop`} label={copy['cardio.stop']} onPress={onStop} style={{ flexGrow: 1 }} />
          ) : (
            <GymButton
              testID={`${testID}-start`}
              primary
              label={fmt('cardio.start', { 'm:ss': formatClock(planned * 60_000) })}
              onPress={onStart}
              style={{ flexGrow: 1 }}
            />
          )}
          <GymButton testID={`${testID}-done`} label={copy['cardio.markDone']} onPress={onDone} style={{ flexGrow: 1 }} />
        </View>
      )}
    </Card>
  );
}

function MachineCard({
  index,
  week,
  draft,
  last,
  onWeightText,
  onStepWeight,
  onStepReps,
  onToggle,
  onAddSet,
}: {
  index: number;
  week: number;
  draft: DraftExercise;
  last: LastWeight | undefined;
  onWeightText: (text: string) => void;
  onStepWeight: (dir: 1 | -1) => void;
  onStepReps: (setIdx: number, dir: 1 | -1) => void;
  onToggle: (setIdx: number) => void;
  onAddSet: () => void;
}) {
  const { t } = useTheme();
  const e = exercises[index];
  const plan = setPlan(week, e);
  const working = draft.sets.filter((s) => !s.warmup).length;
  const canAdd = working < plan.base + plan.optional;
  const hint = nextWeightHint(last, e);
  const target =
    week === 1 ? copy['lift.target.week1'] : fmt('lift.target', { sets: plan.base, rir: plan.rir });
  const optionalLabel = week === 1 ? copy['lift.optional2nd'] : copy['lift.optional3rd'];

  return (
    <Card testID={`machine-${e.id}`}>
      <Text accessibilityRole="header" style={[headline, { color: t.text }]}>
        {e.name}
      </Text>
      <Muted>{target}</Muted>
      {e.cues.map((c) => (
        <Text key={c} style={[body, { color: t.text }]}>
          {c}
        </Text>
      ))}
      {last ? (
        <Muted testID={`last-${e.id}`}>
          {fmt('lift.last', {
            weight: `${formatWeight(last.weight)} ${last.unit}`,
            reps: last.reps.map((r) => r ?? '–').join('/'),
          })}
        </Muted>
      ) : (
        <Muted>{copy['lift.firstTime']}</Muted>
      )}
      {hint !== null && last ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Icon name="trending_up" color={t.accent} />
          <Text testID={`hint-${e.id}`} style={[label, { color: t.text, flex: 1 }]}>
            {fmt('hint.addWeight', { nextWeight: `${formatWeight(hint)} ${last.unit}` })}
          </Text>
        </View>
      ) : null}
      {e.warmupSet ? <Muted>{copy['lift.warmup']}</Muted> : null}

      <SectionLabel>{fmt('lift.weight', { unit: draft.unit })}</SectionLabel>
      <Stepper
        minusLabel={`${e.name} weight down`}
        plusLabel={`${e.name} weight up`}
        onMinus={() => onStepWeight(-1)}
        onPlus={() => onStepWeight(1)}
      >
        <TextInput
          testID={`weight-${e.id}`}
          accessibilityLabel={`${e.name} weight in ${draft.unit}`}
          value={draft.weightText}
          onChangeText={(text) => onWeightText(text.replace(/[^0-9.,]/g, ''))}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={t.muted}
          maxFontSizeMultiplier={1.6}
          style={[
            hero,
            {
              color: t.text,
              minHeight: 56,
              minWidth: 96,
              textAlign: 'center',
              backgroundColor: t.surface2,
              borderRadius: radii.md,
              paddingHorizontal: 8,
            },
          ]}
        />
      </Stepper>

      {draft.sets.map((s, i) => {
        const setName = s.warmup ? copy['lift.warmupSet'] : fmt('lift.set', { n: s.setIndex });
        return (
          <View
            key={`${s.warmup ? 'w' : 's'}${s.setIndex}`}
            testID={`set-${e.id}-${i}`}
            style={{
              gap: 8,
              padding: 8,
              borderRadius: radii.md,
              backgroundColor: s.done ? t.surfaceHi : t.surface2,
            }}
          >
            <Text style={[label, { color: t.muted }]}>
              {setName}
              {!s.warmup && s.setIndex > plan.base ? ` · ${optionalLabel}` : ''}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <View style={{ flexGrow: 1, minWidth: 180 }}>
                <Stepper
                  minusLabel={`${setName} reps down`}
                  plusLabel={`${setName} reps up`}
                  onMinus={() => onStepReps(i, -1)}
                  onPlus={() => onStepReps(i, 1)}
                >
                  <Text
                    testID={`reps-${e.id}-${i}`}
                    maxFontSizeMultiplier={1.6}
                    style={[hero, { color: t.text }]}
                    accessibilityLabel={`${s.reps} ${copy['lift.reps']}`}
                  >
                    {s.reps}
                  </Text>
                </Stepper>
              </View>
              <GymButton
                testID={`toggle-${e.id}-${i}`}
                icon={s.done ? 'check_circle' : 'radio_button_unchecked'}
                label={s.done ? copy['lift.done'] : copy['lift.notDone']}
                accessibilityLabel={`${e.name} ${setName}`}
                accessibilityState={{ checked: s.done }}
                onPress={() => onToggle(i)}
                style={{ flexGrow: 1 }}
              />
            </View>
          </View>
        );
      })}
      {canAdd ? <GymButton testID={`add-set-${e.id}`} icon="add" label={optionalLabel} onPress={onAddSet} /> : null}
    </Card>
  );
}
