import { useState } from 'react';
import { Text } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { stepsBetween } from '@/features/history/queries';
import { groupThousands } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { averageOf, daysAtTarget, rangeDates, type BarRange } from './bars';
import { DailyBars } from './DailyBars';

export const stepsProgressCopy = {
  title: 'Steps',
  avg: 'Avg {avg} a day',
  avgTarget: 'Avg {avg} a day · target {target}',
  none: 'No steps in this range yet. They come from Health Connect.',
  atTarget: 'At target {n} of {of} days',
  // The step target is set at the weekly check-in (stepsTarget.ts); there's no Settings field for it
  noTarget: 'Your weekly check-in sets a step target; it shows here then.',
} as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

/**
 * Progress › Steps: each day's stored steps (Health Connect, read-only) for the last 7 or 30 days,
 * with the step target as a line when one is set, the average and the days at target.
 */
export function StepsProgress({ db, today, start, target }: { db: Db; today: string; start: string; target: number | null }) {
  const { t } = useTheme();
  const [range, setRange] = useState<BarRange>('7d');
  const from = rangeDates(range, today, start)[0] ?? today;
  const steps = useLive(() => stepsBetween(db, from, today), [db, from, today], ['daily_steps']);
  const days = rangeDates(range, today, start).map((d) => ({ localDate: d, value: steps.get(d) ?? null }));
  const avg = averageOf(days);
  const avgN = avg == null ? null : groupThousands(Math.round(avg));
  const avgText =
    avgN == null
      ? stepsProgressCopy.none
      : target != null
        ? fill(stepsProgressCopy.avgTarget, { avg: avgN, target: groupThousands(target) })
        : fill(stepsProgressCopy.avg, { avg: avgN });
  const at = target != null ? daysAtTarget(days, target) : null;
  const rangeWords = range === '7d' ? 'last 7 days' : 'last 30 days';
  const spoken =
    avgN == null
      ? `Steps, ${rangeWords}: none yet.`
      : `Steps, ${rangeWords}: average ${avgN} a day${target != null ? `, target ${groupThousands(target)}. At target ${at} of ${days.length} days` : ''}.`;

  return (
    <DailyBars
      testID="steps-progress"
      title={stepsProgressCopy.title}
      range={range}
      onRange={setRange}
      days={days}
      target={target}
      format={(v) => groupThousands(Math.round(v))}
      spoken={spoken}
    >
      <Text testID="steps-progress-avg" style={[label, { color: t.text }]}>
        {avgText}
      </Text>
      {at != null && avgN != null ? (
        <Text testID="steps-progress-at-target" style={[label, { color: t.muted }]}>
          {fill(stepsProgressCopy.atTarget, { n: at, of: days.length })}
        </Text>
      ) : null}
      {target == null ? (
        <Text testID="steps-progress-no-target" style={[label, { color: t.muted }]}>
          {stepsProgressCopy.noTarget}
        </Text>
      ) : null}
    </DailyBars>
  );
}
