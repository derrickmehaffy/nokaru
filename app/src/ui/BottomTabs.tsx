import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { navLabel } from '@/theme/type';
import { NavPill } from '@/ui/NavPill';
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
            <NavPill icon={item.icon} selected={selected} width={64} />
            <Text
              style={[navLabel, { color }]}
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
});
