import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { pendingOpState } from '@/data/outbox';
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
import { buildReview, clockLabel, reviewCopy, rfmt, totalsLine, type ReviewItem } from './review';
import { PbBadge } from './PbBadge';
import { pbCopy, personalBests, strengthSessions } from './personalBest';
import { sessionById } from './reviewData';
import { nextTimeLines, strengthRows, type NextTimeLine } from './reviewNextTime';
import { GymButton } from './ui';

/**
 * The gym session review (read-only): shown after Finish, and from a gym day in History. Built
 * from the saved row only (review.ts says what that can and can't tell). `onDone` adds the Done
 * button (after Finish); from History the header's Back is enough.
 */
export function SessionReview({ db, clientId, onDone }: { db: Db; clientId: string; onDone?: () => void }) {
  const { t } = useTheme();
  const wide = useIsWide();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const row = useLive(() => sessionById(db, clientId), [db, clientId], ['workout_sessions', 'gyms']);
  const gym = useLive(() => (row ? gymRefLabel(db, row.gymId, row.gymClientId) : null), [db, row], ['gyms']);
  // The exercises this session set a personal best on (against every earlier session)
  const pbs = useLive(() => personalBests(strengthSessions(db)).get(clientId) ?? new Set<string>(), [db, clientId], ['workout_sessions']);
  // "Next time" per lift: the gym day's hint, with this session as last time (read-only)
  const next = useLive(() => (row ? nextTimeLines(row, strengthRows(db)) : new Map<string, NextTimeLine>()), [db, row], ['workout_sessions']);
  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };

  if (!row) {
    return (
      <View testID="session-review" style={{ flex: 1, backgroundColor: t.bg }}>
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
  const eyebrow = [longDay(r.localDate), rfmt('eyebrow.session', { n: r.sequenceNo, week: r.week })].join(' · ');
  let n = 0;

  return (
    <View testID="session-review" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={r.walkOnly ? reviewCopy['title.walk'] : reviewCopy.title} eyebrow={eyebrow} back={!onDone} />
      <ScrollView contentContainerStyle={[styles.content, column]}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {where ? <Text style={[body, { color: t.muted }]}>{where}</Text> : null}
          <Text testID="session-review-time" style={[title, { color: t.text, fontFamily: fonts.numeral600 }]}>
            {time}
          </Text>
          <Text testID="session-review-totals" style={[body, { color: t.text }]}>
            {totalsLine(r)}
          </Text>
        </View>

        {r.items.map((item) => (
          <Item
            key={item.kind === 'cardio' ? `cardio-${item.cardio}` : item.slot}
            item={item}
            n={item.kind === 'cardio' ? 0 : ++n}
            pb={item.kind === 'exercise' && pbs.has(item.exerciseId)}
            next={item.kind === 'exercise' ? (next.get(item.exerciseId) ?? null) : null}
          />
        ))}

        {onDone ? (
          <>
            <WillSyncLine db={db} clientId={clientId} />
            <GymButton testID="session-review-done" primary label={reviewCopy.done} onPress={onDone} />
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Item({ item, n, pb, next }: { item: ReviewItem; n: number; pb: boolean; next: NextTimeLine | null }) {
  const { t } = useTheme();
  if (item.kind === 'cardio') {
    return (
      <View testID={`review-cardio-${item.cardio}`} style={[styles.card, styles.row, { backgroundColor: t.surface }]}>
        <Icon name="directions_walk" size={20} color={t.muted} />
        <Text style={[label, { color: t.text, flex: 1 }]}>{item.name}</Text>
        <Text style={[label, { color: t.text, fontFamily: fonts.numeral600 }]}>{rfmt('cardio.minutes', { min: item.minutes })}</Text>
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
      {item.swappedFrom ? (
        <View testID={`review-swapped-${item.slot}`} style={[styles.row, { paddingLeft: 22 }]}>
          <Icon name="swap_horiz" size={16} color={t.accent} />
          <Text style={[caption, { color: t.muted }]}>{rfmt('swapped', { name: item.swappedFrom })}</Text>
        </View>
      ) : null}
      {item.sets.map((s, i) => (
        <View key={i} accessible accessibilityLabel={`${s.label}: ${s.text}`} style={[styles.row, { paddingLeft: 22 }]}>
          {/* A minimum, not a fixed width: at large text the word stays whole ("Warm‑up") and the value wraps under it */}
          <Text style={[body, { color: t.muted, minWidth: 84, flexShrink: 0 }]}>{s.label}</Text>
          <Text style={[body, { color: s.done ? t.text : t.muted, fontFamily: s.done ? fonts.numeral600 : undefined }]}>{s.text}</Text>
        </View>
      ))}
      {next ? (
        <View testID={`review-next-${item.slot}`} accessible accessibilityLabel={next.spoken} style={[styles.row, { paddingLeft: 22, paddingTop: 4 }]}>
          <Icon name="trending_up" size={18} color={t.accent} />
          <Text style={[label, { color: t.text, flex: 1 }]}>{next.text}</Text>
        </View>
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
});
