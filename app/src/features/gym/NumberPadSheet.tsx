/**
 * #964: a large number pad for a lift's weight or a set's reps on the cover screen, where the system
 * keyboard and the steppers are small targets for a sweaty thumb. A bottom sheet: the value at the
 * top (spoken as it changes), a 3 × 4 grid of keys at least 64 dp, and for reps the previous and next
 * set. The first key replaces the value, as the field's select-on-focus does; then keys append. Each
 * key's spoken label is its number, "point" or "Delete". At large text the keys keep their size and
 * wrap their words, never clip (the 200% check).
 */
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, headline, label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { copy, fmt } from './copy';
import { sanitizeWeightText } from './draft';
import { MAX_WEIGHT } from './plan';
import { GymButton } from './ui';

/** The pad's keys: 64 dp tall at least, well past the 56 dp gym target. */
export const PAD_KEY = 64;
const MAX_REPS = 50;

export type PadKind = 'weight' | 'reps';

/**
 * Whether a weight key would go past the most a weight can be (MAX_WEIGHT): the value then stops at
 * the most, and the pad says so instead of capping silently (QA 2 on #1176).
 */
export function padOver(kind: PadKind, text: string, key: string, fresh: boolean): boolean {
  if (kind !== 'weight' || key === 'del' || key === '.') return false;
  return Number.parseFloat((fresh ? '' : text) + key) > MAX_WEIGHT;
}

/** The next text after a key, from what's shown; `fresh`: the first key replaces it. */
/**
 * The value as a screen reader says it mid-entry (QA 2 on #1159): a trailing point is "point" ("85
 * point pounds"), never "85." read as a sentence end; empty is 0.
 */
export function padSpoken(value: string, unitWords: string): string {
  const v = value === '' ? '0' : value.endsWith('.') ? `${value.slice(0, -1) || '0'} ${copy['pad.point']}` : value;
  return `${v} ${unitWords}`;
}

export function padKey(kind: PadKind, text: string, key: string, fresh: boolean): string {
  if (key === 'del') return fresh ? '' : text.slice(0, -1);
  if (key === '.' && kind === 'reps') return text;
  const base = fresh ? '' : text;
  // A point on an empty value starts "0." (after Delete as well as on a fresh pad).
  const next = base === '' && key === '.' ? '0.' : base + key;
  if (kind === 'reps') {
    const n = Number(next);
    return n > MAX_REPS ? text : String(n);
  }
  return sanitizeWeightText(next).text;
}

export function NumberPadSheet({
  kind,
  title,
  value,
  unitWords,
  onChange,
  onClose,
  onPrev,
  onNext,
  note,
  extra,
}: {
  kind: PadKind;
  /** "Leg press · weight", "Leg press · Set 2 reps": the sheet's title, said first. */
  title: string;
  value: string;
  /** Spoken after the value ("pounds", "reps"). */
  unitWords: string;
  onChange: (text: string) => void;
  onClose: () => void;
  /** Reps only: the set before or after (absent at the ends). */
  onPrev?: () => void;
  onNext?: () => void;
  /** A line under the value, read with it: what the number includes ("Total, including the 45 lb bar"). */
  note?: string;
  /** One more action above Done (a barbell's "Add the bar"); later keys append to what it leaves. */
  extra?: { testID: string; label: string; spoken: string; onPress: () => void };
}) {
  const { t } = useTheme();
  const [fresh, setFresh] = useState(true);
  const [over, setOver] = useState(false);
  const press = (key: string) => {
    setOver(padOver(kind, value, key, fresh));
    onChange(padKey(kind, value, key, fresh));
    setFresh(false);
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', kind === 'weight' ? '.' : '', '0', 'del'];
  const spoken = (k: string) => (k === 'del' ? copy['pad.delete'] : k === '.' ? copy['pad.point'] : k);
  return (
    <AdaptiveSheet open onClose={onClose} cover="bottom" inner="side" title={title} testID="number-pad">
      <View style={{ gap: 12 }}>
        <Text
          testID="number-pad-value"
          accessibilityLiveRegion="polite"
          accessibilityLabel={note ? `${padSpoken(value, unitWords)}, ${note}` : padSpoken(value, unitWords)}
          maxFontSizeMultiplier={1.6}
          style={[headline, { color: t.text, textAlign: 'center' }]}
        >
          {value === '' ? '0' : value}
        </Text>
        {note ? (
          <Text testID="number-pad-note" maxFontSizeMultiplier={1.6} style={[caption, { color: t.text, fontFamily: fonts.body600, textAlign: 'center' }]}>
            {note}
          </Text>
        ) : null}
        {over ? (
          <Text testID="number-pad-max" accessibilityLiveRegion="polite" style={[caption, { color: t.text, fontFamily: fonts.body600, textAlign: 'center' }]}>
            {fmt('pad.max', { max: MAX_WEIGHT })}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 }}>
          {keys.map((k, i) =>
            k === '' ? (
              <View key={`gap-${i}`} style={{ width: '32%' }} />
            ) : (
              <Pressable
                key={k}
                testID={`pad-key-${k === '.' ? 'point' : k}`}
                accessibilityRole="button"
                accessibilityLabel={spoken(k)}
                onPress={() => press(k)}
                style={({ pressed }) => ({
                  width: '32%',
                  minHeight: PAD_KEY,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: radii.md,
                  backgroundColor: t.surface2,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text maxFontSizeMultiplier={1.6} style={[k === 'del' ? label : headline, { color: t.text, textAlign: 'center' }]}>
                  {k === 'del' ? copy['pad.delete'] : k}
                </Text>
              </Pressable>
            ),
          )}
        </View>
        {kind === 'reps' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {onPrev ? <GymButton testID="pad-prev" label={copy['pad.prev']} onPress={onPrev} style={{ flexGrow: 1 }} /> : null}
            {onNext ? <GymButton testID="pad-next" label={copy['pad.next']} onPress={onNext} style={{ flexGrow: 1 }} /> : null}
          </View>
        ) : null}
        {extra ? (
          <GymButton
            testID={extra.testID}
            label={extra.label}
            accessibilityLabel={extra.spoken}
            onPress={() => {
              extra.onPress();
              setFresh(false);
            }}
          />
        ) : null}
        <GymButton testID="pad-done" primary label={copy['warmups.sheet.done']} onPress={onClose} />
      </View>
    </AdaptiveSheet>
  );
}
