/**
 * The session review's "Muscles worked" card (P5, muscle-map.md §3): the front-and-back figure with
 * this session's muscles shaded, beside the one-line list "Back · Chest · Front shoulders" (primary
 * first, then secondary). Read-only: computed from the saved sets at display time, nothing written.
 *
 * - **Nothing at all** when no muscle was trained (a walk, no done working sets, only unmapped ids).
 * - **Cover screen at 1.0:** the figure (128 dp) beside the list. **Large text (fontScale > 1.3):**
 *   the list goes under the figure and wraps; nothing is clipped.
 * - **Not colour alone:** primary names are bold in the list, as they're solid on the figure.
 * - **TalkBack:** one stop, the list in words ("Muscles worked: mainly Back; also Biceps");
 *   the figure is hidden.
 */
import { Fragment } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label } from '@/theme/type';
import { BodyFigure } from './BodyFigure';
import { useBodyFigure } from './bodyFigureSetting';
import { copy } from './copy';
import { hasMuscles, muscleLabel, musclesSpoken, sessionMuscles, type CountedMuscleGroup } from './sessionMuscles';
import type { WorkoutSet } from './schema';

/** Above this the list goes under the figure (the gym day's large-text threshold). */
const LARGE_TEXT = 1.3;

export function SessionMusclesCard({ sets }: { sets: readonly WorkoutSet[] }) {
  const { t } = useTheme();
  const { fontScale } = useWindowDimensions();
  const bodyChoice = useBodyFigure();
  const m = sessionMuscles(sets);
  if (!hasMuscles(m)) return null;
  const stacked = fontScale > LARGE_TEXT;
  const names: { g: CountedMuscleGroup; primary: boolean }[] = [
    ...m.primary.map((g) => ({ g, primary: true })),
    ...m.secondary.map((g) => ({ g, primary: false })),
  ];
  return (
    <View testID="review-muscles" accessible accessibilityLabel={musclesSpoken(m)} style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.muted }]}>{copy['muscles.title']}</Text>
      <View testID="review-muscles-layout" style={stacked ? styles.stacked : styles.beside}>
        <BodyFigure primary={m.primary} secondary={m.secondary} body={bodyChoice} />
        {/* One Text, so the line wraps as words at any size; primary names bold, as they're solid */}
        <Text testID="review-muscles-list" style={[body, { color: t.text }, stacked ? null : styles.besideText]}>
          {names.map(({ g, primary }, i) => (
            <Fragment key={g}>
              <Text style={primary ? { fontFamily: fonts.body600 } : { color: t.muted }}>{muscleLabel(g)}</Text>
              {/* The dot is glued to the name before it (a no-break space), so a wrapped line never
                  starts with "· " (QA 1 on #592); the line breaks at the space after it. */}
              {i < names.length - 1 ? <Text style={{ color: t.muted }}>{MUSCLE_SEPARATOR}</Text> : null}
            </Fragment>
          ))}
        </Text>
      </View>
    </View>
  );
}

/** Between names: a no-break space, the dot, then an ordinary space (where a line may break). */
export const MUSCLE_SEPARATOR = '\u00A0· ';

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 14, gap: 8 },
  beside: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  besideText: { flex: 1, flexShrink: 1 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 10 },
});
