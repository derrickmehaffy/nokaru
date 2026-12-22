/**
 * Today's welcome-back card (coming-back.md A1): after 7 or more days with nothing logged, one
 * quiet card with two easy first steps and a ✕. Never a count of the days away, never "missed",
 * no streak (health-copy.md). It goes once anything is logged, and the ✕ hides it for this gap.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { livePauses } from '@/features/pauses/data';
import { breakInGap, dismissWelcomeBack, lastLoggedDay, LOGGED_TABLES, welcomeBackDue, welcomeBackSeen } from './comingBack';

export const welcomeBackCopy = {
  // App copy, new for sign-off (coming-back.md A1's wording)
  title: 'Welcome back.',
  // App copy, new for sign-off (pauses.md §3c): after a planned break, in place of the title
  titleAfterBreak: 'Welcome back from your break.',
  sub: 'Pick up wherever suits you.',
  weight: 'Log today’s weight',
  gym: 'See what’s next at the gym',
  dismiss: 'Hide this',
} as const;

/**
 * The gap's last logged day while the card is due, else null. Live: a log anywhere ends it. A
 * planned break (pauses.md §3c): none while it runs, and the "from your break" card after it.
 */
export function useWelcomeBack(db: Db, today: string): { lastLogged: string; afterBreak: boolean; dismiss: () => void } | null {
  const lastLogged = useLive(() => lastLoggedDay(db, today), [db, today], LOGGED_TABLES);
  const breaks = useLive(() => livePauses(db), [db], ['pauses']);
  const [seen, setSeen] = useState(welcomeBackSeen);
  if (!welcomeBackDue({ today, lastLogged, seen })) return null;
  const brk = breakInGap(breaks, lastLogged!, today);
  if (brk === 'during') return null;
  return {
    lastLogged: lastLogged!,
    afterBreak: brk === 'after',
    dismiss: () => {
      dismissWelcomeBack(lastLogged!);
      setSeen(lastLogged);
    },
  };
}

export function WelcomeBackCard({ onWeigh, onGym, onDismiss, afterBreak = false }: { onWeigh: () => void; onGym: () => void; onDismiss: () => void; afterBreak?: boolean }) {
  const { t } = useTheme();
  const action = (testID: string, icon: string, title: string, onPress: () => void) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: pressed ? t.surfaceHi : t.surface2 }]}
    >
      <Icon name={icon} size={20} color={t.accent} />
      <Text style={[body, { color: t.text, flex: 1, fontFamily: fonts.body500 }]}>{title}</Text>
    </Pressable>
  );
  return (
    <View testID="welcome-back" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <View accessible accessibilityRole="header" style={{ flex: 1, gap: 2 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{afterBreak ? welcomeBackCopy.titleAfterBreak : welcomeBackCopy.title}</Text>
          <Text style={[caption, { color: t.muted }]}>{welcomeBackCopy.sub}</Text>
        </View>
        <Pressable testID="welcome-back-dismiss" accessibilityRole="button" accessibilityLabel={welcomeBackCopy.dismiss} hitSlop={8} onPress={onDismiss} style={styles.close}>
          <Icon name="close" size={20} color={t.muted} />
        </Pressable>
      </View>
      {action('welcome-back-weigh', 'monitor_weight', welcomeBackCopy.weight, onWeigh)}
      {action('welcome-back-gym', 'fitness_center', welcomeBackCopy.gym, onGym)}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  close: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: -12, marginRight: -12 },
  action: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: radii.md, paddingHorizontal: 14 },
});
