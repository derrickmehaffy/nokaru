import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { type } from '@/theme/type';
import { Icon } from '@/ui/Icon';

// Placeholder screen; replaced by the real app shell in later tasks.
export default function Index() {
  const { t } = useTheme();
  return (
    <View style={[styles.container, { backgroundColor: t.bg }]}>
      <Text style={[type.hero, { color: t.text }]}>Nokaru</Text>
      <Text style={[type.body, { color: t.muted }]}>Instrument theme sample</Text>
      <Text style={[type.display, { color: t.accent }]}>1,830</Text>
      <View style={styles.row}>
        {['today', 'directions_walk', 'monitoring', 'menu_book', 'photo_camera'].map((n) => (
          <Icon key={n} name={n} color={t.muted} />
        ))}
      </View>
      <View style={styles.row}>
        {['today', 'directions_walk', 'monitoring', 'menu_book', 'photo_camera'].map((n) => (
          <Icon key={n} name={n} filled color={t.accent} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  row: { flexDirection: 'row', gap: 16 },
});
