/**
 * Progress › "This week's sets" (P5, design 2026-12-02-p5-progress-sets §2): the done working sets
 * of this Monday–Sunday week per muscle group (primary 1, secondary ½), worked out on the device
 * from the week's gym sessions. Plain bars in one neutral colour, high to low, never a target
 * line; the cover shows the top 6 and "Show all" (zeros included), unfolded shows all. Tapping a
 * bar lists the exercises behind it. "What's typical?" holds the research context, the only place
 * the "10 or more" range appears. Hidden in a week with no working sets.
 */
import { and, between, isNull } from 'drizzle-orm';
import { useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { mondayOf } from '@/features/checkin/week';
import { liftName } from '@/features/gym/library';
import { workoutSessions } from '@/features/gym/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { muscleMapFor, weeklySetsByMuscle, type MuscleGroup, type WeeklyMuscleSets } from '@nokaru/shared';

export const COVER_GROUPS = 6;

export const muscleCopy = {
  title: "This week's sets",
  showAll: 'Show all',
  showFewer: 'Show fewer',
  typical: "What's typical?",
  other: 'Other exercises: {sets} (no muscle map yet)',
  // With core-only sets in it (core is never a bar; the PM on #769): logged work never drops out
  coreAndOther: 'Core and other: {sets}',
  sets: '{n} sets',
  // App copy, new for sign-off: exactly one set (QA 2 on #769); halves like 0.5 stay plural
  set: '{n} set',
  half: '{name} {n} (½ per set)',
  bar: '{group}, {sets}. Shows the exercises',
  sheet: [
    'Muscle growth tends to rise with the number of hard sets a muscle gets each week, with smaller gains from each extra set.',
    'A 2026 overview of the research links 10 or more sets a week per muscle with more growth.',
    "Nokaru's plan is built for strength and fat loss, with 2 sets per exercise, so a smaller number here isn't a shortfall.",
    "How it's counted: a set counts fully for the muscles an exercise mainly works, and as half a set for the ones it also works. Warm-up sets don't count.",
    'Sources: Pelland et al. 2026; ACSM position stand 2026. A training display, not advice.',
  ],
} as const;

export const GROUP_LABEL: Record<MuscleGroup, string> = {
  back: 'Back',
  lower_back: 'Lower back',
  chest: 'Chest',
  front_shoulders: 'Front shoulders',
  side_shoulders: 'Side shoulders',
  rear_shoulders: 'Rear shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Quads',
  glutes: 'Glutes',
  hamstrings: 'Hamstrings',
  inner_thighs: 'Inner thighs',
  calves: 'Calves',
  core: 'Core',
};

const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));
/** "4.5", "12". */
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** "1 set", "0.5 sets", "4 sets". */
export const setCount = (n: number) => fmt(n === 1 ? muscleCopy.set : muscleCopy.sets, { n: num(n) });
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** This Monday–Sunday week's sets per muscle, from the live gym sessions. */
export function useMuscleWeek(db: Db, today: string): WeeklyMuscleSets {
  const from = mondayOf(today);
  const to = addDays(from, 6);
  const rows = useLive(
    () =>
      db
        .select({ localDate: workoutSessions.localDate, deletedAt: workoutSessions.deletedAt, sets: workoutSessions.sets })
        .from(workoutSessions)
        .where(and(isNull(workoutSessions.deletedAt), between(workoutSessions.localDate, from, to)))
        .all(),
    [db, from, to],
    ['workout_sessions'],
  );
  return weeklySetsByMuscle(rows, from, to);
}

type InfoRef = RefObject<ComponentRef<typeof View> | null>;

/**
 * "What's typical?" opens TypicalSheet, which ProgressScreen renders last in the screen so it
 * covers the screen and not just this card (QA 2, #473). `onTypical` hands up the control that
 * opened it, for the focus to return to.
 */
