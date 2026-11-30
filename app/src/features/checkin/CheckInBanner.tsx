import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { bannerOf, type CheckInBannerState } from './banner';
import { checkinCopy } from './copy';
import { useCheckInWeek } from './model';

/**
 * The Monday banner's state for today, live: the shared week model (model.ts), recomputed once
 * per change to the tables it reads (a saved or synced check-in, a late pull of the week's rows)
 * and shared with the sheet. Local reads only.
 */
export function useCheckInBanner(db: Db): CheckInBannerState | null {
  return bannerOf(useCheckInWeek(db));
}

/**
 * The Monday check-in banner on Today (TodayMonday-cover / -inner): one calm row that opens the
 * check-in. It sits under the sync BannerSlot; both can show. No red, no warning icon, in either
 * variant.
 */
export function CheckInBanner({ state, onOpen }: { state: CheckInBannerState | null; onOpen: () => void }) {
  const { t } = useTheme();
  if (!state) return null;
  const title = checkinCopy[state.kind === 'safety' ? 'checkin.banner.safety' : 'checkin.banner'];
  return (
    <Pressable
      testID="checkin-banner"
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onOpen}
      style={({ pressed }) => [styles.banner, { backgroundColor: pressed ? t.surfaceHi : t.surface }]}
    >
      <View testID="checkin-banner-icon">
        <Icon name="event_note" color={t.accent} />
      </View>
      <Text style={[styles.title, { color: t.text }]}>{title}</Text>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  title: { ...body, flex: 1, fontFamily: fonts.body600 },
});
