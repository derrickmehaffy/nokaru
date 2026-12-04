import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { caption } from '@/theme/type';

/**
 * The compact log bar under a recipe and under Fill (QA 2's UX audit: the old footer took about a
 * third of the cover, and its full-width log button sat where the Recipes tab is on the screen
 * before, so a habitual tab tap logged a meal).
 *
 * One row: the action on the left, a short summary as plain text on the right. The action only
 * ever opens a sheet; nothing here logs on a single tap. At large text the summary wraps under the
 * action.
 */
export function LogBar({ action, summary, notice, testID }: { action: ReactNode; summary: string; notice?: ReactNode; testID?: string }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={[styles.bar, { borderTopColor: t.border, backgroundColor: t.bg, paddingBottom: 8 + insets.bottom }]}>
      {notice}
      <View style={styles.row}>
        <View style={styles.action}>{action}</View>
        <Text testID={testID ? `${testID}-summary` : undefined} style={[caption, styles.summary, { color: t.muted }]}>
          {summary}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingTop: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  action: { flexShrink: 0, maxWidth: '100%' },
  summary: { flexGrow: 1, flexShrink: 1, flexBasis: 120, textAlign: 'right' },
});
