/**
 * The check-in's sleep card (P7 PR 2, design 2026-12-02-sleep-app §4): "This week: avg 7 h 05 m
 * asleep · 5 of 7 nights recorded · bedtime within ±45 min on 4 nights", a 7-night sparkline in
 * plain Views with one TalkBack label for the week, and an "About these numbers" note. Hidden
 * without the server's `sleepNights` or with fewer than 4 nights. Worked out here from the
 * `sleep_nights` rows, never from or into the week's stats: nothing about sleep is stored on the
 * check-in or sent with it.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { appName } from '@/features/activity/sources';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useHealthState } from '@/features/health/healthState';
import { nightsBetween } from '@/features/health/sleep/data';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import { hoursMinutes, sleepWeek } from '../sleepWeek';
import { Card, CardLabel } from './ui';

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

export function SleepCard({ db, dates }: { db: Db; dates: readonly string[] }) {
  const announced = useAppConfig((s) => s.sleepNights);
  if (!announced || dates.length !== 7) return null;
  return <SleepWeekCard db={db} dates={dates} />;
}

function SleepWeekCard({ db, dates }: { db: Db; dates: readonly string[] }) {
  const { t } = useTheme();
  const origin = useHealthState((s) => s.sleepOrigin);
  const [about, setAbout] = useState(false);
  const nights = useLive(() => nightsBetween(db, dates[0], dates[6]), [db, dates.join()], ['sleep_nights']);
  const week = sleepWeek(dates, nights);
  if (!week) return null;
  const line = [
    cfmt('checkin.sleep.line', { time: hoursMinutes(week.avgMinutes), kind: checkinCopy[week.inBed ? 'checkin.sleep.inBed' : 'checkin.sleep.asleep'], n: week.recorded }),
    ...(week.nearUsualBedtime !== null ? [cfmt('checkin.sleep.bedtime', { n: week.nearUsualBedtime })] : []),
  ].join(' · ');
  const max = Math.max(1, ...week.perDay.map((m) => m ?? 0));
  const H = 36;
  const spoken = cfmt('checkin.sleep.spark', {
    nights: week.perDay
      .map((m, i) => (m === null ? cfmt('checkin.sleep.sparkNone', { day: weekday(dates[i]) }) : cfmt('checkin.sleep.sparkNight', { day: weekday(dates[i]), time: hoursMinutes(m) })))
      .join(', '),
  });
  return (
    <Card testID="card-sleep">
      <CardLabel icon="bedtime">{checkinCopy['checkin.sleep.title']}</CardLabel>
      <Text testID="checkin-sleep-line" style={[body, { color: t.text }]}>
        {line}
      </Text>
      <View testID="checkin-sleep-spark" accessible accessibilityLabel={spoken} style={[styles.bars, { height: H }]}>
        {week.perDay.map((m, i) => (
          <View key={dates[i]} style={styles.slot}>
            {m !== null ? <View style={[styles.bar, { height: Math.max(2, (m / max) * H), backgroundColor: t.muted }]} /> : null}
          </View>
        ))}
      </View>
      <Pressable testID="checkin-sleep-about" accessibilityRole="button" accessibilityState={{ expanded: about }} onPress={() => setAbout((v) => !v)} style={styles.about}>
        <Icon name="info" size={18} color={t.muted} />
        <Text style={[caption, { color: t.muted, flex: 1 }]}>{checkinCopy['checkin.sleep.about']}</Text>
      </Pressable>
      {about ? (
        <Text testID="checkin-sleep-info" style={[caption, { color: t.text }]}>
          {cfmt('checkin.sleep.info', { app: origin ? appName(origin) : checkinCopy['checkin.sleep.yourWatch'] })}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  slot: { flex: 1, justifyContent: 'flex-end', height: '100%' },
  bar: { borderRadius: 2 },
  about: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
});
