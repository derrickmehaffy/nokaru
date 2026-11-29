import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useDeviceToday } from '@/features/gym/MoveSummary';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { checkInBannerState, type CheckInBannerState } from './banner';
import { checkinCopy } from './copy';

/**
 * The Monday banner's state for today, live: re-read when a check-in is saved or synced, and when
 * the week in review's rows change (a late pull can bring a low-intake week). Local reads only.
 */
export function useCheckInBanner(db: Db, refreshKey?: unknown): CheckInBannerState | null {
  const today = useDeviceToday();
  const profile = useProfile((s) => s.profile);
  return useLive(
    () => checkInBannerState(db, { today, profile }),
    [db, today, profile, refreshKey],
    ['check_ins', 'meal_entries', 'weight_entries', 'day_offs', 'workout_sessions'],
  );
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
