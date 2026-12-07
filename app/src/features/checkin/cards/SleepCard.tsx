/**
 * The check-in's sleep card (P7 PR 2, design 2026-12-02-sleep-app §4): "This week: avg 7 h 05 m
 * asleep · 5 of 7 nights recorded · bedtime within ±45 min on 4 nights", a 7-night sparkline in
 * plain Views with one TalkBack label for the week, and an "About these numbers" note. Hidden
 * without the server's `sleepNights` or with fewer than 4 nights. Worked out here from the
 * `sleep_nights` rows, never from or into the week's stats: nothing about sleep is stored on the
 * check-in or sent with it.
 *
 * Bedtime (review-share-sleep-media.md §3, option B): "Usual bedtime this week: around 11:10 PM",
 * and, when the user sets one, "You aimed for 11:00 PM · within 30 min on 4 nights". The aim is
 * theirs, kept on this phone (sleepBedtime.ts); there's no notification and no score.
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
import { body, caption, fonts } from '@/theme/type';
import { TimeSheet } from '@/features/reminders/RemindersRows';
import { timeLabel } from '@/features/reminders/prefs';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import { AIM_WINDOW_MIN, BEDTIME_CHOICES, readBedtime, saveBedtime } from '../sleepBedtime';
import { hoursMinutes, nearAimedBedtime, sleepWeek, type SleepWeek } from '../sleepWeek';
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
      <Bedtime week={week} />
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

/** The usual bedtime, and the bedtime the user aims for if they set one, with Set, Change and Remove. */
function Bedtime({ week }: { week: SleepWeek }) {
  const { t } = useTheme();
  const [aim, setAim] = useState(readBedtime);
  const [picking, setPicking] = useState(false);
  const near = aim ? nearAimedBedtime(week, aim, AIM_WINDOW_MIN) : 0;
  const aimed = !aim
    ? null
    : near === 0
      ? cfmt('checkin.sleep.aimedOnly', { time: timeLabel(aim) })
      : cfmt(near === 1 ? 'checkin.sleep.aimedOne' : 'checkin.sleep.aimed', { time: timeLabel(aim), window: AIM_WINDOW_MIN, n: near });
  const pick = (time: string | null) => {
    saveBedtime(time);
    setAim(time);
    setPicking(false);
  };
  return (
    <View style={{ gap: 4 }}>
      {week.usualBedtime ? (
        <Text testID="checkin-sleep-usual" style={[body, { color: t.text }]}>
          {cfmt('checkin.sleep.usual', { time: timeLabel(week.usualBedtime) })}
        </Text>
      ) : null}
      {aimed ? (
        <Text testID="checkin-sleep-aimed" style={[body, { color: t.text }]}>
          {aimed}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable testID="checkin-sleep-set-bedtime" accessibilityRole="button" onPress={() => setPicking(true)} style={styles.action}>
          <Text style={[body, { color: t.accent, fontFamily: fonts.body600 }]}>{checkinCopy[aim ? 'checkin.sleep.changeBedtime' : 'checkin.sleep.setBedtime']}</Text>
        </Pressable>
        {aim ? (
          <Pressable testID="checkin-sleep-remove-bedtime" accessibilityRole="button" onPress={() => pick(null)} style={styles.action}>
            <Text style={[body, { color: t.accent, fontFamily: fonts.body600 }]}>{checkinCopy['checkin.sleep.removeBedtime']}</Text>
          </Pressable>
        ) : null}
      </View>
      <TimeSheet visible={picking} value={aim ?? '23:00'} title={checkinCopy['checkin.sleep.bedtimeSheet']} choices={BEDTIME_CHOICES} onPick={pick} onClose={() => setPicking(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  action: { minHeight: 48, justifyContent: 'center' },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  slot: { flex: 1, justifyContent: 'flex-end', height: '100%' },
  bar: { borderRadius: 2 },
  about: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
});
