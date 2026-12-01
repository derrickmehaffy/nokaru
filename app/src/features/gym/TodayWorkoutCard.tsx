/**
 * The Today tab's workout card (the Main / Today-inner mockups' card that opens Move, PM
 * carry-in on PR 11). It shows what the Move card shows, read-only: the next session (or
 * Resume) and the gym chip with the same words, gym and date handling (useNextSessionGym,
 * useProfileToday: a "This session" pick, trip, default or most recent, re-read after
 * midnight). Tapping anywhere opens Move, where the gym is picked. Before the readiness
 * check, or while the plan is held, it shows the Move card's way in and no chip.
 *
 * A bonus walk in progress adds Move's walk line under the session line (`move.walk.*`,
 * walkResumeLine), still read-only: the card only opens Move, whose walk card resumes it.
 *
 * No new copy: the lines are Move's (`move.next.card`, `move.resume`, `move.empty.*`, `move.walk.*`).
 */
import { Pressable, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import { GymChip } from './GymChip';
import { useNextSessionGym, useWalkResume, walkResumeLine } from './MoveSummary';
import { useProfileToday } from './profileDate';
import { weekLabel } from './plan';
import { isCleared, useReadiness } from './readiness';
import { GYM_TARGET } from './ui';

export function TodayWorkoutCard({ db, onOpen, refreshKey }: { db: Db; onOpen: () => void; refreshKey?: unknown }) {
  const { t } = useTheme();
  const readiness = useReadiness();
  const today = useProfileToday();
  const { next, resuming, chipText } = useNextSessionGym(db, today, refreshKey);
  const cleared = readiness !== null && isCleared(readiness);
  const walkState = useWalkResume(refreshKey);
  const walk = walkState ? walkResumeLine(walkState) : null;

  let line: string;
  if (!readiness) line = copy['move.empty.noPlan.cta'];
  else if (!cleared) line = copy['move.empty.held'];
  else line = resuming ? fmt('move.resume', { n: next }) : fmt('move.next.card', { n: next, w: weekLabel(next) });

  return (
    <Pressable
      testID="today-workout"
      accessibilityRole="button"
      accessibilityLabel={[line, cleared ? chipText : null, walk].filter(Boolean).join(', ')}
      onPress={onOpen}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        borderRadius: radii.lg,
        paddingHorizontal: 16,
        paddingVertical: 14,
        backgroundColor: t.surface,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View
        style={{ width: 40, height: 40, borderRadius: radii.md, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="fitness_center" color={t.muted} />
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text style={[body, { color: t.text }]}>{line}</Text>
        {cleared ? <GymChip text={chipText} testID="today-gym-chip" /> : null}
        {walk ? (
          <Text testID="today-walk" style={[label, { color: t.text }]}>
            {walk}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}
