/**
 * The swipe layout's own pieces (workoutLayout.ts, owner-approved design 2026-12-16): the progress
 * strip, the ‹ › bar, a done lift's Next, the voice "Go to it" line and Wrap up's rows. The lift
 * card itself is the list's MachineCard, so there's one copy of how sets, rests and sets left work.
 *
 * A segment's state shows by its fill (full, half, dashed, empty) and the one you're on by a ring,
 * never by colour alone; each segment is a button that says its lift and state.
 */
import { forwardRef, type ComponentRef } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, fmt } from './copy';
import type { PageState, SwipePage } from './swipePages';
import { GYM_TARGET, MIN_TARGET } from './ui';

export function stateWord(s: PageState): string {
  if (s === 'done') return copy['swipe.state.done'];
  if (s === 'partly') return copy['swipe.state.partly'];
  if (s === 'skipped') return copy['swipe.state.skipped'];
  return copy['swipe.state.todo'];
}

/** "Lift 3 of 7" over the strip (Wrap up on the last page), the skipped count, then one segment a page. */
export const SwipeStrip = forwardRef<
  ComponentRef<typeof Text>,
  { pages: readonly SwipePage[]; at: number; onJump: (i: number) => void }
>(function SwipeStrip({ pages, at, onJump }, ref) {
  const { t } = useTheme();
  const lifts = pages.length - 1;
  const here = pages[at];
  const skipped = pages.filter((p) => p.state === 'skipped').length;
  const position = here.state === 'wrap' ? copy['swipe.wrap'] : fmt('swipe.position', { i: at + 1, n: lifts });
  const spoken = here.state === 'wrap' ? copy['swipe.wrap'] : fmt('swipe.page.a11y', { name: here.name, i: at + 1, n: lifts });
  return (
    <View testID="swipe-strip" style={{ paddingHorizontal: 16, gap: 2 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 }}>
        {/* The page's name and place, for the screen reader's focus on each new page */}
        <Text ref={ref} testID="swipe-position" accessibilityLabel={spoken} maxFontSizeMultiplier={1.6} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
          {position}
        </Text>
        <Text testID="swipe-skipped" importantForAccessibility="no-hide-descendants" maxFontSizeMultiplier={1.6} style={[caption, { color: t.muted }]}>
          {skipped > 0 ? fmt('swipe.skipped', { k: skipped }) : copy['swipe.jump']}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {pages.map((p, i) => {
          const on = i === at;
          const a11y =
            p.state === 'wrap'
              ? copy['swipe.segment.wrap.a11y']
              : fmt('swipe.segment.a11y', { i: i + 1, n: lifts, name: p.name, state: stateWord(p.state) });
          return (
            <Pressable
              key={p.key.kind === 'slot' ? p.key.slot : p.key.kind === 'added' ? `added-${p.key.id}` : 'wrap'}
              testID={`swipe-seg-${i}`}
              accessibilityRole="button"
              accessibilityLabel={a11y}
              accessibilityState={{ selected: on }}
              onPress={() => onJump(i)}
              // A 48 dp target around a 10 dp bar
              style={{ flex: 1, minHeight: MIN_TARGET, justifyContent: 'center' }}
            >
              <Segment state={p.state} on={on} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

function Segment({ state, on }: { state: PageState; on: boolean }) {
  const { t } = useTheme();
  const ring = on ? { borderWidth: 2, borderColor: t.text, padding: 1 } : { padding: 3 };
  const bar = { height: 10, borderRadius: radii.full, overflow: 'hidden' as const };
  return (
    <View testID={`swipe-seg-state-${state}${on ? '-on' : ''}`} style={[{ borderRadius: radii.full }, ring]}>
      {state === 'done' ? (
        <View style={[bar, { backgroundColor: t.accent }]} />
      ) : state === 'partly' ? (
        <View style={[bar, { backgroundColor: t.track, flexDirection: 'row' }]}>
          <View style={{ width: '50%', backgroundColor: t.accent }} />
        </View>
      ) : state === 'skipped' ? (
        <View style={[bar, { borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.muted }]} />
      ) : state === 'wrap' ? (
        <View style={[bar, { borderWidth: 1.5, borderColor: t.muted, backgroundColor: t.surface2 }]} />
      ) : (
        <View style={[bar, { borderWidth: 1.5, borderColor: t.inputBorder }]} />
      )}
    </View>
  );
}

/** ‹ previous and next › at the bottom, so swiping is never the only way. */
export function SwipeNav({ prev, next, onPrev, onNext }: { prev: SwipePage | null; next: SwipePage | null; onPrev: () => void; onNext: () => void }) {
  const { t } = useTheme();
  const side = (p: SwipePage | null, dir: 'prev' | 'next') =>
    p ? (
      <Pressable
        testID={`swipe-${dir}`}
        accessibilityRole="button"
        accessibilityLabel={fmt(dir === 'prev' ? 'swipe.prev.a11y' : 'swipe.next.a11y', { name: p.name })}
        onPress={dir === 'prev' ? onPrev : onNext}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: GYM_TARGET,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: dir === 'prev' ? 'flex-start' : 'flex-end',
          gap: 4,
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: radii.lg,
          backgroundColor: t.surface,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        {dir === 'prev' ? <Icon name="chevron_left" size={24} color={t.text} /> : null}
        {/* No numberOfLines: at large font a long name wraps rather than clipping (QA, #818). */}
        <Text
          testID={`swipe-${dir}-name`}
          maxFontSizeMultiplier={1.6}
          style={[label, { color: t.text, flexShrink: 1, textAlign: dir === 'prev' ? 'left' : 'right' }]}
        >
          {p.name}
        </Text>
        {dir === 'next' ? <Icon name="chevron_right" size={24} color={t.text} /> : null}
      </Pressable>
    ) : (
      <View style={{ flex: 1 }} />
    );
  return (
    <View testID="swipe-nav" style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 6, backgroundColor: t.gymBg }}>
      {side(prev, 'prev')}
      {side(next, 'next')}
    </View>
  );
}

/** A done lift's page stays put; this takes you on ("Next: Lat pulldown ›"). */
export function SwipeNextButton({ to, onPress }: { to: SwipePage; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        testID="swipe-next-lift"
        accessibilityRole="button"
        accessibilityLabel={fmt('swipe.next.a11y', { name: to.name })}
        onPress={onPress}
        style={({ pressed }) => ({
          minHeight: 64,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 18,
          borderRadius: radii.lg,
          backgroundColor: t.accent,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <Text maxFontSizeMultiplier={1.6} style={[body, { color: t.onAccent, fontFamily: fonts.body600, flex: 1 }]}>
          {fmt('swipe.nextLift', { name: to.name })}
        </Text>
        <Icon name="chevron_right" size={26} color={t.onAccent} />
      </Pressable>
      <Text testID="swipe-stays" maxFontSizeMultiplier={1.6} style={[caption, { color: t.muted }]}>
        {copy['swipe.stays']}
      </Text>
    </View>
  );
}

/** Claude logged a set on another lift: the page doesn't move; this line offers it. */
export function SwipeVoiceLine({ name, setIndex, warmup, onGo }: { name: string; setIndex: number; warmup: boolean; onGo: () => void }) {
  const { t } = useTheme();
  const text = warmup ? fmt('swipe.voice.warmup', { name }) : fmt('swipe.voice', { name, n: setIndex });
  return (
    <View
      testID="swipe-voice"
      accessibilityLiveRegion="polite"
      style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 14, borderRadius: radii.lg, backgroundColor: t.surface }}
    >
      <Icon name="mic" size={18} color={t.muted} />
      <Text maxFontSizeMultiplier={1.6} style={[caption, { color: t.text, flex: 1 }]}>
        {text}
      </Text>
      <Pressable
        testID="swipe-voice-go"
        accessibilityRole="button"
        accessibilityLabel={fmt('swipe.voice.go.a11y', { name })}
        onPress={onGo}
        style={{ minHeight: MIN_TARGET, justifyContent: 'center', paddingHorizontal: 14 }}
      >
        <Text maxFontSizeMultiplier={1.6} style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>
          {copy['swipe.voice.go']}
        </Text>
      </Pressable>
    </View>
  );
}

/** Wrap up's row for a lift: its name and state; a tap goes back to it. */
export function WrapRow({ page, detail, onPress, testID }: { page: SwipePage; detail: string; onPress: () => void; testID: string }) {
  const { t } = useTheme();
  const dim = page.state === 'skipped' || page.state === 'todo';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={fmt('swipe.wrap.row.a11y', { name: page.name, state: detail })}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: GYM_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        borderRadius: radii.lg,
        backgroundColor: t.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={page.state === 'done' ? 'check_circle' : page.state === 'skipped' ? 'do_not_disturb_on' : 'radio_button_unchecked'} size={20} color={page.state === 'done' ? t.accent : t.muted} />
      <Text numberOfLines={2} maxFontSizeMultiplier={1.6} style={[body, { color: t.text, flex: 1 }]}>
        {page.name}
      </Text>
      <Text maxFontSizeMultiplier={1.6} style={[caption, { color: dim ? t.muted : t.text }]}>
        {detail}
      </Text>
    </Pressable>
  );
}
