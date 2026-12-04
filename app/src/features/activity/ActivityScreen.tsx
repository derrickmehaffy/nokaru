import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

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
import { ActivityDayFullError, BadDistanceError, distanceFieldText, prefillDistance, saveActivity, type Feel } from './data';
import { distanceText as gpsDistanceText, isGpsType, paceText, type GpsType } from './gps/distance';
import type { WorkoutLocationSnapshot } from '../../../modules/nokaru-rest-countdown';
import { askLocation, disclosed, gpsOffered, gpsPreferred, locationHeld, openAppSettings, setGpsPreferred, startTracking, stopTracking, trackedNow, useTracked } from './gps/tracking';
import { EFFORT_CHIPS, effortCopy } from './effort';
import { ensurePermission, notificationsNotNow, shouldAskNotifications } from '@/features/gym/notify';
import { PermissionReason } from '@/ui/PermissionReason';
import { readEnrichment } from './enrichment';
import { WorkoutReadsAsk } from './WorkoutReadsAsk';
import { EnrichmentLine } from './EnrichmentLine';
import { clearWorkoutNotification, showWorkoutNotification } from './notification';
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
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const update = (d: ActivityDraft | null) => {
    if (d) saveActivityDraft(d);
    else clearActivityDraft();
    setDraft(d);
  };

  if (!draft)
    return (
      <TypePicker
        onPick={(type, gps) => {
          const at = clockNow();
          const d = start(type, newClientId(), at, gps);
          // GPS starts here, from the open app (Security §10). Refused (no permission, say): no GPS
          const tracking = gps && startTracking(d, true, units, at);
          update(tracking ? d : { ...d, gps: undefined });
          // The ongoing notification needs POST_NOTIFICATIONS (Android 13+): asked on the live
          // screen, after its one line on why (NotifReason, UX audit), never straight from here.
        }}
      />
    );
  if (draft.endedAt == null) return <Live draft={draft} onChange={update} />;
  return (
    <Summary
      draft={draft}
      onDiscard={() => {
        stopTracking(false);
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

function TypePicker({ onPick }: { onPick: (t: ActivityType, gps: boolean) => void }) {
  const { t } = useTheme();
  const wide = useWindowDimensions().width >= 600;
  // An outdoor type with GPS on offer: a start step with the switch, remembered per type
  const [chosen, setChosen] = useState<ActivityType | null>(null);
  if (chosen) return <GpsStart type={chosen} onBack={() => setChosen(null)} onStart={(gps) => onPick(chosen, gps)} />;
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
            onPress={() => (gpsOffered(type) ? setChosen(type) : onPick(type, false))}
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

/**
 * Walk, run, ride or hike with GPS on offer: the "Track distance with GPS" switch (the last choice
 * for this type, off until first use) and Start. Turning it on the first time shows the disclosure
 * before any system prompt (§4); "Not now" never prompts.
 */
function GpsStart({ type, onBack, onStart }: { type: ActivityType; onBack: () => void; onStart: (gps: boolean) => void }) {
  const { t } = useTheme();
  const [on, setOn] = useState(() => gpsPreferred(type) && locationHeld() !== 'none');
  const [disclosing, setDisclosing] = useState(false);
  const [denied, setDenied] = useState<'denied' | 'blocked' | null>(null);

  const choose = (v: boolean) => {
    setOn(v);
    setGpsPreferred(type, v);
  };
  const toggle = () => {
    if (on) return choose(false);
    setDenied(null);
    if (locationHeld() !== 'none') return choose(true);
    if (!disclosed()) return setDisclosing(true);
    void ask();
  };
  const ask = async () => {
    setDisclosing(false);
    const g = await askLocation();
    if (g === 'precise' || g === 'approximate') choose(true);
    else {
      choose(false);
      setDenied(g);
    }
  };

  return (
    <View testID="activity-gps-start" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={typeName(type)} eyebrow={activityCopy.pick} />
      <ScrollView contentContainerStyle={styles.summary}>
        {disclosing ? (
          <View testID="activity-gps-disclosure" style={[styles.card, { backgroundColor: t.surfaceHi }]}>
            <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
              {activityCopy.gpsDisclosureTitle}
            </Text>
            {activityCopy.gpsDisclosure.map((line) => (
              <Text key={line} style={[body, { color: t.text }]}>
                {line}
              </Text>
            ))}
            <View style={styles.buttons}>
              <Pressable
                testID="activity-gps-not-now"
                accessibilityRole="button"
                onPress={() => {
                  setDisclosing(false);
                  choose(false);
                }}
                style={[styles.big, { backgroundColor: t.surface2 }]}
              >
                <Text style={[body, { color: t.text }]}>{activityCopy.gpsNotNow}</Text>
              </Pressable>
              <Pressable testID="activity-gps-continue" accessibilityRole="button" onPress={() => void ask()} style={[styles.big, { backgroundColor: t.accent }]}>
                <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{activityCopy.gpsContinue}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            testID="activity-gps-switch"
            accessibilityRole="switch"
            accessibilityLabel={activityCopy.gpsSwitch}
            accessibilityHint={activityCopy.gpsSwitchSub}
            accessibilityState={{ checked: on }}
            onPress={toggle}
            style={[styles.card, styles.switchRow, { backgroundColor: t.surface }]}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{activityCopy.gpsSwitch}</Text>
              <Text style={[caption, { color: t.muted }]}>{activityCopy.gpsSwitchSub}</Text>
            </View>
            <Icon name={on ? 'toggle_on' : 'toggle_off'} size={40} color={on ? t.accent : t.muted} />
          </Pressable>
        )}
        {denied ? (
          <View style={{ gap: 4 }}>
            <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {activityCopy.gpsDenied}
            </Text>
            {denied === 'blocked' ? (
              <Pressable testID="activity-gps-settings" accessibilityRole="link" onPress={openAppSettings} style={styles.link}>
                <Text style={[label, { color: t.accent }]}>{activityCopy.gpsOpenSettings}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {disclosing ? null : (
          <>
            <Pressable testID="activity-gps-go" accessibilityRole="button" onPress={() => onStart(on)} style={[styles.big, { backgroundColor: t.accent }]}>
              <Icon name="play_arrow" size={28} color={t.onAccent} />
              <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{activityCopy.startWorkout(typeName(type))}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onBack} style={styles.link}>
              <Text style={[label, { color: t.muted }]}>{activityCopy.back}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * The ongoing workout notification's ask: one line on why, then Continue (the system sheet, once,
 * the same "asked" flag as the gym rest timer's) or Not now. Nothing when there's nothing to ask.
 */
function NotifReason({ draft }: { draft: ActivityDraft }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  // Closing the card re-centres the timer and buttons: the card folds away, not a jump (QA 2 on #640
  // and #654: LayoutAnimation does nothing on the new architecture, so an Animated collapse of the
  // card's measured height), unless the system asks for less motion
  const calm = useRef(false);
  useEffect(() => {
    let live = true;
    Promise.resolve(AccessibilityInfo.isReduceMotionEnabled())
      .then((on) => {
        if (live) calm.current = on === true;
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [height, setHeight] = useState<number | null>(null);
  const [closing, setClosing] = useState(false);
  const [fold] = useState(() => new Animated.Value(1));
  const close = () => {
    if (closing) return;
    // Not measured yet, or less motion: gone at once
    if (calm.current || height == null) {
      setShow(false);
      return;
    }
    setClosing(true);
    Animated.timing(fold, { toValue: 0, duration: 220, easing: Easing.inOut(Easing.ease), useNativeDriver: false }).start(() => setShow(false));
  };
  useEffect(() => {
    let live = true;
    void shouldAskNotifications().then((ask) => {
      if (live) setShow(ask);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!show) return null;
  return (
    <Animated.View
      testID="activity-notif-ask-fold"
      onLayout={(e) => {
        if (!closing) setHeight(e.nativeEvent.layout.height);
      }}
      style={[
        { paddingHorizontal: 16, paddingTop: 8, overflow: 'hidden' },
        closing && height != null ? { height: fold.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), opacity: fold } : null,
      ]}
    >
      <PermissionReason
        testID="activity-notif-ask"
        line={activityCopy.notifWhy}
        busy={busy}
        onContinue={() => {
          if (busy) return;
          setBusy(true);
          void ensurePermission()
            .then((granted) => {
              if (granted) showWorkoutNotification(draft, clockNow());
            })
            .finally(() => {
              close();
              setBusy(false);
            });
        }}
        onNotNow={() => {
          notificationsNotNow();
          close();
        }}
      />
    </Animated.View>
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
  const units = useProfile((p) => p.profile?.units) ?? 'imperial';
  const tracked = useTracked(!!draft.gps);
  // Back after the app was killed mid-workout (the service stopped with it): GPS starts again from
  // the open app, carrying the saved total on (§1, "App killed")
  useEffect(() => {
    if (draft.gps && !paused && trackedNow()?.running !== true) startTracking(draft, false, units, clockNow());
    // Only on mount and when pausing changes: Pause and Resume below start and stop it themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finishNow = () => {
    const at = clockNow();
    const s = draft.gps ? trackedNow() : null;
    // The total goes in the draft (a number, never a position), then GPS stops and drops its points
    const done = finish({ ...draft, ...(draft.gps ? { gpsDistanceM: s?.distanceM ?? null, gpsApproximate: s?.approximate === true } : {}) }, at);
    if (draft.gps) stopTracking(false);
    onChange(done);
  };
  const [holding, setHolding] = useState(false);
  // Held long enough: the workout finishes when the finger lifts, not mid-press. Swapping in the
  // summary while the press is still down left that gesture's responder behind, and the summary's
  // first tap (Save, a feel chip) was swallowed (QA on #343).
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);

  return (
    <View testID="activity-live" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={typeName(draft.type)} eyebrow={activityCopy.inProgress} />
      <NotifReason draft={draft} />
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
        {draft.gps && isGpsType(draft.type) ? <GpsLine type={draft.type} tracked={tracked} paused={paused} units={units} /> : null}
        <View style={styles.buttons}>
          <Pressable
            testID={paused ? 'activity-resume' : 'activity-pause'}
            accessibilityRole="button"
            onPress={() => {
              const at = clockNow();
              setNow(at);
              const next = paused ? resume(draft, at) : pause(draft, at);
              // Pause stops GPS (the total is kept); Resume starts it again from here, the open app
              if (draft.gps) {
                if (paused) startTracking(next, false, units, at);
                else stopTracking(true);
              }
              onChange(next);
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
            onAccessibilityAction={finishNow}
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
              finishNow();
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

/** Distance and pace (speed on a ride) under the moving time, and what GPS is doing. Big, for the cover screen. */
function GpsLine({ type, tracked, paused, units }: { type: GpsType; tracked: WorkoutLocationSnapshot | null; paused: boolean; units: 'imperial' | 'metric' }) {
  const { t } = useTheme();
  const m = tracked?.distanceM ?? 0;
  const pace = paused ? null : paceText(tracked?.speedMps ?? null, type, units);
  const status = paused
    ? null
    : !tracked?.running
      ? activityCopy.gpsOff
      : tracked.accuracy === 'finding'
        ? activityCopy.gpsFinding
        : tracked.accuracy === 'weak'
          ? activityCopy.gpsWeak
          : null;
  return (
    <View testID="activity-gps" style={{ gap: 4 }}>
      <View style={styles.gpsRow}>
        <View>
          <Text style={[sectionLabel, { color: t.muted }]}>{activityCopy.distance}</Text>
          <Text testID="activity-gps-distance" style={[styles.gpsNum, { color: t.text }]}>
            {gpsDistanceText(m, units)}
          </Text>
        </View>
        <View>
          <Text style={[sectionLabel, { color: t.muted }]}>{type === 'ride' ? activityCopy.speed : activityCopy.pace}</Text>
          <Text testID="activity-gps-pace" style={[styles.gpsNum, { color: t.text }]}>
            {pace ?? '–'}
          </Text>
        </View>
      </View>
      {status ? (
        <Text testID="activity-gps-status" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
          {status}
        </Text>
      ) : null}
      {tracked?.approximate ? <Text style={[caption, { color: t.muted }]}>{activityCopy.gpsRough}</Text> : null}
    </View>
  );
}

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
  // Health Connect's numbers for the window (§4). null: none granted. Asked for the first time here,
  // only from the one-line reason's Continue (WorkoutReadsAsk, UX audit), then read again.
  const [enrichment, setEnrichment] = useState<ActivityEnrichment | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    const endedAt = draft.endedAt ?? clockNow();
    void readEnrichment(draft.startedAt, endedAt, clockNow()).then((e) => {
      if (live) setEnrichment(e);
    });
    return () => {
      live = false;
    };
  }, [draft.startedAt, draft.endedAt, reads]);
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
  // Filled in by source (GPS, else Health Connect's for the window), until the user types their own
  const prefill = prefillDistance(draft, enrichment);
  const prefillText = prefill ? distanceFieldText(prefill.m, units) : '';
  const [typed, setTyped] = useState<string | null>(null);
  const distanceText = typed ?? prefillText;
  const filled = prefill != null && distanceText === prefillText;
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
        <WorkoutReadsAsk onAsked={() => setReads((n) => n + 1)} />

        <Text style={[label, { color: t.muted, paddingHorizontal: 4 }]}>{distanceLabel}</Text>
        <TextInput
          testID="activity-distance"
          accessibilityLabel={distanceLabel}
          value={distanceText}
          onChangeText={(v) => setTyped(v.replace(',', '.').replace(/[^0-9.]/g, '').slice(0, 6))}
          keyboardType="decimal-pad"
          placeholderTextColor={t.muted}
          style={[styles.input, { color: t.text, borderColor: t.border }]}
        />
        {filled ? (
          <Text testID="activity-distance-source" style={[caption, { color: t.muted, paddingHorizontal: 4 }]}>
            {prefill.source === 'gps' ? (draft.gpsApproximate ? `${activityCopy.sourceGps} · ${activityCopy.gpsRough}` : activityCopy.sourceGps) : activityCopy.sourceHealthConnect}
          </Text>
        ) : null}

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
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  gpsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 24 },
  gpsNum: { fontFamily: fonts.numeral700, fontSize: 32, lineHeight: 40, fontVariant: ['tabular-nums'] },
});
