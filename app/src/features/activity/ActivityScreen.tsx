import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, display, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { activityCopy, TYPE_ICON, typeName } from './copy';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { ActivityDayFullError, BadDistanceError, saveActivity, type Feel } from './data';
import { EFFORT_CHIPS, effortCopy } from './effort';
import { ensurePermission } from '@/features/gym/notify';
import { askWorkoutReadsOnce, readEnrichment } from './enrichment';
import { EnrichmentLine } from './EnrichmentLine';
import { clearWorkoutNotification } from './notification';
import type { ActivityEnrichment } from './schema';
import {
  ACTIVITY_TYPES,
  clearActivityDraft,
  clockText,
  finish,
  isPaused,
  loadActivityDraft,
  movingMs,
  pause,
  resume,
  saveActivityDraft,
  start,
  type ActivityDraft,
  type ActivityType,
} from './timer';

/** Hold this long to finish (a tap can't end a workout by accident). */
export const HOLD_MS = 1200;

/**
 * An ad-hoc workout (1.4.0): pick a type, then the live screen (moving time, Pause/Resume, hold to
 * finish), then the summary (distance, how it felt, notes) and Save. The state is the kv draft
 * (timer.ts), so a fold/unfold, a kill or the screen going off loses nothing; while the app is in the
 * background the ongoing notification shows the time (notification.ts).
 */
export function ActivityScreen({ db, onDone }: { db: Db; onDone: () => void }) {
  const [draft, setDraft] = useState<ActivityDraft | null>(() => loadActivityDraft());
  const update = (d: ActivityDraft | null) => {
    if (d) saveActivityDraft(d);
    else clearActivityDraft();
    setDraft(d);
  };

  if (!draft)
    return (
      <TypePicker
        onPick={(type) => {
          update(start(type, newClientId(), clockNow()));
          // The ongoing notification needs POST_NOTIFICATIONS (Android 13+). Asked here, at first
          // use, and only once: the same ask (and "asked" flag) as the gym rest timer's.
          void ensurePermission();
        }}
      />
    );
  if (draft.endedAt == null) return <Live draft={draft} onChange={update} />;
  return (
    <Summary
      draft={draft}
      onDiscard={() => {
        update(null);
        onDone();
      }}
      onSave={async (extras) => {
        await saveActivity(db, draft, extras);
        clearWorkoutNotification();
        update(null);
        onDone();
      }}
    />
  );
}

