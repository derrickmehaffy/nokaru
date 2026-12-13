import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, headline } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';

interface Props {
  title: string;
  /** Muted line above the title (the date on Today). */
  eyebrow?: string;
  /** Show a Back button instead of the Settings avatar (pushed screens). */
  back?: boolean;
  /** Extra header control(s) left of the avatar (Today's ⋯ day menu). */
  right?: ReactNode;
  /** What Back does, when the screen asks before leaving (an imported recipe not saved yet). Default: go back. */
  onBack?: () => void;
}

/**
 * Cover header: eyebrow over title; optional `right` controls, then the Settings avatar, on the right.
 * A pushed screen's Back sits top left, before the title, as Android places it (UX deep dive #7:
 * it was on the right, where other screens have Settings).
 */
export function ScreenHeader({ title, eyebrow, back, right, onBack }: Props) {
  const { t } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;

  return (
    <View style={[styles.row, { paddingTop: insets.top + 12 }]}>
      {back ? (
        <Pressable
          testID="screen-back"
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
          style={[styles.avatar, { backgroundColor: t.surfaceHi }]}
        >
          <Icon name="arrow_back" color={t.text} />
        </Pressable>
      ) : null}
      <View style={styles.titles}>
        {eyebrow ? (
          <Text style={[styles.eyebrow, { color: t.muted }]} maxFontSizeMultiplier={1.3}>
            {eyebrow}
          </Text>
        ) : null}
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: t.text }]}
          maxFontSizeMultiplier={1.6}
        >
          {title}
        </Text>
      </View>
      <View style={styles.actions}>
        {right}
        {back || wide ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={() => router.push('/settings')}
            style={[styles.avatar, { backgroundColor: t.surfaceHi }]}
          >
            <Icon name="person" color={t.text} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 12,
  },
  // The mockup header is Space Grotesk 700 (the headline token is 600).
  title: { ...headline, fontFamily: fonts.numeral700 },
  titles: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  eyebrow: { ...caption, fontSize: 13, lineHeight: 18 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
