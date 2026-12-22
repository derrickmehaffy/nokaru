import { pausedOn } from '@nokaru/shared';
import { useState } from 'react';
import { Text } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { waterTotalsBetween } from '@/features/history/queries';
import { livePauses } from '@/features/pauses/data';
import { useWaterSettings } from '@/features/water/settings';
import { formatAmount, spokenAmount, type WaterUnit } from '@/features/water/units';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { averageOf, daysAtTarget, rangeDates, streak, type BarRange } from './bars';
import { DailyBars } from './DailyBars';
import { useUnitPrefs } from '@/units/display';

export const waterProgressCopy = {
  title: 'Water',
  avg: 'Avg {avg} a day · goal {goal}',
  none: 'No water logged in this range.',
  atGoal: 'At goal {n} of {of} days',
  streak: '{n}-day streak at goal',
  streakOne: '1 day at goal so far',
  noStreak: 'Reach your goal to start a streak',
} as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));

/**
 * Progress › Water: each day's total for the last 7 or 30 days against the goal (device setting),
 * the average, days at goal, and the streak of days at goal (today counts once it's reached).
 */
export function WaterProgress({ db, today, start, unit }: { db: Db; today: string; start: string; unit: WaterUnit }) {
  const showBoth = useUnitPrefs().showBoth;
  const { t } = useTheme();
  const [range, setRange] = useState<BarRange>('7d');
  const goal = useWaterSettings(unit).goalMl;
  // From the start date: the streak may run longer than the chart
  const totals = useLive(() => waterTotalsBetween(db, start, today), [db, start, today], ['water_entries']);
  const days = rangeDates(range, today, start).map((d) => ({ localDate: d, value: totals.get(d) ?? null }));
  const avg = averageOf(days);
  const atGoal = daysAtTarget(days, goal);
  // A planned break's days neither count nor break the streak (pauses.md §3c)
  const breaks = useLive(() => livePauses(db), [db], ['pauses']);
  const run = streak((d) => totals.get(d) ?? null, goal, today, start, (d) => pausedOn(breaks, d));
  const streakText = run === 0 ? waterProgressCopy.noStreak : run === 1 ? waterProgressCopy.streakOne : fill(waterProgressCopy.streak, { n: run });
  const avgText = avg == null ? waterProgressCopy.none : fill(waterProgressCopy.avg, { avg: formatAmount(avg, unit, showBoth), goal: formatAmount(goal, unit, showBoth) });
  const atGoalText = fill(waterProgressCopy.atGoal, { n: atGoal, of: days.length });
  const rangeWords = range === '7d' ? 'last 7 days' : 'last 30 days';
  const spoken =
    avg == null
      ? `Water, ${rangeWords}: nothing logged.`
      : `Water, ${rangeWords}: average ${spokenAmount(avg, unit, showBoth)} a day, goal ${spokenAmount(goal, unit, showBoth)}. At goal ${atGoal} of ${days.length} days.`;

  return (
    <DailyBars
      testID="water-progress"
      title={waterProgressCopy.title}
      range={range}
      onRange={setRange}
      days={days}
      target={goal}
      format={(v) => formatAmount(v, unit, showBoth)}
      spoken={spoken}
    >
      <Text testID="water-progress-avg" style={[label, { color: t.text }]}>
        {avgText}
      </Text>
      {avg != null ? (
        <Text testID="water-progress-at-goal" style={[label, { color: t.muted }]}>
          {atGoalText}
        </Text>
      ) : null}
      <Text testID="water-progress-streak" style={[label, { color: t.muted }]}>
        {streakText}
      </Text>
    </DailyBars>
  );
}
