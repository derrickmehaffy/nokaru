/**
 * List + detail (spec §15, brief §5): at 600 dp and up the list sits in a fixed left
 * pane and the detail fills the rest. Below that only the list renders; the screen's
 * own stack pushes the detail.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { useIsWide } from './layout';

export const LIST_PANE_DP = 280;

export function SplitPane({
  list,
  detail,
  listWidth = LIST_PANE_DP,
}: {
  list: ReactNode;
  detail: ReactNode | null;
  listWidth?: number;
}) {
  const { t } = useTheme();
  const wide = useIsWide();
  // The list keeps the same place in the tree either way, so it keeps its state on unfold.
  return (
    <View style={styles.row}>
      <View testID="split-list" style={wide ? { width: listWidth } : styles.fill}>
        {list}
      </View>
      {wide ? (
        <View
          testID="split-detail"
          style={[styles.fill, { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.border }]}
        >
          {detail}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  fill: { flex: 1, minWidth: 0 },
});
