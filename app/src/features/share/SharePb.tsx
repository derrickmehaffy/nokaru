/**
 * Share a personal best as an image (review-share-sleep-media.md §2, owner decision 2026-12-03; the
 * same card rules and capture as the month review's, features/share/shareCard.ts).
 * - **SharePbButton** sits on the session review's personal-best row. Never a prompt.
 * - **SharePbSheet** previews the card and shares it on a tap; the screen renders it LAST, so the
 *   sheet host covers the screen, not the exercise's card (QA 2 on #910).
 * - **PbShareCard**: "New personal best", the lift's name, the session's best set and the day, with a
 *   small Nokaru mark. The weight is a lift's (preferences.md §3): the stored figure first, as it was
 *   on the bar, with the other system in brackets under Show both or when the user's system differs.
 *   Never a body weight, name, email, meal or Health Connect value. Fixed size and the dark palette.
 */
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { lbToKg } from '@nokaru/shared';

import type { WorkoutSet } from '@/features/gym/schema';
import { longDay } from '@/features/history/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii, tokens } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { show, useUnitPrefs, type UnitPrefs } from '@/units/display';
import { shareCard } from './shareCard';

export const pbShareCopy = {
  // App copy, new for sign-off
  button: 'Share',
  buttonA11y: 'Share your personal best on {lift} as an image',
  sheetTitle: 'Share your personal best',
  title: 'New personal best',
  set: '{weight} × {reps} reps',
  share: 'Share',
  dialog: 'Share your personal best',
  failed: 'Couldn’t share this. Try again.',
  mark: 'Nokaru',
} as const;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));

/**
 * The session's best set for an exercise, by the personal-best rule (gym/personalBest.ts): done,
 * working, reps logged, the most weight × reps (compared in kg). Null when there's none.
 */
export function bestSetOf(sets: readonly WorkoutSet[], exerciseId: string): WorkoutSet | null {
  const kg = (s: WorkoutSet) => (s.unit === 'kg' ? s.weight : lbToKg(s.weight));
  let best: WorkoutSet | null = null;
  for (const s of sets) {
    if (!s.done || s.warmup || s.reps == null || (s.swapId ?? s.exerciseId) !== exerciseId) continue;
    if (!best || kg(s) * s.reps > kg(best) * (best.reps ?? 0)) best = s;
  }
  return best;
}

/** The set as the card says it: the stored figure first (what was on the bar), Show both as usual. */
export function pbSetText(set: WorkoutSet, prefs: UnitPrefs): string {
  const weight = show('lift', set.weight, prefs, { storedUnit: set.unit, storedFirst: true })?.text ?? `${set.weight} ${set.unit}`;
  return fill(pbShareCopy.set, { weight, reps: set.reps ?? 0 });
}

export function PbShareCard({ lift, set, localDate, prefs }: { lift: string; set: WorkoutSet; localDate: string; prefs: UnitPrefs }) {
  const t = tokens.dark;
  return (
    <View testID="pb-share-card" style={[styles.card, { backgroundColor: t.bg }]}>
      <View style={styles.head}>
        <Icon name="emoji_events" size={22} color={t.gold} />
        <Text allowFontScaling={false} style={[styles.title, { color: t.text }]}>
          {pbShareCopy.title}
        </Text>
      </View>
      <Text allowFontScaling={false} style={[styles.lift, { color: t.text }]}>
        {lift}
      </Text>
      <Text testID="pb-share-set" allowFontScaling={false} style={[styles.set, { color: t.text }]}>
        {pbSetText(set, prefs)}
      </Text>
      <Text allowFontScaling={false} style={[styles.date, { color: t.muted }]}>
        {longDay(localDate)}
      </Text>
      <Text allowFontScaling={false} style={[styles.mark, { color: t.accent }]}>
        {pbShareCopy.mark}
      </Text>
    </View>
  );
}

export function SharePbButton({ lift, onPress }: { lift: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable testID="pb-share" accessibilityRole="button" accessibilityLabel={fill(pbShareCopy.buttonA11y, { lift })} onPress={onPress} style={styles.button}>
      <Icon name="share" size={20} color={t.accent} />
      <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{pbShareCopy.button}</Text>
    </Pressable>
  );
}

export function SharePbSheet({ lift, set, localDate, onClose }: { lift: string; set: WorkoutSet; localDate: string; onClose: () => void }) {
  const { t } = useTheme();
  const prefs = useUnitPrefs();
  const card = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const share = async () => {
    setBusy(true);
    setFailed(false);
    const r = await shareCard(card, pbShareCopy.dialog);
    setBusy(false);
    if (r === 'failed') setFailed(true);
  };
  return (
    <AdaptiveSheet open onClose={() => (busy ? undefined : onClose())} cover="full" inner="pane" title={pbShareCopy.sheetTitle} testID="share-pb">
      <View style={{ gap: 12 }}>
        {/* collapsable={false}: Android keeps the view, so it can be captured */}
        <View ref={card} collapsable={false} style={{ alignSelf: 'center' }}>
          <PbShareCard lift={lift} set={set} localDate={localDate} prefs={prefs} />
        </View>
        {failed ? (
          <Text testID="share-pb-failed" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {pbShareCopy.failed}
          </Text>
        ) : null}
        <Pressable
          testID="share-pb-go"
          accessibilityRole="button"
          accessibilityLabel={pbShareCopy.share}
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={() => void share()}
          style={({ pressed }) => [styles.go, { backgroundColor: t.accent, opacity: busy || pressed ? 0.8 : 1 }]}
        >
          <Icon name="share" size={22} color={t.onAccent} />
          <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{pbShareCopy.share}</Text>
        </Pressable>
      </View>
    </AdaptiveSheet>
  );
}

/** The month card's width (ShareMonth.tsx): one size for every shared card. */
const CARD_WIDTH = 320;

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, borderRadius: radii.lg, padding: 20, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, lineHeight: 22, fontFamily: fonts.body600 },
  lift: { fontSize: 22, lineHeight: 28, fontFamily: fonts.body600 },
  set: { fontSize: 20, lineHeight: 26, fontFamily: fonts.numeral600 },
  date: { fontSize: 14, lineHeight: 20, fontFamily: fonts.body500 },
  mark: { fontSize: 13, lineHeight: 18, fontFamily: fonts.body600, alignSelf: 'flex-end', marginTop: 4 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 12 },
  go: { minHeight: 56, borderRadius: radii.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
