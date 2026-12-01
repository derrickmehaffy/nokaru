/**
 * Today's gym session row (4c): once a session is saved on the profile's day (useProfileToday,
 * like the gym card and History), one compact row under Today's gym card, "Today's gym session ·
 * 52 min · 15 sets" (or "Today's incline walk · 25 min"). It opens App B's review from elsewhere,
 * `/history/session/[clientId]` without `?done=1` (the header's Back, no Done).
 *
 * The words are App B's (#216): `sessionsOn` reads the day's saved, live workout_sessions rows and
 * `historyRowText(buildReview(row))` formats one, as History's row does. The draft is never read
 * for the row; it only hides it while a session is open, because the gym card shows Resume then.
 *
 * Several sessions today: the latest one started (the last of `sessionsOn`, which is in start
 * order). Not `<SessionRows>`: it lists every session in History's words, and works out personal
 * bests over every saved session, a whole-table read Today doesn't need (roadmap §3.6).
 */
import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { fmt, plural } from './copy';
import { nextSequenceNo, useSessionsVersion } from './data';
import { loadDraft } from './draft';
import { useProfileToday } from './profileDate';
import { buildReview, historyRowText, reviewCopy, type SessionReview } from './review';
import { sessionsOn } from './reviewData';
import { MIN_TARGET } from './ui';

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** A number keeps its unit on a wrap ("52 min", "15 sets"): no-break spaces after digits. */
const keepUnits = (s: string) => s.replace(/(\d) /g, '$1\u00A0');

/**
 * "Today's gym session · 52 min · 15 sets": History's row after "Today's". On the cover it wraps
 * at 1× already, so a number and its unit never split across lines.
 */
export function todayRowText(r: SessionReview): string {
  return keepUnits(fmt('today.done.row', { row: lowerFirst(historyRowText(r)) }));
}

/** The row as a screen reader says it, units in words: "Today's gym session, 52 minutes, 15 sets". */
export function todayRowLabel(r: SessionReview): string {
  const title = lowerFirst(r.walkOnly ? reviewCopy['title.walk'] : reviewCopy.title);
  const detail: string[] = [];
  if (r.minutes != null) detail.push(fmt('today.done.minutes.a11y', { n: r.minutes, minuteWord: plural(r.minutes, 'minute', 'minutes') }));
  if (!r.walkOnly) detail.push(fmt('today.done.sets.a11y', { n: r.totals.setsDone, setsWord: plural(r.totals.setsDone, 'set', 'sets') }));
  return detail.length ? fmt('today.done.a11y', { title, detail: detail.join(', ') }) : fmt('today.done.row', { row: title });
}

export function TodaySessionRow({ db, refreshKey }: { db: Db; refreshKey?: unknown }) {
  const { t } = useTheme();
  const router = useRouter();
  const today = useProfileToday();
  const rows = useLive(() => sessionsOn(db, today), [db, today], ['workout_sessions']);
  const version = useSessionsVersion();
  // A session in progress (the gym card's Resume), re-read when the sessions change or Today regains focus.
  const drafting = useMemo(() => {
    const d = loadDraft();
    return d !== null && d.sequenceNo >= nextSequenceNo(db);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version/refreshKey/rows are refresh keys
  }, [db, version, refreshKey, rows]);

  const latest = rows.length ? rows[rows.length - 1] : null;
  if (!latest || drafting) return null;
  const review = buildReview(latest);
  return (
    <Pressable
      testID="today-session-row"
      accessibilityRole="button"
      accessibilityLabel={todayRowLabel(review)}
      accessibilityHint={reviewCopy['history.open']}
      onPress={() => router.push(`/history/session/${latest.clientId}` as Href)}
      style={({ pressed }) => ({
        minHeight: MIN_TARGET,
        borderRadius: radii.lg,
        paddingHorizontal: 16,
        paddingVertical: 12,
        backgroundColor: t.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name="fitness_center" size={20} color={t.muted} />
      <View style={{ flex: 1 }}>
        <Text testID="today-session-row-text" style={[body, { color: t.text }]}>
          {todayRowText(review)}
        </Text>
      </View>
      <Icon name="chevron_right" size={20} color={t.muted} />
    </Pressable>
  );
}
