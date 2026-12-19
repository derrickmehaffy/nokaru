/**
 * A saved ad-hoc workout's summary (owner request 2026-12-07): from Move's Recent workouts and
 * History's day, read-only, in the gym review's layout (SessionReview) so both read as one family.
 * The type and day in the header; then one card with the time, moving time and distance, how hard
 * and how it felt, and Health Connect's numbers with their source app; then the note.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { and, eq, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { uses24hClock } from '@/features/gyms/locale';
import { clockLabel } from '@/features/gym/review';
import { longDay } from '@/features/history/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title } from '@/theme/type';
import { useIsWide } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { activityCopy, typeName } from './copy';
import { effortCopy } from './effort';
import { EnrichmentLine } from './EnrichmentLine';
import { HrZonesLine } from './HrZonesLine';
import { enrichmentEmpty, sourceNames } from './enrichment';
import { movingMinutes } from './minutes';
import { activitySessions, type ActivitySessionRow } from './schema';
import { appName } from './sources';
import { distanceText } from './gps/distance';
import { spokenText } from '@/units/display';

/** A live (not deleted) workout by its clientId, or null. */
export function activityById(db: Db, clientId: string): ActivitySessionRow | null {
  return db.select().from(activitySessions).where(and(eq(activitySessions.clientId, clientId), isNull(activitySessions.deletedAt))).get() ?? null;
}

const FELT: Record<NonNullable<ActivitySessionRow['feel']>, string> = { easy: activityCopy.feltEasy, ok: activityCopy.feltOk, hard: activityCopy.feltHard };

/** "32 min moving · 3.10 mi · paused 4 min": moving time, the distance when there is one, pauses when there were any. */
export function summaryTotals(r: ActivitySessionRow, units: 'imperial' | 'metric'): string {
  const parts = [activityCopy.summaryMoving(movingMinutes(r))];
  if (r.distanceM != null) parts.push(distanceText(r.distanceM, units));
  const paused = Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000) - movingMinutes(r);
  if (r.pauses.length > 0 && paused > 0) parts.push(activityCopy.summaryPaused(paused));
  return parts.join(' · ');
}

/** "Effort 7 · Felt easy": the rating and how it felt, either alone; null with neither. */
export function summaryFeel(r: Pick<ActivitySessionRow, 'effort' | 'feel'>): string | null {
  const parts: string[] = [];
  if (r.effort != null) parts.push(effortCopy.effort(r.effort));
  if (r.feel) parts.push(FELT[r.feel]);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * "from Zepp" for a workout imported from Health Connect: shown unless the strap numbers' own line
 * already names the same app.
 */
export function importedFrom(r: Pick<ActivitySessionRow, 'hcOrigin' | 'enrichment'>): string | null {
  if (!r.hcOrigin) return null;
  const name = appName(r.hcOrigin);
  const numbers = r.enrichment && !enrichmentEmpty(r.enrichment) ? sourceNames(r.enrichment.from) : '';
  return numbers.split(/, | and /).includes(name) ? null : activityCopy.fromApp(name);
}

export function ActivitySummary({ db, clientId }: { db: Db; clientId: string }) {
  const { t } = useTheme();
  // Full screen over the tabs: the frame clears the navigation bar (as the gym review)
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const row = useLive(() => activityById(db, clientId), [db, clientId], ['activity_sessions']);
  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };

  if (!row) {
    return (
      <View testID="activity-review" style={{ flex: 1, backgroundColor: t.bg, paddingBottom: insets.bottom }}>
        <ScreenHeader title={activityCopy.summary} back />
        <View style={[styles.content, column]}>
          <Text testID="activity-review-missing" style={[body, { color: t.muted }]}>
            {activityCopy.summaryMissing}
          </Text>
        </View>
      </View>
    );
  }

  // The workout's own zone when it has one (a trip), else the profile's
  const zone = row.timeZone ?? tz;
  const h24 = uses24hClock();
  const time = `${clockLabel(row.startedAt, zone, h24)} – ${clockLabel(row.endedAt, zone, h24)}`;
  const feel = summaryFeel(row);
  const from = importedFrom(row);
  const note = row.notes?.trim() || null;

  return (
    <View testID="activity-review" style={{ flex: 1, backgroundColor: t.bg, paddingBottom: insets.bottom }}>
      <ScreenHeader title={typeName(row.type)} eyebrow={longDay(row.localDate)} back />
      <ScrollView contentContainerStyle={[styles.content, column]}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text testID="activity-review-time" style={[title, { color: t.text, fontFamily: fonts.numeral600 }]}>
            {time}
          </Text>
          <Text testID="activity-review-totals" accessibilityLabel={spokenText(summaryTotals(row, units))} style={[body, { color: t.text }]}>
            {summaryTotals(row, units)}
          </Text>
          {feel ? (
            <Text testID="activity-review-feel" style={[body, { color: t.text }]}>
              {feel}
            </Text>
          ) : null}
          {row.enrichment && !enrichmentEmpty(row.enrichment) ? <EnrichmentLine e={row.enrichment} units={units} /> : null}
          <HrZonesLine type={row.type} startedAt={row.startedAt} endedAt={row.endedAt} localDate={row.localDate} />
          {from ? (
            <Text testID="activity-review-from" style={[caption, { color: t.muted }]}>
              {from}
            </Text>
          ) : null}
        </View>
        {note ? (
          <View testID="activity-review-note" style={[styles.card, { backgroundColor: t.surface }]}>
            <Text style={[label, { color: t.muted }]}>{activityCopy.summaryNote}</Text>
            <Text style={[body, { color: t.text }]}>{note}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

// The gym review's spacing and cards (SessionReview), so the two summaries match
const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 10 },
  card: { borderRadius: radii.lg, padding: 14, gap: 8 },
});
