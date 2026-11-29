/**
 * A gym's detail (brief §1.4). This is the frame the list opens: the name and the
 * equipment summary. Task D4 fills in the sections and their editors.
 *
 * On the cover screen it is its own screen with Back; on the inner screen it fills the
 * right pane of My gyms (`embedded`).
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { Row, Section, SettingsScreen } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, headline } from '@/theme/type';
import { gymsCopy } from './copy';
import { findGym } from './data';
import { presetSummary } from './summary';

export function GymDetailScreen({ clientId, embedded }: { clientId: string | null; embedded: boolean }) {
  const { t } = useTheme();
  const db = useDb();
  const gym = useLive(() => findGym(db, clientId), [db, clientId], ['gyms']);

  const body = gym ? (
    <View testID={`gym-detail-${gym.clientId}`} style={{ gap: 20 }}>
      <Section>
        <Row icon="fitness_center" title={gymsCopy['equip.title']} sub={presetSummary(gym)} last />
      </Section>
    </View>
  ) : null;

  if (!embedded) {
    return <SettingsScreen title={gym?.name ?? gymsCopy['gyms.title']}>{body}</SettingsScreen>;
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={styles.pane}>
      {gym ? (
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={[styles.title, { color: t.text }]}>
          {gym.name}
        </Text>
      ) : null}
      {body}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pane: { padding: 20, gap: 16 },
  title: { ...headline, fontFamily: fonts.numeral700 },
});
