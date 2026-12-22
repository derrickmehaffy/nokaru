import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActivityEnrichment as SharedEnrichment } from '@nokaru/shared';

import { now as clockNow } from '@/data/clock';
import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { pendingOpState } from '@/data/outbox';
import { activityCopy } from '@/features/activity/copy';
import { chipFor, EFFORT_CHIPS, effortCopy } from '@/features/activity/effort';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { WorkoutReadsAsk } from '@/features/activity/WorkoutReadsAsk';
import { EnrichmentLine } from '@/features/activity/EnrichmentLine';
import type { ActivityEnrichment } from '@/features/activity/schema';
import { gymRefLabel } from '@/features/gyms/data';
import { uses24hClock } from '@/features/gyms/locale';
import { longDay } from '@/features/history/logic';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSyncStatus } from '@/state/syncStatus';
import { deviceTimeZone } from '@/setup/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { copy as gymCopy } from './copy';
import { hasNumbers } from './heartRate';
import { rereadGymNumbers } from './hrRereads';
import { buildReview, clockLabel, reviewCopy, rfmt, setHrText, totalsLine, type ReviewItem } from './review';
import { PbBadge } from './PbBadge';
import { useRepeatAction } from './RepeatAction';
import { repeatSourceOf, savedRepeatTitle } from './repeat';
import { savedPlanTitle, sessionTitle } from './sessionTitle';
import { savedPlanDay } from './trainingPlans';
import { pbCopy, personalBests, strengthSessions } from './personalBest';
import { sessionById } from './reviewData';
import { nextTimeLines, strengthRows, type NextTimeLine } from './reviewNextTime';
import { setSessionEffort } from './sessionEffort';
import { cleanNote, HURT_AREAS, HURT_NOTE_MAX, setSomethingHurt, type HurtAnswer } from './sessionHurt';
import { SessionEdit } from './SessionEdit';
import { SessionMusclesCard } from './SessionMuscles';
import { StaleEditCard } from './StaleEditCard';
import { GymButton } from './ui';
import { bestSetOf, SharePbButton, SharePbSheet } from '@/features/share/SharePb';
import { spokenText } from '@/units/display';

/**
 * The gym session review: shown after Finish, and from a gym day in History. Built from the saved
 * row only (review.ts says what that can and can't tell). `onDone` adds the Done button (after
 * Finish); from History the header's Back is enough. What was logged is read-only here; the one
 * thing set here is the session's effort (P13), while the server announces it. "Edit sets" (a
 * finished session with sets) turns the screen into its edit state (SessionEdit), which writes the
 * sets on Save and comes back here.
 */
