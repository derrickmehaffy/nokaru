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

/**
 * Space under a log sheet's confirm button, so it sits above where the tab bar is on other screens
 * (BottomTabs is 80 dp tall). Two habitual taps, the Today spot and then the Recipes spot, then land
 * on the bar's text and on this empty space, never on the confirm (QA 2 on #621).
 */
export const SHEET_TAB_CLEARANCE = 80;

/** The confirm row at the end of a log sheet, lifted clear of the tab-bar spot. */
export function SheetConfirm({ children }: { children: ReactNode }) {
  return (
    <View testID="log-sheet-confirm" style={{ paddingBottom: SHEET_TAB_CLEARANCE }}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingTop: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  action: { flexShrink: 0, maxWidth: '100%' },
  summary: { flexGrow: 1, flexShrink: 1, flexBasis: 120, textAlign: 'right' },
});
