/**
 * Today's hours chip (brief §1.6): "Open until 10 pm", "Closes in 20 min", "Opens at
 * 6 am", "Closed today", "Open 24 hours", or nothing when today's hours are unknown.
 * Plain text in the normal text colour, never red, even when closing soon: it's
 * information, not a warning. With holiday notes, a small ⓘ opens them.
 *
 * "Now" is the device's clock and zone (src/data/clock, so tests can set it), and the
 * chip re-reads it at each minute boundary while it's on screen.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { now } from '@/data/clock';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { gymsCopy } from './copy';
import { chipText, hoursChip } from './hours';
import { uses24hClock } from './locale';
import type { GymRow } from './schema';

/** The device's time, refreshed at each minute boundary. */
export function useMinuteNow(): Date {
  const [at, setAt] = useState(() => now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const ms = now();
      timer = setTimeout(() => {
        setAt(now());
        schedule();
      }, 60_000 - (ms % 60_000));
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return new Date(at);
}

/** The chip's words for a gym right now, or null for no chip. */
export function useHoursChipText(gym: Pick<GymRow, 'hours'> | null): string | null {
  const at = useMinuteNow();
  return gym ? chipText(hoursChip(gym.hours, at), uses24hClock()) : null;
}

/** The chip on its own line (the gym detail): a clock glyph, the words, and ⓘ with holiday notes. */
export function HoursChipLine({ gym, onInfo }: { gym: Pick<GymRow, 'hours' | 'holidayNotes'>; onInfo: () => void }) {
  const { t } = useTheme();
  const text = useHoursChipText(gym);
  if (!text) return null;
  return (
    <View testID="hours-chip" style={[styles.line, { borderBottomColor: t.border }]}>
      <Icon name="schedule" size={22} color={t.text} />
      <Text testID="hours-chip-text" style={[label, styles.text, { color: t.text }]}>
        {text}
      </Text>
      {gym.holidayNotes ? <HolidayInfoButton label={gymsCopy['hours.holiday.label']} onPress={onInfo} /> : null}
    </View>
  );
}

/** ⓘ: opens the holiday notes. 48 dp, said as "Holiday hours". */
export function HolidayInfoButton({ label: spoken, onPress }: { label: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.info, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name="info" size={20} color={t.muted} />
    </Pressable>
  );
}

/**
 * The holiday notes, read-only, as ⓘ opens them on the list and the detail: a bottom sheet
 * on the cover screen, a side sheet at 600 dp and up. Editing is the Holiday hours row.
 * Place it last in the screen's overlay; a null gym is closed.
 */
export function HolidayNotesSheet({ gym, onClose }: { gym: Pick<GymRow, 'name' | 'holidayNotes'> | null; onClose: () => void }) {
  const { t } = useTheme();
  return (
    <AdaptiveSheet open={gym !== null} onClose={onClose} cover="bottom" inner="side" title={gymsCopy['hours.holiday.label']} testID="gym-holiday">
      {gym ? (
        <>
          <Text style={[label, { color: t.muted }]}>{gym.name}</Text>
          <Text style={[body, { color: t.text }]}>{gym.holidayNotes}</Text>
        </>
      ) : null}
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, fontFamily: fonts.body600 },
  info: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.full },
});
