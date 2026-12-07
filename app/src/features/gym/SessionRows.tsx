import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { PbBadge } from './PbBadge';
import { pbCopy, personalBests, strengthSessions } from './personalBest';
import { buildReview, historyRowText, reviewCopy } from './review';
import { sessionsOn } from './reviewData';

/** A past day's gym sessions in History, one row each, opening its review. Nothing on a day without. */
export function SessionRows({ db, date }: { db: Db; date: string }) {
  const { t } = useTheme();
  const router = useRouter();
  const rows = useLive(() => sessionsOn(db, date), [db, date], ['workout_sessions']);
  // Personal bests need every earlier session, so they're worked out over all of them
  const pbs = useLive(() => (rows.length ? personalBests(strengthSessions(db)) : new Map<string, Set<string>>()), [db, rows.length], ['workout_sessions']);
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      {rows.map((row) => {
        const text = historyRowText(buildReview(row));
        const pb = pbs.has(row.clientId);
        return (
          <Pressable
            key={row.clientId}
            testID={`history-session-${row.clientId}`}
            accessibilityRole="button"
            accessibilityLabel={pb ? `${text}, ${pbCopy.a11y}` : text}
            accessibilityHint={reviewCopy['history.open']}
            onPress={() => router.push(`/history/session/${row.clientId}` as Href)}
            style={[styles.row, { backgroundColor: t.surface }]}
          >
            <Icon name="fitness_center" size={20} color={t.accent} />
            <View style={{ flex: 1, gap: 4, alignItems: 'flex-start' }}>
              <Text style={[body, { color: t.text }]}>{text}</Text>
              {pb ? <PbBadge testID={`history-session-pb-${row.clientId}`} /> : null}
            </View>
            <Icon name="chevron_right" size={20} color={t.muted} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 16, borderRadius: radii.lg },
});