export function SessionReview({ db, clientId, onDone }: { db: Db; clientId: string; onDone?: () => void }) {
  const { t } = useTheme();
  // Full screen over the tabs: the frame clears the navigation bar, so Done at the end of the scroll
  // is never under it on the cover.
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const row = useLive(() => sessionById(db, clientId), [db, clientId], ['workout_sessions', 'gyms']);
  const gym = useLive(() => (row ? gymRefLabel(db, row.gymId, row.gymClientId) : null), [db, row], ['gyms']);
  // A repeat's source (gym-repeats.md §3), for "Repeat · Session 7 · Dec 1"; null when it isn't on this phone
  const source = useLive(() => (row ? repeatSourceOf(db, row) : null), [db, row], ['workout_sessions']);
  // The exercises this session set a personal best on (against every earlier session)
  const pbs = useLive(() => personalBests(strengthSessions(db)).get(clientId) ?? new Set<string>(), [db, clientId], ['workout_sessions']);
  // "Next time" per lift: the gym day's hint, with this session as last time (read-only)
  const next = useLive(() => (row ? nextTimeLines(row, strengthRows(db), savedPlanDay(db, row)) : new Map<string, NextTimeLine>()), [db, row], ['workout_sessions', 'training_plans']);
  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const effortOn = useAppConfig((c) => c.sessionEffort);
  const repeat = useRepeatAction(db, row);
  const [editing, setEditing] = useState(false);
  // Share a personal best (#573): the sheet is rendered last, over the screen (QA 2 on #910)
  const [sharingPb, setSharingPb] = useState<{ exerciseId: string; name: string } | null>(null);
  // Heart rate (design goal 6): this session read at once when the reads are held (the band may have
  // synced since). Health Connect's sheet is never opened from here on its own (UX audit): right after
  // Finish (onDone) the WorkoutReadsAsk line offers it, and from History nothing is asked.
  const finished = !!row?.endedAt;
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!finished) return;
    void rereadGymNumbers(db, clockNow(), { clientId });
  }, [db, clientId, finished, asked]);

  if (!row) {
    return (
      <View testID="session-review" style={{ flex: 1, backgroundColor: t.bg, paddingBottom: insets.bottom }}>
        <ScreenHeader title={reviewCopy.title} back={!onDone} />
        <View style={[styles.content, column]}>
          <Text testID="session-review-missing" style={[body, { color: t.muted }]}>
            {reviewCopy.missing}
          </Text>
          {onDone ? <GymButton testID="session-review-done" primary label={reviewCopy.done} onPress={onDone} /> : null}
        </View>
      </View>
    );
  }

  const r = buildReview(row);
  const h24 = uses24hClock();
  const start = clockLabel(r.startedAt, tz, h24);
  const time =
    r.endedAt && r.minutes != null
      ? rfmt('time.range', { start, end: clockLabel(r.endedAt, tz, h24), min: r.minutes })
      : rfmt('time.open', { start });
  const where = gym?.kind === 'live' ? rfmt('at.gym', { gym: gym.name }) : gym?.kind === 'removed' ? reviewCopy['at.removed'] : null;
  const eyebrow = [longDay(r.localDate), savedRepeatTitle(row, source) ?? sessionTitle({ ...row, plan: savedPlanTitle(row, savedPlanDay(db, row)) })].join(' · ');
  let n = 0;

  // The same screen in its edit state (the row stays live behind it, so Save shows at once here)
  if (editing && finished && !r.walkOnly) return <SessionEdit db={db} row={row} eyebrow={eyebrow} onClose={() => setEditing(false)} />;

  return (
    <View testID="session-review" style={{ flex: 1, backgroundColor: t.bg, paddingBottom: insets.bottom }}>
      <ScreenHeader title={r.walkOnly ? reviewCopy['title.walk'] : reviewCopy.title} eyebrow={eyebrow} back={!onDone} />
      <ScrollView contentContainerStyle={[styles.content, column]}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {where ? <Text style={[body, { color: t.muted }]}>{where}</Text> : null}
          {row.importedFrom ? (
            <Text testID="session-review-imported" style={[body, { color: t.muted }]}>
              {reviewCopy[`imported.${row.importedFrom}`]}
            </Text>
          ) : null}
          <Text testID="session-review-time" style={[title, { color: t.text, fontFamily: fonts.numeral600 }]}>
            {time}
          </Text>
          <Text testID="session-review-totals" style={[body, { color: t.text }]}>
            {totalsLine(r)}
          </Text>
          {row.enrichment && hasNumbers(row.enrichment) ? <EnrichmentLine e={localEnrichment(row.enrichment)} units={units} /> : null}
        </View>

        {/* An Edit sets save refused because the sets changed since (staleEdits.ts): never written over */}
        {finished && !r.walkOnly ? <StaleEditCard db={db} row={row} tz={tz} h24={h24} onEdit={() => setEditing(true)} /> : null}

        {/* Just finished: the one line on why before Health Connect's sheet; never from History */}
        {onDone && finished ? <WorkoutReadsAsk onAsked={() => setAsked((n) => n + 1)} /> : null}

        {/* Under the summary, so it's on the cover screen right after Finish without a scroll; no sheet */}
        {effortOn ? <EffortCard db={db} clientId={clientId} effort={row.effort} /> : null}

        {/* #994: a finished lift session's "Did anything hurt?" (health data; never logged) */}
        {finished && !r.walkOnly ? <HurtCard db={db} clientId={clientId} hurt={row.somethingHurt ?? null} /> : null}

        {/* The muscles this session trained (P5): nothing for a session without done working sets */}
        <SessionMusclesCard sets={row.sets} />

        {r.items.map((item) => (
          <Item
            key={item.kind === 'cardio' ? `cardio-${item.cardio}` : item.slot}
            item={item}
            n={item.kind === 'cardio' ? 0 : ++n}
            pb={item.kind === 'exercise' && pbs.has(item.exerciseId)}
            // #955: an imported session's records appear in History, never with a share prompt
            onSharePb={item.kind === 'exercise' && !row.importedFrom ? () => setSharingPb({ exerciseId: item.exerciseId, name: item.name }) : undefined}
            next={item.kind === 'exercise' ? (next.get(item.exerciseId) ?? null) : null}
          />
        ))}

        {finished && !r.walkOnly ? (
          <GymButton
            testID="session-review-edit"
            icon="edit"
            label={gymCopy['edit.open']}
            accessibilityHint={gymCopy['edit.open.hint']}
            onPress={() => setEditing(true)}
          />
        ) : null}
        {repeat.button}
        {onDone ? (
          <>
            <WillSyncLine db={db} clientId={clientId} />
            <GymButton testID="session-review-done" primary label={reviewCopy.done} onPress={onDone} />
          </>
        ) : null}
      </ScrollView>
      {repeat.sheet}
      {sharingPb && bestSetOf(row.sets, sharingPb.exerciseId) ? (
        <SharePbSheet lift={sharingPb.name} set={bestSetOf(row.sets, sharingPb.exerciseId)!} localDate={row.localDate} onClose={() => setSharingPb(null)} />
      ) : null}
    </View>
  );
}

