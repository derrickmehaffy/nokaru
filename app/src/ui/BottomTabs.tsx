import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { NAV_ITEMS, activeNavName } from '@/ui/navItems';

/** Cover-screen bottom bar: 80dp, surface background, filled icon in a pill. */
export function BottomTabs() {
  const { t } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const active = activeNavName(usePathname());

  return (
    <View
      testID="bottom-tabs"
      accessibilityRole="tablist"
      style={[
        styles.bar,
        { backgroundColor: t.surface, height: 80 + insets.bottom, paddingBottom: insets.bottom },
      ]}
    >
      {NAV_ITEMS.map((item) => {
        const selected = item.name === active;
        const color = selected ? t.accent : t.muted;
        return (
          <Pressable
            key={item.name}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected }}
            onPress={() => router.navigate(item.href)}
            style={styles.item}
          >
            <View style={[styles.pill, selected && { backgroundColor: t.surfaceHi }]}>
              <Icon name={item.icon} filled={selected} color={color} />
            </View>
            <Text
              style={[caption, { color }, selected && styles.labelActive]}
              maxFontSizeMultiplier={1.3}
              numberOfLines={1}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center' },
  item: { flex: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 4 },
  pill: {
    width: 64,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelActive: { fontWeight: '600' },
});
