/**
 * How you check in (brief §1.8): single-select chips, App · Card · Key fob · Code ·
 * Front desk · Other, plus Not set. Only the method is stored, never a code or number
 * (gyms.checkIn.help). A tap applies at once and closes.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CheckInMethod } from '@nokaru/shared';
import type { z } from 'zod';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { gymsCopy, type GymsCopyKey } from '../copy';
import { SaveFailed, useGymSave, type EditorProps } from './shared';

type Method = z.infer<typeof CheckInMethod>;

export const CHECK_IN_LABELS: Record<Method, GymsCopyKey> = {
  app: 'gyms.checkIn.app',
  card: 'gyms.checkIn.card',
  'key-fob': 'gyms.checkIn.keyFob',
  code: 'gyms.checkIn.code',
  'front-desk': 'gyms.checkIn.frontDesk',
  other: 'gyms.checkIn.other',
};

export function checkInLabel(m: Method): string {
  return gymsCopy[CHECK_IN_LABELS[m]];
}

const CHOICES: (Method | null)[] = ['app', 'card', 'key-fob', 'code', 'front-desk', 'other', null];

export function CheckInEditor({ gym, onDone }: EditorProps) {
  const { t } = useTheme();
  const { save, failed } = useGymSave(gym, onDone);
  return (
    <>
      <View accessibilityRole="radiogroup" style={styles.chips}>
        {CHOICES.map((m) => {
          const on = gym.checkIn === m;
          const text = m ? checkInLabel(m) : gymsCopy['gyms.checkIn.notSet'];
          return (
            <Pressable
              key={m ?? 'none'}
              accessibilityRole="radio"
              accessibilityLabel={text}
              accessibilityState={{ checked: on }}
              onPress={() => save({ checkIn: m })}
              style={({ pressed }) => [
                styles.chip,
                { backgroundColor: on ? t.surfaceHi : t.surface2, borderColor: on ? t.accent : 'transparent', opacity: pressed ? 0.85 : 1 },
              ]}
            >
              {on ? <Icon name="check" size={18} color={t.accent} /> : null}
              <Text style={[label, { color: t.text, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[caption, { color: t.muted }]}>{gymsCopy['gyms.checkIn.help']}</Text>
      {failed ? <SaveFailed /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radii.full,
    borderWidth: 2,
  },
});