function TypePicker({ onPick }: { onPick: (t: ActivityType) => void }) {
  const { t } = useTheme();
  const wide = useWindowDimensions().width >= 600;
  return (
    <View testID="activity-pick" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={activityCopy.pick} back />
      <ScrollView contentContainerStyle={[styles.tiles, { paddingBottom: 48 }]}>
        {ACTIVITY_TYPES.map((type) => (
          <Pressable
            key={type}
            testID={`activity-type-${type}`}
            accessibilityRole="button"
            accessibilityLabel={typeName(type)}
            onPress={() => onPick(type)}
            style={[styles.tile, { backgroundColor: t.surface, flexBasis: wide ? '31%' : '47%' }]}
          >
            <Icon name={TYPE_ICON[type]} size={32} color={t.accent} />
            <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{typeName(type)}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function Live({ draft, onChange }: { draft: ActivityDraft; onChange: (d: ActivityDraft) => void }) {
  const { t } = useTheme();
  const [now, setNow] = useState(clockNow());
  const paused = isPaused(draft);
  // A tick only while it's on screen (the notification covers the background)
  useEffect(() => {
    if (paused) return undefined;
    const id = setInterval(() => setNow(clockNow()), 1000);
    return () => clearInterval(id);
  }, [paused]);
  const ms = movingMs(draft, now);
  const [holding, setHolding] = useState(false);
  // Held long enough: the workout finishes when the finger lifts, not mid-press. Swapping in the
  // summary while the press is still down left that gesture's responder behind, and the summary's
  // first tap (Save, a feel chip) was swallowed (QA on #343).
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);

  return (
    <View testID="activity-live" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={typeName(draft.type)} eyebrow={activityCopy.inProgress} />
      <View style={styles.live}>
        <Text style={[sectionLabel, { color: t.muted }]}>{paused ? activityCopy.pausedLabel : activityCopy.moving}</Text>
        <Text
          testID="activity-elapsed"
          accessibilityRole="timer"
          accessibilityLabel={`${paused ? activityCopy.pausedLabel : activityCopy.moving}: ${clockText(ms)}`}
          maxFontSizeMultiplier={1.4}
          style={[display, styles.elapsed, { color: paused ? t.muted : t.text }]}
        >
          {clockText(ms)}
        </Text>
        <View style={styles.buttons}>
          <Pressable
            testID={paused ? 'activity-resume' : 'activity-pause'}
            accessibilityRole="button"
            onPress={() => {
              const at = clockNow();
              setNow(at);
              onChange(paused ? resume(draft, at) : pause(draft, at));
            }}
            style={[styles.big, { backgroundColor: paused ? t.accent : t.surface2 }]}
          >
            <Icon name={paused ? 'play_arrow' : 'pause'} size={28} color={paused ? t.onAccent : t.text} />
            <Text style={[body, { color: paused ? t.onAccent : t.text, fontFamily: fonts.body600 }]}>{paused ? activityCopy.resume : activityCopy.pause}</Text>
          </Pressable>
          <Pressable
            testID="activity-finish"
            accessibilityRole="button"
            accessibilityLabel={activityCopy.holdA11y}
            accessibilityHint={activityCopy.holdHint}
            // Screen readers: a double-tap-and-hold is awkward, so the "activate" action finishes too
            accessibilityActions={[{ name: 'activate', label: activityCopy.holdA11y }]}
            onAccessibilityAction={() => onChange(finish(draft, clockNow()))}
            delayLongPress={HOLD_MS}
            onPressIn={() => setHolding(true)}
            onLongPress={() => {
              armedRef.current = true;
              setArmed(true);
            }}
            onPressOut={() => {
              setHolding(false);
              if (!armedRef.current) return;
              armedRef.current = false;
              setArmed(false);
              onChange(finish(draft, clockNow()));
            }}
            style={[styles.big, { backgroundColor: armed ? t.accent : holding ? t.accentSoft : t.surface2 }]}
          >
            <Icon name="stop" size={28} color={armed ? t.onAccent : t.text} />
            <Text style={[body, { color: armed ? t.onAccent : t.text, fontFamily: fonts.body600 }]}>{armed ? activityCopy.releaseToFinish : activityCopy.holdToFinish}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** An effort chip's feel, so screens that read `feel` keep working (display mapping, not derivation). */
const FEEL_OF: Record<(typeof EFFORT_CHIPS)[number]['key'], Feel> = { easy: 'easy', ok: 'ok', hard: 'hard', veryHard: 'hard' };

const FEELS: { key: Feel; label: string }[] = [
  { key: 'easy', label: activityCopy.feelEasy },
  { key: 'ok', label: activityCopy.feelOk },
  { key: 'hard', label: activityCopy.feelHard },
];

function Summary({
  draft,
  onSave,
  onDiscard,
}: {
  draft: ActivityDraft;
  onSave: (extras: { distanceText: string; feel: Feel | null; notes: string; enrichment: ActivityEnrichment | null; effort: number | null }) => Promise<void>;
  onDiscard: () => void;
}) {
  const { t } = useTheme();
  // Health Connect's numbers for the window (asked for the first time here, §4). null: none granted.
  const [enrichment, setEnrichment] = useState<ActivityEnrichment | null>(null);
  useEffect(() => {
    let live = true;
    const endedAt = draft.endedAt ?? clockNow();
    void (async () => {
      await askWorkoutReadsOnce();
      const e = await readEnrichment(draft.startedAt, endedAt, clockNow());
      if (live) setEnrichment(e);
    })();
    return () => {
      live = false;
    };
  }, [draft.startedAt, draft.endedAt]);
  const [distanceText, setDistanceText] = useState('');
  const [feel, setFeel] = useState<Feel | null>(null);
  // Session effort (P13): with the server's sessionEffort, the four effort chips ask "how hard
  // overall?" instead of the three feel chips; the choice also sets `feel` (Easy→easy, OK→ok,
  // Hard / Very hard→hard), so everything that reads feel keeps working
  const effortOn = useAppConfig((c) => c.sessionEffort);
  const [effort, setEffort] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const distanceLabel = units === 'metric' ? activityCopy.distanceKm : activityCopy.distanceMi;

  return (
    <View testID="activity-summary" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={activityCopy.summary} eyebrow={typeName(draft.type)} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.summary}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[sectionLabel, { color: t.muted }]}>{activityCopy.moving}</Text>
          <Text testID="activity-summary-time" style={[styles.time, { color: t.text }]}>
            {clockText(movingMs(draft, draft.endedAt ?? clockNow()))}
          </Text>
          {enrichment ? <EnrichmentLine e={enrichment} units={units} /> : null}
        </View>

        <Text style={[label, { color: t.muted, paddingHorizontal: 4 }]}>{distanceLabel}</Text>
        <TextInput
          testID="activity-distance"
          accessibilityLabel={distanceLabel}
          value={distanceText}
          onChangeText={(v) => setDistanceText(v.replace(',', '.').replace(/[^0-9.]/g, '').slice(0, 6))}
          keyboardType="decimal-pad"
          placeholderTextColor={t.muted}
          style={[styles.input, { color: t.text, borderColor: t.border }]}
        />

        {effortOn ? (
          <>
            <Text style={[label, { color: t.muted, paddingHorizontal: 4 }]}>{effortCopy.question}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={effortCopy.question} accessibilityHint={effortCopy.questionHint} style={styles.feels}>
              {EFFORT_CHIPS.map((c) => {
                const on = effort === c.value;
                return (
                  <Pressable
                    key={c.key}
                    testID={`activity-effort-${c.key}`}
                    accessibilityRole="radio"
                    accessibilityLabel={c.label}
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      setEffort(on ? null : c.value);
                      setFeel(on ? null : FEEL_OF[c.key]);
                    }}
                    style={[styles.feel, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
                  >
                    <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{c.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
        {effortOn ? null : <Text style={[label, { color: t.muted, paddingHorizontal: 4 }]}>{activityCopy.feel}</Text>}
        {effortOn ? null : (
        <View accessibilityRole="radiogroup" accessibilityLabel={activityCopy.feel} style={styles.feels}>
          {FEELS.map((f) => {
            const on = feel === f.key;
            return (
              <Pressable
                key={f.key}
                testID={`activity-feel-${f.key}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => setFeel(on ? null : f.key)}
                style={[styles.feel, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
              >
                <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </View>
        )}

        <Text style={[label, { color: t.muted, paddingHorizontal: 4 }]}>{activityCopy.notes}</Text>
        <TextInput
          testID="activity-notes"
          accessibilityLabel={activityCopy.notes}
          value={notes}
          onChangeText={(v) => setNotes(v.slice(0, 500))}
          multiline
          style={[styles.input, styles.notes, { color: t.text, borderColor: t.border }]}
        />

        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {error}
          </Text>
        ) : null}

        <Pressable
          testID="activity-save"
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            setError(null);
            onSave({ distanceText, feel, notes, enrichment, effort: effortOn ? effort : null }).catch((e: unknown) => {
              setError(
                e instanceof BadDistanceError
                  ? activityCopy.badDistance
                  : e instanceof ActivityDayFullError
                    ? activityCopy.dayFull
                    : "Couldn't save that. Try again.",
              );
              setBusy(false);
            });
          }}
          style={[styles.big, { backgroundColor: t.accent }]}
        >
          <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{activityCopy.save}</Text>
        </Pressable>
        {asking ? (
          <View testID="activity-discard-confirm" style={[styles.card, { backgroundColor: t.surfaceHi }]}>
            <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {activityCopy.discardTitle}
            </Text>
            <Text style={[caption, { color: t.muted }]}>{activityCopy.discardBody}</Text>
            <View style={styles.buttons}>
              <Pressable accessibilityRole="button" onPress={() => setAsking(false)} style={[styles.big, { backgroundColor: t.surface2 }]}>
                <Text style={[body, { color: t.text }]}>{activityCopy.cancel}</Text>
              </Pressable>
              <Pressable testID="activity-discard-ok" accessibilityRole="button" onPress={onDiscard} style={[styles.big, { backgroundColor: t.surface2 }]}>
                <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{activityCopy.discard}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable testID="activity-discard" accessibilityRole="button" onPress={() => setAsking(true)} style={styles.link}>
            <Text style={[label, { color: t.muted }]}>{activityCopy.discard}</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { paddingHorizontal: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexGrow: 1, minHeight: 96, borderRadius: radii.lg, padding: 16, gap: 8, justifyContent: 'center' },
  live: { flex: 1, paddingHorizontal: 16, paddingBottom: 32, justifyContent: 'center', gap: 16 },
  elapsed: { fontVariant: ['tabular-nums'], fontSize: 72, lineHeight: 84 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  big: { flexGrow: 1, flexBasis: 140, minHeight: 64, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 16 },
  summary: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },
  card: { borderRadius: radii.lg, padding: 16, gap: 6 },
  time: { fontFamily: fonts.numeral700, fontSize: 40, lineHeight: 48, fontVariant: ['tabular-nums'] },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, fontFamily: fonts.body400, fontSize: 16 },
  notes: { minHeight: 96, textAlignVertical: 'top', paddingVertical: 10 },
  feels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  feel: { minHeight: 48, flexGrow: 1, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  link: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