function Item({ item, n, pb, next, onSharePb }: { item: ReviewItem; n: number; pb: boolean; next: NextTimeLine | null; onSharePb?: () => void }) {
  const { t } = useTheme();
  if (item.kind === 'cardio') {
    return (
      <View testID={`review-cardio-${item.cardio}`} style={[styles.card, styles.row, { backgroundColor: t.surface }]}>
        <Icon name="directions_walk" size={20} color={t.muted} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[label, { color: t.text }]}>{item.name}</Text>
          {item.enrichment && hasNumbers(item.enrichment) ? (
            <Text testID={`review-cardio-hr-${item.cardio}`} accessibilityLabel={spokenText(cardioNumbers(item.enrichment, ', '))} style={[caption, { color: t.muted }]}>
              {cardioNumbers(item.enrichment)}
            </Text>
          ) : null}
        </View>
        <Text accessibilityLabel={spokenText(rfmt('cardio.minutes', { min: item.minutes }))} style={[label, { color: t.text, fontFamily: fonts.numeral600 }]}>
          {rfmt('cardio.minutes', { min: item.minutes })}
        </Text>
      </View>
    );
  }
  if (item.kind === 'skipped') {
    return (
      <View
        testID={`review-skipped-${item.slot}`}
        accessible
        accessibilityLabel={`${n}. ${item.name}: ${reviewCopy.skipped}`}
        style={[styles.card, styles.row, { backgroundColor: t.surface }]}
      >
        <Text style={[label, { color: t.muted, width: 22 }]}>{n}</Text>
        <Text style={[label, { color: t.muted, flex: 1 }]}>{item.name}</Text>
        {/* In words, muted: no icon or colour (as the gym day's "not possible here" line) */}
        <Text style={[caption, { color: t.muted }]}>{reviewCopy.skipped}</Text>
      </View>
    );
  }
  return (
    <View testID={`review-exercise-${item.slot}`} style={[styles.card, { backgroundColor: t.surface }]}>
      {/* One screen-reader stop: "2. Dumbbell bench press, 2 of 3 sets done" ("2/3" reads as a date) */}
      <View
        testID={`review-head-${item.slot}`}
        accessible
        accessibilityRole="header"
        accessibilityLabel={rfmt('head.a11y', { n, name: item.name, done: item.done, total: item.total })}
        style={styles.row}
      >
        <Text style={[label, { color: t.muted, width: 22 }]}>{n}</Text>
        <Text style={[label, { color: t.text, flex: 1, fontFamily: fonts.body600 }]}>{item.name}</Text>
        <Text style={[caption, { color: t.muted, fontFamily: fonts.numeral600 }]}>
          {rfmt('head.count', { done: item.done, total: item.total })}
        </Text>
      </View>
      {pb ? (
        <View testID={`review-pb-${item.slot}`} accessible accessibilityLabel={pbCopy.badge} style={[styles.row, { paddingLeft: 22 }]}>
          <PbBadge />
        </View>
      ) : null}
      {pb && onSharePb ? <SharePbButton lift={item.name} onPress={onSharePb} /> : null}
      {item.swappedFrom ? (
        <View testID={`review-swapped-${item.slot}`} style={[styles.row, { paddingLeft: 22 }]}>
          <Icon name="swap_horiz" size={16} color={t.accent} />
          <Text style={[caption, { color: t.muted }]}>{rfmt('swapped', { name: item.swappedFrom })}</Text>
        </View>
      ) : null}
      {item.sets.map((s, i) => {
        const hr = setHrText(s.hr);
        return (
          <View key={i} accessible accessibilityLabel={`${s.label}: ${s.spoken}${hr ? `. ${hr.spoken}` : ''}`} style={{ gap: 2 }}>
            <View style={[styles.row, { paddingLeft: 22 }]}>
              {/* A minimum, not a fixed width: at large text the word stays whole ("Warm‑up") and the value wraps under it */}
              <Text style={[body, { color: t.muted, minWidth: 84, flexShrink: 0 }]}>{s.label}</Text>
              <Text style={[body, { color: s.done ? t.text : t.muted, fontFamily: s.done ? fonts.numeral600 : undefined }]}>{s.text}</Text>
            </View>
            {hr ? (
              <View testID={`review-hr-${item.slot}-${i}`} style={[styles.row, { paddingLeft: 22 + 84 + 8 }]}>
                <Icon name="favorite" size={14} color={t.muted} />
                <Text style={[caption, { color: t.muted, flexShrink: 1 }]}>{hr.text}</Text>
              </View>
            ) : null}
          </View>
        );
      })}
      {next ? (
        <View testID={`review-next-${item.slot}`} accessible accessibilityLabel={next.spoken} style={[styles.row, { paddingLeft: 22, paddingTop: 4 }]}>
          <Icon name="trending_up" size={18} color={t.accent} />
          <Text style={[label, { color: t.text, flex: 1 }]}>{next.text}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * "How hard was it overall?" (P13): the four chips, the stored rating selected (a rating from
 * another app shows as its nearest chip). A tap saves that chip's value; the selected chip again
 * clears it. Saved at once, offline too (sessionEffort.ts); the row's live query shows the change.
 */
function EffortCard({ db, clientId, effort }: { db: Db; clientId: string; effort: number | null }) {
  const { t } = useTheme();
  const selected = chipFor(effort);
  return (
    <View testID="review-effort" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.muted }]}>{effortCopy.question}</Text>
      <View
        testID="review-effort-group"
        accessibilityRole="radiogroup"
        accessibilityLabel={effortCopy.question}
        accessibilityHint={effortCopy.questionHint}
        style={styles.chips}
      >
        {EFFORT_CHIPS.map((c) => {
          const on = selected === c.key;
          return (
            <Pressable
              key={c.key}
              testID={`review-effort-${c.key}`}
              accessibilityRole="radio"
              accessibilityLabel={c.label}
              accessibilityState={{ checked: on }}
              onPress={() => {
                // Only a broken row could refuse it; the chips then simply stay as they were
                setSessionEffort(db, clientId, on ? null : c.value).catch(() => undefined);
              }}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
            >
              {/* Selected by a tick and weight too, never colour alone */}
              {on ? <Icon name="check" size={18} color={t.text} /> : null}
              <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * "Did anything hurt?" (#994): No or Yes; with Yes, where (knee, back, shoulder, other) and an
 * optional note. Each tap saves at once (sessionHurt.ts), and the selected answer again clears it.
 * The note saves when the field is left. Nothing here is logged: a refused save keeps what's shown.
 */
function HurtCard({ db, clientId, hurt }: { db: Db; clientId: string; hurt: HurtAnswer | null }) {
  const { t } = useTheme();
  const [note, setNote] = useState(hurt?.note ?? '');
  const save = (h: HurtAnswer | null) => {
    setSomethingHurt(db, clientId, h).catch(() => undefined);
  };
  const yes = hurt?.answer === 'yes';
  const chip = (key: string, text: string, on: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      testID={`review-hurt-${key}`}
      accessibilityRole="radio"
      accessibilityLabel={text}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
    >
      {on ? <Icon name="check" size={18} color={t.text} /> : null}
      <Text style={[body, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{text}</Text>
    </Pressable>
  );
  return (
    <View testID="review-hurt" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.muted }]}>{reviewCopy['hurt.question']}</Text>
      <View testID="review-hurt-answer" accessibilityRole="radiogroup" accessibilityLabel={reviewCopy['hurt.question']} accessibilityHint={reviewCopy['hurt.question.hint']} style={styles.chips}>
        {chip('no', reviewCopy['hurt.no'], hurt?.answer === 'none', () => save(hurt?.answer === 'none' ? null : { answer: 'none' }))}
        {chip('yes', reviewCopy['hurt.yes'], yes, () => {
          if (yes) {
            setNote('');
            save(null);
          } else save({ answer: 'yes', area: null, note: cleanNote(note) });
        })}
      </View>
      {yes ? (
        <>
          <Text style={[label, { color: t.muted }]}>{reviewCopy['hurt.where']}</Text>
          <View testID="review-hurt-area" accessibilityRole="radiogroup" accessibilityLabel={reviewCopy['hurt.where']} style={styles.chips}>
            {HURT_AREAS.map((a) =>
              chip(`area-${a}`, reviewCopy[`hurt.area.${a}`], hurt?.area === a, () => save({ ...hurt, answer: 'yes', area: hurt?.area === a ? null : a })),
            )}
          </View>
          <TextInput
            testID="review-hurt-note"
            accessibilityLabel={reviewCopy['hurt.note']}
            accessibilityHint={reviewCopy['hurt.note.hint']}
            placeholder={reviewCopy['hurt.note']}
            placeholderTextColor={t.muted}
            value={note}
            maxLength={HURT_NOTE_MAX}
            onChangeText={setNote}
            onEndEditing={() => {
              const n = cleanNote(note);
              if (n !== (hurt?.note ?? null)) save({ ...hurt, answer: 'yes', note: n });
            }}
            maxFontSizeMultiplier={1.6}
            style={[body, { color: t.text, backgroundColor: t.surface2, borderRadius: radii.md, minHeight: 48, paddingHorizontal: 12 }]}
          />
        </>
      ) : null}
    </View>
  );
}

/** The "will sync" line, as the gym day's saved card shows it (GymDayScreen's WillSyncLine). */
function WillSyncLine({ db, clientId }: { db: Db; clientId: string }) {
  const { t } = useTheme();
  const online = useNetwork((s) => s.online);
  useSyncStatus((s) => s.outboxVersion);
  const { pending, attempted } = pendingOpState(db, 'workout_sessions', clientId);
  return pending && (online === false || attempted) ? (
    <Text testID="summary-will-sync" style={[label, { color: t.muted }]}>
      {gymCopy['summary.saved.offline']}
    </Text>
  ) : null;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 10 },
  card: { borderRadius: radii.lg, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  // As the activity summary's effort chips: 48 dp, wrapping to two rows at large text
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, flexGrow: 1, flexDirection: 'row', gap: 4, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
});

/** The shared (server) shape, every number present, for the activity line. */
function localEnrichment(e: SharedEnrichment): ActivityEnrichment {
  return { avgHr: e.avgHr ?? null, maxHr: e.maxHr ?? null, activeKcal: e.activeKcal ?? null, totalKcal: e.totalKcal ?? null, distanceM: e.distanceM ?? null, from: e.from ?? [], readAt: e.readAt };
}

/** A cardio block's numbers: "Avg 131 bpm · max 150 · 96 kcal". */
function cardioNumbers(e: SharedEnrichment, sep = ' · '): string {
  const parts: string[] = [];
  if (e.avgHr != null) parts.push(activityCopy.avgHr(e.avgHr));
  if (e.maxHr != null) parts.push(activityCopy.maxHr(e.maxHr));
  if (e.activeKcal != null) parts.push(activityCopy.kcal(Math.round(e.activeKcal)));
  else if (e.totalKcal != null) parts.push(activityCopy.totalKcal(Math.round(e.totalKcal)));
  return parts.join(sep);
}

