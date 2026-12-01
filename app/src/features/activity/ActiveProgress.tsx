/**
 * Progress › Active minutes (design goal 7): each day's gym cardio plus ad-hoc workouts' moving
 * time for the last 7 or 30 days, with the range's total against the 150-a-week guideline the
 * weekly check-in uses, and the average a day.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { rangeDates, type BarRange } from '@/features/progress/bars';
import { DailyBars } from '@/features/progress/DailyBars';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { activeMinutesByDay } from './minutes';

export const activeProgressCopy = {
  title: 'Active minutes',
  total: '{total} min · avg {avg} a day',
  none: 'No workouts in this range yet.',
} as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

export function ActiveProgress({ db, today, start }: { db: Db; today: string; start: string }) {
  const { t } = useTheme();
  const [range, setRange] = useState<BarRange>('7d');
  const dates = rangeDates(range, today, start);
  const from = dates[0] ?? today;
  const minutes = useLive(() => activeMinutesByDay(db, from, today), [db, from, today], ['workout_sessions', 'activity_sessions']);
  const days = dates.map((d) => ({ localDate: d, value: minutes.get(d) ?? null }));
  const total = days.reduce((sum, d) => sum + (d.value ?? 0), 0);
  const avg = days.length ? Math.round(total / days.length) : 0;
  const rangeWords = range === '7d' ? 'last 7 days' : 'last 30 days';
  const text = total === 0 ? activeProgressCopy.none : fill(activeProgressCopy.total, { total, avg });
  const spoken = total === 0 ? `Active minutes, ${rangeWords}: none yet.` : `Active minutes, ${rangeWords}: ${total} in all, average ${avg} a day.`;
  return (
    <DailyBars
      testID="active-progress"
      title={activeProgressCopy.title}
      range={range}
      onRange={setRange}
      days={days}
      target={null}
      format={(v) => `${Math.round(v)}`}
      spoken={spoken}
    >
      <Text testID="active-progress-total" style={[label, { color: t.text }]}>
        {text}
      </Text>
    </DailyBars>
  );
}
