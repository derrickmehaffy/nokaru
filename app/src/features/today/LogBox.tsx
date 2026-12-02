import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { defaultSlot } from '@nokaru/shared';

import { now } from '@/data/clock';
import type { Slot } from '@/data/schema';
import { useLogDraft } from '@/state/draft';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { nextSlot, SLOT_LABEL } from './logic';

/** How often the default slot is re-read while the box is on screen. */
export const SLOT_TICK_MS = 60_000;

/** Re-renders every minute and when the app returns, so time-of-day defaults stay current. */
function useMinuteTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const timer = setInterval(bump, SLOT_TICK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') bump();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
}

/** Feature flags for the log box. The camera: a meal from a photo (camera step 2, `/photo`). */
export const features = { camera: true };

/**
 * Type and send, inline on Today, in one row: the slot is the field's small top label (muted,
 * defaulting from the time of day, `defaultSlot`; a tap moves to the next slot), send is an icon
 * inside the field, enabled only with text, and the example sits under the field while it's
 * empty. The draft lives in a store (state/draft.ts) so it survives fold/unfold.
 */
export function LogBox({
  tz,
  onSend,
  chips,
  autoFocus = false,
  focusRequest = 0,
  onFocusHandled,
}: {
  /** The profile's timezone: the default slot follows its local time. */
  tz: string;
  /** Focus the field on mount (the "Log food" app shortcut). */
  autoFocus?: boolean;
  /**
   * Focus the field again whenever this changes to a new non-zero value (the widget's "Log meal"
   * while Today is already open: autoFocus only acts on mount). Focuses only: never sends.
   */
  focusRequest?: number;
  /**
   * Called once the field was focused (on mount by autoFocus, or by a focus request), so the owner
   * can drop the request: a later remount (fold or unfold) must not focus again.
   */
  onFocusHandled?: () => void;
  onSend: (text: string, slot: Slot) => void;
  /** Quick-log chips, after the slot chip. */
  chips?: ReactNode;
}) {
  const { t } = useTheme();
  const router = useRouter();
  const text = useLogDraft((s) => s.text);
  const picked = useLogDraft((s) => s.slot);
  useMinuteTick();
  const slot = picked ?? defaultSlot(new Date(now()), tz);
  const canSend = text.trim().length > 0;
  const sending = useRef(false);
  const input = useRef<TextInputInstance>(null);
  // Read in the effects below without making them re-run when the parent passes a new function.
  const handled = useRef(onFocusHandled);
  useEffect(() => {
    handled.current = onFocusHandled;
  });
  // autoFocus acts on mount only: latched for this instance, so the owner dropping it after
  // onFocusHandled changes nothing here, while a remounted box (fold/unfold) starts unfocused.
  const [focusOnMount] = useState(autoFocus);
  useEffect(() => {
    if (focusOnMount) handled.current?.();
  }, [focusOnMount]);
  useEffect(() => {
    if (!focusRequest) return;
    input.current?.focus();
    handled.current?.();
  }, [focusRequest]);

  // One create per send: read the draft from the store (not this render's copy), clear it
  // synchronously, and ignore a second press in the same frame.
  const send = () => {
    if (sending.current) return;
    const draft = useLogDraft.getState();
    const value = draft.text.trim();
    if (!value) return;
    sending.current = true;
    requestAnimationFrame(() => {
      sending.current = false;
    });
    const sendSlot = draft.slot ?? defaultSlot(new Date(now()), tz);
    draft.reset();
    onSend(value, sendSlot);
  };

  return (
    <View testID="log-box" style={[styles.box, { backgroundColor: t.surface }]}>
      {/* The slot: the field's small top label, muted, no outline. Auto-picked by time of day. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${SLOT_LABEL[slot]} · tap to change`}
        onPress={() => useLogDraft.getState().setSlot(nextSlot(slot))}
        style={styles.slot}
      >
        <Text maxFontSizeMultiplier={1.6} style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>
          {SLOT_LABEL[slot]}
        </Text>
        <Icon name="expand_more" size={20} color={t.muted} />
      </Pressable>
      <View style={[styles.field, { backgroundColor: t.surface2, borderColor: t.inputBorder }]}>
        <TextInput
          ref={input}
          autoFocus={focusOnMount}
          accessibilityLabel="What did you eat?"
          placeholder="What did you eat?"
          placeholderTextColor={t.muted}
          value={text}
          onChangeText={(v) => useLogDraft.getState().setText(v)}
          onSubmitEditing={send}
          returnKeyType="send"
          submitBehavior="submit"
          maxLength={500}
          maxFontSizeMultiplier={1.6}
          multiline
          style={[styles.input, { color: t.text }]}
        />
        {features.camera ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Log a meal from a photo"
            onPress={() => router.push('/photo' as Href)}
            style={styles.icon}
          >
            <Icon name="photo_camera" color={t.accent} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log meal"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={send}
          style={({ pressed }) => [styles.icon, { opacity: pressed ? 0.7 : 1 }]}
        >
          {/* Keyed: Android drops the corner radius when a transparent view later gets a colour */}
          <View key={canSend ? 'on' : 'off'} style={[styles.sendDot, { backgroundColor: canSend ? t.accent : 'transparent' }]}>
            <Icon name="arrow_upward" size={20} color={canSend ? t.onAccent : t.muted} />
          </View>
        </Pressable>
      </View>
      {text.length === 0 ? (
        <Text testID="log-hint" maxFontSizeMultiplier={1.6} style={[caption, { color: t.muted }]}>
          e.g. &quot;2 eggs, toast, coffee&quot;
        </Text>
      ) : null}
      {chips ? <View style={styles.chipRow}>{chips}</View> : null}
    </View>
  );
}

/** Today's card spacing, shared with the cards around it (tell App B before changing it). */
export const LOG_BOX_PADDING = 16;

const styles = StyleSheet.create({
  box: { borderRadius: radii.lg, padding: LOG_BOX_PADDING, gap: 8 },
  // A 48 dp target; the negative margins keep the label visually tight above the field
  slot: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', minHeight: 48, minWidth: 48, marginVertical: -12 },
  field: {
    flexDirection: 'row',
    // Centred: the send icon sits with the text at any font scale (bottom-aligned it sat low)
    alignItems: 'center',
    minHeight: 48,
    // A visible edge (3:1): the fill alone barely differs from the card
    borderWidth: 1,
    borderRadius: radii.md,
    paddingLeft: 14,
    paddingRight: 4,
  },
  input: { ...body, flex: 1, maxHeight: 160, paddingHorizontal: 0, paddingVertical: 12 },
  // 48 dp touch target inside the field
  // 48 dp touch targets inside the field
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  sendDot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', paddingTop: 4 },
});
