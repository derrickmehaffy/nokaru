/**
 * The recovery hint's line on a gym day (P11, design §6; App 2 owns the rules, the words and the
 * "Why?" sheet): on Today's gym card when a plan session is next, and on the gym day above the
 * first exercise. Never inside the Quick readiness check (ReadinessGate), which is a safety screen.
 *
 * One block of words and one row of text actions (each a 48 dp target), so it adds as little
 * height as it can above Set 1 on the cover:
 *   - **Go lighter today**: today's session becomes the plan's lighter version (setsFor's
 *     `lighterWeek`: a set fewer on each lift, no optional set). Today's draft only; the plan and
 *     later sessions are untouched. **Undo** goes back while no working set is done.
 *   - **Why?**: opens RecoveryInfoSheet, which the screen mounts at its own level (COMMON §3:
 *     sheets never inside a card), so the line only asks for it.
 *   - **Not today**: hides the line until the profile's next day (recoveryDay.ts).
 *
 * When it shows (recoveryLineShows): the hint says so, "Not today" wasn't chosen today, no working
 * set has been done today, the readiness check didn't say start light (PM: one calm message a day,
 * not two), and the lighter version would change the session (week 1's easy start and a repeat
 * are already as light as the plan goes). Words only: no numbers, no colour.
 */
import { Pressable, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { recoveryCopy, type RecoveryHint } from '@/features/health/recovery/hint';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, label } from '@/theme/type';
import { copy } from './copy';
import { sessionsOn } from './reviewData';
import { MIN_TARGET } from './ui';

export type ShownHint = Extract<RecoveryHint, { show: true }>;

/** Whether a working set (not a warm-up) was done in a session saved on `date` (the profile's day). */
export function workingSetDoneOn(db: Db, date: string): boolean {
  return sessionsOn(db, date).some((row) => (row.sets ?? []).some((s) => s.done && !s.warmup));
}

/** The hint when the line shows (see the file's comment), else null. */
export function recoveryLineShows(a: {
  hint: RecoveryHint;
  notToday: boolean;
  /** A working set is done today: in a saved session or the open one. */
  workingSetDone: boolean;
  /** The lighter version would change this session (lighterChanges). */
  lighterChanges: boolean;
  /** The readiness check said start light (holdsIncrease, or the session started under it). */
  startLight: boolean;
}): ShownHint | null {
  return a.hint.show && !a.notToday && !a.workingSetDone && a.lighterChanges && !a.startLight ? a.hint : null;
}

/** The words the line says: the hint's, or once lighter is chosen, what that does. */
export function recoveryLineText(hint: ShownHint, lighter: boolean): string {
  return lighter ? copy['recovery.lighter.on'] : recoveryCopy.line[hint.signal];
}

function TextAction({
  testID,
  text,
  a11yLabel,
  hint,
  onPress,
}: {
  testID: string;
  text: string;
  a11yLabel?: string;
  hint?: string;
  onPress: () => void;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? text}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: MIN_TARGET, minWidth: MIN_TARGET, justifyContent: 'center', paddingHorizontal: 4, opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{text}</Text>
    </Pressable>
  );
}

export function RecoveryLine({
  hint,
  lighter,
  onLighter,
  onWhy,
  onNotToday,
}: {
  hint: ShownHint;
  /** Today's session is the lighter version. */
  lighter: boolean;
  /** Go lighter today (true), or back to the full session (false). */
  onLighter: (on: boolean) => void;
  /** Opens the screen's RecoveryInfoSheet (no "Why?" without it). */
  onWhy?: () => void;
  onNotToday: () => void;
}) {
  const { t } = useTheme();
  return (
    <View testID="recovery-line">
      <Text testID="recovery-line-text" accessibilityLiveRegion="polite" style={[label, { color: t.text }]}>
        {recoveryLineText(hint, lighter)}
      </Text>
      {/* One row of targets; at large text they wrap rather than shrink. */}
      <View testID="recovery-actions" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, marginLeft: -4 }}>
        {lighter ? (
          <TextAction
            testID="recovery-undo"
            text={copy['recovery.lighter.undo']}
            a11yLabel={copy['recovery.lighter.undo.a11y']}
            onPress={() => onLighter(false)}
          />
        ) : (
          <TextAction testID="recovery-lighter" text={recoveryCopy.lighter} hint={copy['recovery.lighter.a11y.hint']} onPress={() => onLighter(true)} />
        )}
        {onWhy ? <TextAction testID="recovery-why" text={recoveryCopy.why} hint={copy['recovery.why.a11y.hint']} onPress={onWhy} /> : null}
        <TextAction testID="recovery-not-today" text={recoveryCopy.notToday} hint={copy['recovery.notToday.a11y.hint']} onPress={onNotToday} />
      </View>
    </View>
  );
}
