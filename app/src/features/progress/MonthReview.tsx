/**
 * Month in review on Progress (docs/reference/review-share-sleep-media.md §1, owner decision
 * 2026-12-03), from data on the device:
 * - **MonthReviewTop:** last month's review at the top of Progress on days 1–7 of a new month,
 *   with Dismiss (that month only; kv on this phone, never sent).
 * - **MonthReviewRow:** "Month in review" under the consistency calendar, for the month it shows;
 *   it opens to the same lines.
 *
 * Cover first: every row is 48 dp or more and wraps at 200% text; icons are decoration (each row's
 * words carry it, one TalkBack label per row); gold only on the personal-best icon (spec §15).
 */
import { and, isNull, sql } from 'drizzle-orm';
import Storage from 'expo-sqlite/kv-store';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { emaTrend, REVIEW_TREND_LEAD_DAYS, type Units } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { weighInsRaw } from '@/data/queries';
import { liftName } from '@/features/gym/library';
import { personalBests } from '@/features/gym/personalBest';
import { workoutSessions } from '@/features/gym/schema';
import { monthMarks } from '@/features/history/queries';
import { addDays } from '@/features/history/logic';
import { monthSpan, shownDay } from '@/features/history/consistency';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ShareMonthButton, ShareMonthSheet } from './ShareMonth';
import { dismissLabel, hasReview, monthReview, reviewCopy, reviewLines, reviewTitle, topReviewMonth, type MonthReview } from './monthReview';
import { spokenText, useUnitPrefs } from '@/units/display';

/** Months whose top card was dismissed on this phone. Account data: cleared with the account (auth/accountDeviceState.ts). */
export const MONTH_REVIEW_DISMISSED_KEY = 'progress.monthReviewDismissed';

