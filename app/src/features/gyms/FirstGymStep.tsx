/**
 * First-run "Where do you train?" (brief §1.1, plan J1): the five preset cards after a
 * readiness check that opens the plan, once the gyms are pulled and the account has none
 * (firstRun.ts; shown by ReadinessGate), on the Setup4 layout (title, one line, the cards, then the
 * actions). Optional: **Skip for now** is the same size and weight as Continue and creates
 * nothing. Continue creates one gym, named after the preset (open question 17) and made the
 * default, as a local row plus one create op; it can be renamed later in My gyms. Either
 * answer marks it asked, so it is never offered again on this account; leaving it any other
 * way (a restart) keeps it pending, and it shows again (firstRun.ts).
 *
 * No mockup: built to brief §1.1 and §2.1 with the Setup4 layout. It scrolls at large font
 * sizes. Continue sits above Skip for now, each on its own full-width row.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PresetId } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { copy } from '@/features/gym/copy';
import { GymButton } from '@/features/gym/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { body, headline } from '@/theme/type';
import { gymsCopy } from './copy';
import { createGym } from './data';
import { markFirstGymAsked } from './firstRun';
import { PresetCards } from './PresetCards';
import { PRESET_LABELS } from './summary';

/** Both actions: the same height and full width, so Skip is as prominent as Continue. */
const ACTION = { minHeight: 64, alignSelf: 'stretch', borderWidth: 1 } as const;

export function FirstGymStep({ db, onDone }: { db: Db; onDone: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const [preset, setPreset] = useState<PresetId>('big-box');

  const skip = () => {
    markFirstGymAsked();
    onDone();
  };
  const save = () => {
    try {
      createGym(db, { name: PRESET_LABELS[preset], preset, isDefault: true });
      markFirstGymAsked();
    } catch (e) {
      // Not reachable with zero gyms; if the write fails the step is simply offered again.
      console.warn('first gym: could not save', e);
    }
    onDone();
  };

  return (
    // The frame clears the navigation bar, not the scroll content: padding only the content left the
    // scroll running under the bar, so on the cover Continue could sit there and a tap went Home.
    <View testID="first-gym" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <ScrollView testID="first-gym-scroll" contentContainerStyle={[styles.content, { paddingBottom: 48 }]}>
        <Text accessibilityRole="header" style={[headline, { color: t.text }]}>
          {gymsCopy['gyms.firstRun.title']}
        </Text>
        <Text style={[body, { color: t.muted }]}>{gymsCopy['gyms.firstRun.body']}</Text>
        <PresetCards value={preset} onChange={setPreset} />
        {/* Continue first, Skip under it (UI/UX deep dive): the next step reads first at any size */}
        <View testID="first-gym-actions" style={styles.actions}>
          <GymButton
            testID="first-gym-continue"
            primary
            label={copy['ready.continue']}
            onPress={save}
            style={{ ...ACTION, borderColor: t.accent }}
          />
          <GymButton
            testID="first-gym-skip"
            label={gymsCopy['gyms.firstRun.skip']}
            onPress={skip}
            style={{ ...ACTION, borderColor: t.border }}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' },
  actions: { flexDirection: 'column', gap: 12, marginTop: 8 },
});
