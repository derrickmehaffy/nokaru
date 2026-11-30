import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { buildReview, historyRowText, reviewCopy } from './review';
import { sessionsOn } from './reviewData';

/** A past day's gym sessions in History, one row each, opening its review. Nothing on a day without. */
export function SessionRows({ db, date }: { db: Db; date: string }) {
  const { t } = useTheme();
  const router = useRouter();
  const rows = useLive(() => sessionsOn(db, date), [db, date], ['workout_sessions']);
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      {rows.map((row) => {
        const text = historyRowText(buildReview(row));
        return (
          <Pressable
            key={row.clientId}
            testID={`history-session-${row.clientId}`}
            accessibilityRole="button"
            accessibilityLabel={text}
            accessibilityHint={reviewCopy['history.open']}
            onPress={() => router.push(`/history/session/${row.clientId}` as Href)}
            style={[styles.row, { backgroundColor: t.surface }]}
          >
            <Icon name="fitness_center" size={20} color={t.accent} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{text}</Text>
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