function readDismissed(): string[] {
  try {
    const raw = Storage.getItemSync(MONTH_REVIEW_DISMISSED_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const isMonthReviewDismissed = (month: string) => readDismissed().includes(month);

export function dismissMonthReview(month: string): void {
  // Only the latest few are kept: the card only ever shows last month
  const list = [...readDismissed().filter((m) => m !== month), month].slice(-3);
  Storage.setItemSync(MONTH_REVIEW_DISMISSED_KEY, JSON.stringify(list));
}

export function clearMonthReviewDismissed(): void {
  try {
    Storage.removeItemSync(MONTH_REVIEW_DISMISSED_KEY);
  } catch {
    // ignore
  }
}

/** One month's review from the local tables. */
export function monthReviewOf(db: Db, month: string, today: string, startDate: string | null): MonthReview {
  const { from, to } = monthSpan(month);
  const marks = monthMarks(db, from, to);
  const sessions = db
    .select({ clientId: workoutSessions.clientId, localDate: workoutSessions.localDate, startedAt: workoutSessions.startedAt, sequenceNo: workoutSessions.sequenceNo, sets: workoutSessions.sets })
    .from(workoutSessions)
    .where(and(isNull(workoutSessions.deletedAt), sql`json_array_length(${workoutSessions.sets}) > 0`, sql`${workoutSessions.localDate} <= ${to}`))
    .all();
  const pbs = personalBests(sessions);
  const dateOf = new Map(sessions.map((s) => [s.clientId, s.localDate]));
  const bests = [...pbs].map(([clientId, ids]) => ({ localDate: dateOf.get(clientId) ?? '', exerciseIds: ids }));
  // Raw weigh-ins: the shared trend picks each day's (A2), as get_month_review does (#961)
  const trend = emaTrend(weighInsRaw(db, addDays(from, -REVIEW_TREND_LEAD_DAYS), to));
  return monthReview({
    month,
    moveDays: [...marks.workouts, ...marks.activities],
    bests,
    trend,
    inRange: (d) => shownDay(d, today, startDate) && d >= from && d <= to,
  });
}

const TABLES = ['workout_sessions', 'activity_sessions', 'weight_entries'] as const;
const nameOf = liftName;

export function useMonthReview(db: Db, month: string, today: string, startDate: string | null): MonthReview {
  return useLive(() => monthReviewOf(db, month, today, startDate), [db, month, today, startDate], TABLES);
}

/** The review's lines: one row each, words first, icon as decoration. */
function Lines({ review, units }: { review: MonthReview; units: Units }) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      {reviewLines(review, units, nameOf, showBoth).map((line) => (
        <View key={line.id} testID={`month-review-${line.id}`} accessible accessibilityLabel={spokenText(line.text)} style={styles.line}>
          <Icon name={line.icon} size={20} color={line.id === 'bests' ? t.gold : t.muted} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{line.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** Last month's review at the top of Progress, on days 1–7 of a new month, until dismissed. */
export function MonthReviewTop({ db, today, startDate, units, onShare }: { db: Db; today: string; startDate: string | null; units: Units; onShare?: (month: string) => void }) {
  const month = topReviewMonth(today);
  const [dismissed, setDismissed] = useState<string | null>(null);
  // A month before the start date shows nothing: its days are out of range (shownDay), so it has no review
  if (!month || dismissed === month || isMonthReviewDismissed(month)) return null;
  return <TopCard db={db} month={month} today={today} startDate={startDate} units={units} onDismiss={() => setDismissed(month)} onShare={onShare} />;
}

function TopCard({ db, month, today, startDate, units, onDismiss, onShare }: { db: Db; month: string; today: string; startDate: string | null; units: Units; onDismiss: () => void; onShare?: (month: string) => void }) {
  const { t } = useTheme();
  const review = useMonthReview(db, month, today, startDate);
  if (!hasReview(review)) return null;
  return (
    <View testID="month-review-top" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.text }]}>
        {reviewTitle(month)}
      </Text>
      <Lines review={review} units={units} />
      <View style={styles.actions}>
      {onShare ? <ShareMonthButton month={month} onPress={() => onShare(month)} /> : <View />}
      <Pressable
        testID="month-review-dismiss"
        accessibilityRole="button"
        accessibilityLabel={dismissLabel(month)}
        onPress={() => {
          dismissMonthReview(month);
          onDismiss();
        }}
        style={styles.dismiss}
      >
        <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{reviewCopy.dismiss}</Text>
      </Pressable>
      </View>
    </View>
  );
}

/** "Month in review" under the consistency calendar, for the month it shows; opens to its lines. */
export function MonthReviewRow({ db, month, today, startDate, units, onShare }: { db: Db; month: string; today: string; startDate: string | null; units: Units; onShare?: (month: string) => void }) {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  const review = useMonthReview(db, month, today, startDate);
  if (!hasReview(review)) return null;
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        testID="month-review-row"
        accessibilityRole="button"
        accessibilityLabel={reviewTitle(month)}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={styles.row}
      >
        <Text style={[label, { color: t.text, flex: 1, fontFamily: fonts.body600 }]}>{reviewCopy.row}</Text>
        <Icon name={open ? 'expand_less' : 'expand_more'} size={24} color={t.muted} />
      </Pressable>
      {open ? <Lines review={review} units={units} /> : null}
      {open && onShare ? <ShareMonthButton month={month} onPress={() => onShare(month)} /> : null}
    </View>
  );
}

/**
 * The share sheet for a month, for the screen to render LAST (the sheet host covers the container it
 * sits in: inside a card it would cover only the card; QA 2 on #910, as on #469 and #473).
 */
export function ShareMonthFor({ db, month, today, startDate, units, onClose }: { db: Db; month: string; today: string; startDate: string | null; units: Units; onClose: () => void }) {
  const review = useMonthReview(db, month, today, startDate);
  if (!hasReview(review)) return null;
  return <ShareMonthSheet month={month} review={review} units={units} onClose={onClose} />;
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' },
  dismiss: { alignSelf: 'flex-end', minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
});
