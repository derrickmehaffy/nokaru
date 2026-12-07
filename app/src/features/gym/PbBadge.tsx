import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { pbCopy } from './personalBest';

/** "🏆 Personal best": a small pill, in words as well as colour. Its parent says it to screen readers. */
export function PbBadge({ testID }: { testID?: string }) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={[styles.pill, { borderColor: t.gold }]}>
      <Icon name="emoji_events" size={14} color={t.gold} />
      <Text style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>{pbCopy.badge}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.full, borderWidth: 1 },
});
