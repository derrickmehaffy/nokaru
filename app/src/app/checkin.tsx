import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useCheckInBanner } from '@/features/checkin/CheckInBanner';
import { cfmt, checkinCopy } from '@/features/checkin/copy';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

/**
 * The weekly check-in (opened from the Monday banner on Today). A placeholder until K5 builds the
 * sheet here; with the check-in UI off (flags.ts) the route only leads back to Today, so main
 * never shows it unfinished.
 */
export default function CheckInRoute() {
  if (!CHECKIN_UI_ENABLED) return <Redirect href="/" />;
  return <CheckInPlaceholder />;
}

function CheckInPlaceholder() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const state = useCheckInBanner(db);
  // Later closes it and records nothing: the banner stays on Today
  const later = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View testID="checkin" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={state ? cfmt('checkin.title', { n: state.weekNo }) : checkinCopy['checkin.banner']} back />
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={checkinCopy['checkin.later']}
          onPress={later}
          style={[styles.button, { borderColor: t.border }]}
        >
          <Text style={[styles.label, { color: t.text }]}>{checkinCopy['checkin.later']}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { paddingHorizontal: 16, paddingTop: 16 },
  button: {
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  label: { ...body, fontFamily: fonts.body600 },
});
