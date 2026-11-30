import { ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useGlobalSearchParams, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { gymsCopy } from '@/features/gyms/copy';
import { GYMS_PATH, GymsList, type GymsListParts } from '@/features/gyms/GymsList';
import { useTheme } from '@/theme/ThemeProvider';
import { useIsWide } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { LIST_PANE_DP } from '@/ui/SplitPane';

/**
 * Settings › My gyms (brief §5). Under 600 dp: a stack, the list → the detail. At 600 dp
 * and up: the list in a 280 dp left pane and the stack in the right pane (the detail, or
 * Add a gym).
 *
 * The add and equipment screens are two-column screens of their own at 600 dp and up
 * (brief §5), and the hours editor is a 7-row table: the list pane steps aside for them.
 *
 * One navigator for both postures, like the tabs layout: the list pane is a sibling
 * that comes and goes, and the Stack keeps its place in the tree, so unfolding never
 * remounts it or loses the screen it shows.
 */
export default function GymsLayout() {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const pathname = usePathname();
  const { clientId } = useGlobalSearchParams<{ clientId?: string }>();
  const selected = typeof clientId === 'string' ? clientId : pathname === GYMS_PATH ? 'first' : null;
  const listPane = wide && !FULL_WIDTH.test(pathname);

  const frame = ({ list, fab, overlay }: GymsListParts) => (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {wide ? <ScreenHeader title={gymsCopy['gyms.title']} back /> : null}
      <View style={styles.row}>
        {listPane ? (
          <View
            testID="gyms-list-pane"
            style={[styles.listPane, { width: LIST_PANE_DP, borderRightColor: t.border }]}
          >
            <ScrollView contentContainerStyle={[styles.listScroll, { paddingBottom: insets.bottom + 104 }]}>{list}</ScrollView>
            {fab}
          </View>
        ) : null}
        <View style={styles.fill}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }} />
        </View>
      </View>
      {wide ? overlay : null}
    </View>
  );

  return <GymsList frame={frame} selected={selected} />;
}

/** Add a gym, its equipment step, a gym's equipment editor and its hours table. */
const FULL_WIDTH = /^\/settings\/gyms\/(add|add-equipment|[^/]+\/(equipment|hours))$/;

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  fill: { flex: 1, minWidth: 0 },
  listPane: { borderRightWidth: StyleSheet.hairlineWidth },
  // Room under the last row for the FAB.
  listScroll: { paddingHorizontal: 16, paddingTop: 4 },
});
