/**
 * The recovery hint for App 1's gym-day line (P11, design §6). App 2 owns the rules, the words and
 * the "Why?" sheet; App 1 owns where the line shows (the gym-day card on Today and the gym day,
 * never inside the Quick readiness check) and what "lighter" does.
 *
 * Words only (PM, 2026-12-02): no numbers, scores, colours or diagnosis. A hint about training,
 * never medical advice (brief 03 §6; FDA general-wellness guidance, January 2026).
 */
import { View, Text } from 'react-native';

import { appName } from '@/features/activity/sources';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Button } from '@/auth/ui/kit';
import { recoveryHintFor, type RecoveryHint } from './rules';
import { useRecoveryState } from './store';

export type { RecoveryHint } from './rules';
export { recoveryHintFor } from './rules';

export const recoveryCopy = {
  line: {
    restingHr: 'Your overnight heart rate is above your usual. Fine to train; the lighter option is there if you want it.',
    hrv: 'Your overnight HRV is below your usual. Fine to train; the lighter option is there if you want it.',
    both: 'Your overnight heart rate and HRV are off your usual. Fine to train; the lighter option is there if you want it.',
  },
  lighter: 'Go lighter today',
  why: 'Why?',
  notToday: 'Not today',
  sheetTitle: 'About this hint',
  sheet: [
    'Compares your overnight numbers from {app} with your last month.',
    'Other things move these numbers too: alcohol, a late night, heat, travel, or a cold coming on.',
    'Training as planned is fine. The lighter option is there if you want it.',
    'It’s a hint about training, not medical advice.',
  ],
  close: 'Close',
} as const;

/**
 * Today's hint (`today` is the profile's local date), live: it follows the stored nights and the
 * switch. Cheap: no Health Connect call (the reader runs on foreground and Sync now).
 */
export function useRecoveryHint(today: string): RecoveryHint {
  const on = useRecoveryState((s) => s.on);
  const granted = useRecoveryState((s) => s.granted);
  const nights = useRecoveryState((s) => s.nights);
  const medicationMode = useProfile((s) => s.profile?.medicationMode === true);
  if (!on) return { show: false, why: 'off' };
  if (!granted) return { show: false, why: 'noPermission' };
  return recoveryHintFor(nights, today, { medicationMode });
}

/**
 * The "Why?" sheet. App 1 renders it last in its screen (COMMON §3: sheets at screen level), either
 * only while open, or always with `visible`.
 */
export function RecoveryInfoSheet({ hint, onClose, visible = true }: { hint: Extract<RecoveryHint, { show: true }>; onClose: () => void; visible?: boolean }) {
  const { t } = useTheme();
  return (
    <AdaptiveSheet open={visible} onClose={onClose} cover="bottom" inner="side" title={recoveryCopy.sheetTitle} testID="recovery-sheet">
      <View style={{ gap: 10 }}>
        {recoveryCopy.sheet.map((line) => (
          <Text key={line} style={[line.startsWith('It’s a hint') ? caption : body, { color: line.startsWith('It’s a hint') ? t.muted : t.text }]}>
            {line.replace('{app}', appName(hint.origin))}
          </Text>
        ))}
        <Button variant="plain" title={recoveryCopy.close} onPress={onClose} />
      </View>
    </AdaptiveSheet>
  );
}
