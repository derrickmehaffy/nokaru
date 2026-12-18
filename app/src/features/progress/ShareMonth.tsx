/**
 * Share a month in review as an image (review-share-sleep-media.md §2; owner decision 2026-12-03).
 * - **ShareMonthButton** (48 dp, icon and word) sits on the month-review card and the opened row.
 *   Never a prompt: sharing only ever starts from it.
 * - **ShareMonthSheet** previews the card at cover width, with "Include trend change" (off, and not
 *   remembered: each sheet starts off), and a full-width 56 dp Share.
 * - **MonthShareCard** is the dedicated view that's captured (never a live screen). Fixed text size
 *   (the image is a picture) and the dark palette, whatever the app's theme. It shows the month, the
 *   workout days, the personal bests' lift names and a small Nokaru mark; the trend's change only
 *   when switched on, and then as a change over the month, never a weigh-in or a body weight. Never a
 *   name, email, account, meal name or Health Connect value.
 */
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Units } from '@nokaru/shared';

import { SwitchRow } from '@/features/gyms/ui';
import { useShowBothUnits } from '@/features/preferences/prefs';
import { liftName } from '@/features/gym/library';
import { shareCard } from '@/features/share/shareCard';
import { useTheme } from '@/theme/ThemeProvider';
import { radii, tokens } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { monthName, reviewLines, reviewTitle, type MonthReview } from './monthReview';

export const shareCopy = {
  // App copy, new for sign-off
  button: 'Share',
  buttonA11y: 'Share {month} in review as an image',
  sheetTitle: 'Share {month} in review',
  trend: 'Include trend change',
  trendSub: 'How your trend moved this month. Never your weight.',
  share: 'Share',
  dialog: 'Share {month} in review',
  failed: 'Couldn’t share this. Try again.',
  mark: 'Nokaru',
} as const;

const fill = (s: string, month: string) => s.replace('{month}', monthName(month));

/** The lines on the image: workouts and bests always, the trend's change only when chosen. */
export function shareLines(review: MonthReview, units: Units, withTrend: boolean, showBoth = false) {
  return reviewLines(review, units, liftName, showBoth).filter((l) => l.id !== 'trend' || withTrend);
}

/** The captured card: fixed size and colours, the dark palette whatever the theme. */
export function MonthShareCard({ month, review, units, withTrend, showBoth = false }: { month: string; review: MonthReview; units: Units; withTrend: boolean; showBoth?: boolean }) {
  const t = tokens.dark;
  return (
    <View testID="share-card" style={[styles.card, { backgroundColor: t.bg }]}>
      <Text allowFontScaling={false} style={[styles.title, { color: t.text }]}>
        {reviewTitle(month)}
      </Text>
      {shareLines(review, units, withTrend, showBoth).map((l) => (
        <View key={l.id} testID={`share-card-${l.id}`} style={styles.line}>
          <Icon name={l.icon} size={22} color={l.id === 'bests' ? t.gold : t.muted} />
          <Text allowFontScaling={false} style={[styles.lineText, { color: t.text }]}>
            {l.text}
          </Text>
        </View>
      ))}
      <Text allowFontScaling={false} style={[styles.mark, { color: t.accent }]}>
        {shareCopy.mark}
      </Text>
    </View>
  );
}

export function ShareMonthButton({ month, onPress }: { month: string; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable testID="month-review-share" accessibilityRole="button" accessibilityLabel={fill(shareCopy.buttonA11y, month)} onPress={onPress} style={styles.button}>
      <Icon name="share" size={20} color={t.accent} />
      <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{shareCopy.button}</Text>
    </Pressable>
  );
}

export function ShareMonthSheet({ month, review, units, onClose }: { month: string; review: MonthReview; units: Units; onClose: () => void }) {
  const { t } = useTheme();
  const card = useRef<ComponentRef<typeof View>>(null);
  // The trend's units follow the user's Show both, as on screen
  const showBoth = useShowBothUnits();
  // Off each time the sheet opens: never remembered
  const [withTrend, setWithTrend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const hasTrend = review.trendChangeKg != null;
  const share = async () => {
    setBusy(true);
    setFailed(false);
    const r = await shareCard(card, fill(shareCopy.dialog, month));
    setBusy(false);
    if (r === 'failed') setFailed(true);
  };
  return (
    <AdaptiveSheet open onClose={() => (busy ? undefined : onClose())} cover="full" inner="pane" title={fill(shareCopy.sheetTitle, month)} testID="share-month">
      <View style={{ gap: 12 }}>
        {/* collapsable={false}: Android keeps the view, so it can be captured */}
        <View ref={card} collapsable={false} style={{ alignSelf: 'center' }}>
          <MonthShareCard month={month} review={review} units={units} withTrend={withTrend} showBoth={showBoth} />
        </View>
        {hasTrend ? <SwitchRow testID="share-trend" title={shareCopy.trend} sub={shareCopy.trendSub} on={withTrend} onChange={setWithTrend} /> : null}
        {failed ? (
          <Text testID="share-failed" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
            {shareCopy.failed}
          </Text>
        ) : null}
        <Pressable
          testID="share-month-go"
          accessibilityRole="button"
          accessibilityLabel={shareCopy.share}
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={() => void share()}
          style={({ pressed }) => [styles.go, { backgroundColor: t.accent, opacity: busy || pressed ? 0.8 : 1 }]}
        >
          <Icon name="share" size={22} color={t.onAccent} />
          <Text style={[body, { color: t.onAccent, fontFamily: fonts.body600 }]}>{shareCopy.share}</Text>
        </Pressable>
      </View>
    </AdaptiveSheet>
  );
}

/** The card's own size: the cover's width, so it reads the same wherever it's sent. */
const CARD_WIDTH = 320;

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, borderRadius: radii.lg, padding: 20, gap: 10 },
  title: { fontSize: 20, lineHeight: 26, fontFamily: fonts.body600 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lineText: { flex: 1, fontSize: 16, lineHeight: 22, fontFamily: fonts.body500 },
  mark: { fontSize: 13, lineHeight: 18, fontFamily: fonts.body600, alignSelf: 'flex-end', marginTop: 4 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 12 },
  go: { minHeight: 56, borderRadius: radii.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
