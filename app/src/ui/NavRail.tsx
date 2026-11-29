import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { navLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { NavPill } from '@/ui/NavPill';
import { NAV_ITEMS, activeNavName } from '@/ui/navItems';

export const RAIL_WIDTH = 88;

/** Inner-screen rail: Log food FAB, four destinations, spacer, avatar. */
export function NavRail() {
  const { t } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const active = activeNavName(usePathname());

  return (
    <View
      testID="nav-rail"
      style={[
        styles.rail,
        {
          backgroundColor: t.surface,
          paddingTop: insets.top + 20,
          paddingBottom: insets.bottom + 20,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Log food"
        onPress={() => router.navigate('/')}
        style={styles.fabWrap}
      >
        <View style={[styles.fab, { backgroundColor: t.accent }]}>
          <Icon name="add" size={28} color={t.onAccent} />
        </View>
        <Text style={[navLabel, { color: t.muted }]} maxFontSizeMultiplier={1.3}>
          Log food
        </Text>
      </Pressable>

      <View style={styles.items}>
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
              <NavPill icon={item.icon} selected={selected} width={56} />
              <Text
                style={[navLabel, styles.label, { color }]}
                maxFontSizeMultiplier={1.3}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.spacer} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Settings"
        onPress={() => router.push('/settings')}
        style={[styles.avatar, { backgroundColor: t.surfaceHi }]}
      >
        <Icon name="person" color={t.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: RAIL_WIDTH, alignItems: 'center' },
  fabWrap: { alignItems: 'center', minHeight: 48, gap: 6 },
  fab: {
    width: 56,
    height: 56,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  items: { marginTop: 32, gap: 12, alignSelf: 'stretch' },
  item: { alignItems: 'center', minHeight: 56, justifyContent: 'center', gap: 4 },
  label: { textAlign: 'center' },
  spacer: { flex: 1 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
