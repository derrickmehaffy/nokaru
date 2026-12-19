/**
 * A workout's Health Connect numbers in one line, with their source app: on the workout summary
 * and on a gym session's review (design goals 4 and 6).
 */
import { Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';
import { activityCopy } from './copy';
import { enrichmentEmpty, sourceNames } from './enrichment';
import type { ActivityEnrichment } from './schema';
import { distanceText } from './gps/distance';
import { spokenText } from '@/units/display';

/** "Avg 128 bpm · max 151 · 220 kcal" and "from Zepp", or "Waiting for strap data" while it's empty. */
export function EnrichmentLine({ e, units }: { e: ActivityEnrichment; units: 'imperial' | 'metric' }) {
  const { t } = useTheme();
  if (enrichmentEmpty(e)) {
    return (
      <Text testID="activity-enrichment-waiting" style={[caption, { color: t.muted }]}>
        {activityCopy.waitingForStrap}
      </Text>
    );
  }
  const parts: string[] = [];
  if (e.avgHr != null) parts.push(activityCopy.avgHr(e.avgHr));
  if (e.maxHr != null) parts.push(activityCopy.maxHr(e.maxHr));
  if (e.activeKcal != null) parts.push(activityCopy.kcal(Math.round(e.activeKcal)));
  else if (e.totalKcal != null) parts.push(activityCopy.totalKcal(Math.round(e.totalKcal)));
  if (e.distanceM != null) parts.push(distanceText(e.distanceM, units));
  const from = sourceNames(e.from);
  return (
    <View testID="activity-enrichment" style={{ gap: 2 }}>
      <Text accessibilityLabel={spokenText(parts.join(', '))} style={[body, { color: t.text }]}>
        {parts.join(' · ')}
      </Text>
      {from ? <Text style={[caption, { color: t.muted }]}>{activityCopy.fromApp(from)}</Text> : null}
    </View>
  );
}
