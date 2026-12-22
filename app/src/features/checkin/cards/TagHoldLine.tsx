/**
 * The check-in's day-tag line (P15, option A): at most one line, under the hero stats, when a
 * water-shift tag held this week's suggestion: "You tagged Creatine started on 12 Nov. Creatine
 * often adds some water weight for a few weeks, so Nokaru isn't suggesting a change this week."
 * No colour band, no score, no claim about the user. "How this works" opens the plain rule in
 * place (a sheet over the check-in sheet would stack). Never logged.
 */
import { useState } from 'react';
import { Pressable, Text } from 'react-native';

import { dayTagsCopy, fillTags, holdWhy, tagLabel } from '@/features/daytags/copy';
import type { TaggedDay } from '@/features/daytags/tags';
import { shortDate } from '@/features/progress/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, label } from '@/theme/type';
import { Card, Para } from './ui';

export const tagHoldText = (held: TaggedDay): string =>
  fillTags(dayTagsCopy['checkin.line'], { tag: tagLabel[held.tag], date: shortDate(held.localDate), why: holdWhy[held.tag] ?? '' });

export function TagHoldLine({ held }: { held: TaggedDay }) {
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Card testID="card-tag-hold">
      <Para testID="checkin-tag-hold">{tagHoldText(held)}</Para>
      <Pressable
        testID="checkin-tag-how"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' }}
      >
        <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{dayTagsCopy['checkin.how']}</Text>
      </Pressable>
      {open ? (
        <>
          <Para strong>{dayTagsCopy['how.title']}</Para>
          <Para muted>{dayTagsCopy['how.body1']}</Para>
          <Para muted>{dayTagsCopy['how.body2']}</Para>
          <Para muted>{dayTagsCopy['how.body3']}</Para>
        </>
      ) : null}
    </Card>
  );
}
