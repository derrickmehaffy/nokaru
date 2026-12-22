/**
 * The day tag sheet (P15; context-and-goals.md §1 "What the user sees"): today or yesterday, then
 * two groups of chips, "Can shift the scale" and "Other". Each chip is 48 dp tall and says
 * "selected" with a ✓, not colour alone; chips wrap at large text and the sheet scrolls. A tap
 * saves at once (one row per day and tag); there is nothing to confirm. Rendered last in its
 * screen, never inside a card (sheets drawn in a card clip: #469, #910).
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { dayTagsCopy, tagLabel } from './copy';
import { setDayTag, useDayTags } from './data';
import { OTHER_TAGS, WATER_SHIFT_TAGS, type DayTag } from './tags';

const CHIP_HEIGHT = 48;

export function DayTagSheet({ db, today, yesterday, onClose }: { db: Db; today: string; yesterday: string; onClose: () => void }) {
  const { t } = useTheme();
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const date = day === 'today' ? today : yesterday;
  const on = useDayTags(db, date);
  const toggle = (tag: DayTag) => void setDayTag(db, date, tag, !on.includes(tag));

  const group = (title: string, tags: readonly DayTag[], testID: string) => (
    <View style={{ gap: 8 }} testID={testID}>
      <Text accessibilityRole="header" style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>
        {title}
      </Text>
      <View style={styles.wrap}>
        {tags.map((tag) => (
          <Chip key={tag} testID={`day-tag-${tag}`} text={tagLabel[tag]} on={on.includes(tag)} onPress={() => toggle(tag)} />
        ))}
      </View>
    </View>
  );

  return (
    <AdaptiveSheet open onClose={onClose} cover="full" inner="pane" title={dayTagsCopy['sheet.title']} testID="day-tag-sheet">
      <View style={{ gap: 16 }}>
        <View style={styles.wrap} accessibilityRole="radiogroup">
          {(['today', 'yesterday'] as const).map((d) => (
            <Pressable
              key={d}
              testID={`day-tag-day-${d}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: day === d }}
              onPress={() => setDay(d)}
              style={[styles.day, { borderColor: day === d ? t.accent : t.border, backgroundColor: day === d ? t.surfaceHi : t.surface2 }]}
            >
              <Text style={[body, { color: t.text, fontFamily: day === d ? fonts.body600 : fonts.body400 }]}>{dayTagsCopy[d === 'today' ? 'sheet.today' : 'sheet.yesterday']}</Text>
            </Pressable>
          ))}
        </View>
        {group(dayTagsCopy['group.shift'], WATER_SHIFT_TAGS, 'day-tag-group-shift')}
        {group(dayTagsCopy['group.other'], OTHER_TAGS, 'day-tag-group-other')}
        <Text style={[caption, { color: t.muted }]}>{dayTagsCopy['sheet.note']}</Text>
        <Button title={dayTagsCopy['sheet.done']} onPress={onClose} />
      </View>
    </AdaptiveSheet>
  );
}

function Chip({ text, on, onPress, testID }: { text: string; on: boolean; onPress: () => void; testID: string }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={text}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.surfaceHi : t.surface2, opacity: pressed ? 0.8 : 1 }]}
    >
      <Icon name={on ? 'check_circle' : 'radio_button_unchecked'} filled={on} size={20} color={on ? t.accent : t.muted} />
      <Text style={[body, { color: t.text, flexShrink: 1 }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: CHIP_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: radii.full, borderWidth: 1, maxWidth: '100%' },
  day: { minHeight: CHIP_HEIGHT, minWidth: 96, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderRadius: radii.full, borderWidth: 1 },
});