export function MuscleSets({ db, today, onTypical }: { db: Db; today: string; onTypical: (from: InfoRef) => void }) {
  const { t } = useTheme();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const week = useMuscleWeek(db, today);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<MuscleGroup | null>(null);
  const infoRef = useRef<ComponentRef<typeof View>>(null);

  const rest = week.other + week.coreOnly;
  const total = week.groups.reduce((a, g) => a + g.sets, 0) + rest;
  if (total === 0) return null;
  const order = [...week.groups].sort((a, b) => b.sets - a.sets);
  const shown = wide || all ? order : order.slice(0, COVER_GROUPS);
  const max = Math.max(1, ...order.map((g) => g.sets));

  return (
    <View testID="muscle-sets" style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, flex: 1 }]}>
          {muscleCopy.title}
        </Text>
        <Pressable ref={infoRef} testID="muscle-sets-typical" accessibilityRole="button" accessibilityLabel={muscleCopy.typical} onPress={() => onTypical(infoRef)} style={styles.info}>
          <Icon name="info" size={20} color={t.muted} />
          <Text style={[caption, { color: t.muted }]}>{muscleCopy.typical}</Text>
        </Pressable>
      </View>
      {shown.map((g) => {
        const expanded = open === g.group;
        return (
          <View key={g.group}>
            <Pressable
              testID={`muscle-bar-${g.group}`}
              accessibilityRole="button"
              accessibilityLabel={fmt(muscleCopy.bar, { group: GROUP_LABEL[g.group], sets: setCount(g.sets) })}
              accessibilityState={{ expanded, disabled: g.sets === 0 }}
              disabled={g.sets === 0}
              onPress={() => setOpen(expanded ? null : g.group)}
              style={styles.row}
            >
              <View style={styles.labels}>
                <Text style={[body, { color: t.text, flexShrink: 1 }]}>{GROUP_LABEL[g.group]}</Text>
                <Text style={[label, { color: t.muted }]}>{setCount(g.sets)}</Text>
              </View>
              <View style={[styles.track, { backgroundColor: t.surface2 }]}>
                {g.sets > 0 ? <View style={[styles.bar, { width: `${(g.sets / max) * 100}%`, backgroundColor: t.accent }]} /> : null}
              </View>
            </Pressable>
            {expanded ? (
              <Text testID={`muscle-exercises-${g.group}`} style={[caption, { color: t.text, paddingBottom: 8 }]}>
                {g.exercises
                  .map((e) => {
                    const name = liftName(e.id);
                    const secondary = muscleMapFor(e.id)?.secondary.includes(g.group) ?? false;
                    return secondary ? fmt(muscleCopy.half, { name, n: num(e.sets) }) : `${name} ${num(e.sets)}`;
                  })
                  .join(' · ')}
              </Text>
            ) : null}
          </View>
        );
      })}
      {!wide ? (
        <Pressable testID="muscle-sets-all" accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => setAll((v) => !v)} style={styles.more}>
          <Text style={[body, { color: t.accent }]}>{all ? muscleCopy.showFewer : muscleCopy.showAll}</Text>
        </Pressable>
      ) : null}
      {rest > 0 ? (
        <Text testID="muscle-sets-rest" style={[caption, { color: t.muted }]}>
          {fmt(week.coreOnly > 0 ? muscleCopy.coreAndOther : muscleCopy.other, { sets: setCount(rest) })}
        </Text>
      ) : null}
    </View>
  );
}

/** The research context, at screen level (cover: a bottom sheet; wide: a side sheet). */
export function TypicalSheet({ from, onClose }: { from: InfoRef; onClose: () => void }) {
  const { t } = useTheme();
  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={muscleCopy.typical} testID="muscle-sets-sheet" returnFocusRef={from}>
      <View style={{ gap: 12 }}>
        {muscleCopy.sheet.map((p) => (
          <Text key={p} style={[body, { color: t.text }]}>
            {p}
          </Text>
        ))}
      </View>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  info: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 4 },
  row: { minHeight: 48, justifyContent: 'center', gap: 4, paddingVertical: 4 },
  labels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8 },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  bar: { height: 10, borderRadius: 5 },
  more: { minHeight: 48, justifyContent: 'center' },
});
