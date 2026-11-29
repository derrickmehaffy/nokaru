import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { Icon } from '@/ui/Icon';

/**
 * Icon in its selected-state pill. The background is always set (transparent
 * when unselected) and the view is not collapsable: otherwise Fabric flattens
 * the unselected view and the radius is lost when it becomes selected.
 */
export function NavPill({
  icon,
  selected,
  width,
}: {
  icon: string;
  selected: boolean;
  width: number;
}) {
  const { t } = useTheme();
  return (
    <View
      testID="nav-pill"
      collapsable={false}
      style={[styles.pill, { width, backgroundColor: selected ? t.surfaceHi : 'transparent' }]}
    >
      <Icon name={icon} filled={selected} color={selected ? t.accent : t.muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { height: 32, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
