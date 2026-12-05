/**
 * The adaptive offer (from week 4; spec §10; copy deck "Adaptive offer"). Never applied silently:
 * Accept, No thanks or Ask me next week. With two options (eat 150 less, or 3,000 more steps)
 * one is picked first. The kcal option reads `offer.slow.kcal.floor` when the floor clamped it
 * (A11). Only shown when the decision has an offer: nothing for notEnoughLogging,
 * changeTooRecent, declinedRecently or noOptionLeft.
 * Accepted but not saved yet (offline; follow-up 3): the offer with the chosen option and
 * `checkin.savePending`, no buttons, until a sync saves it and records the answer.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CheckInDecision, OfferOption } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import { Buttons, Card, CardButton, groupThousands, Note, Para } from './ui';

/** An option in words. `Math.abs(delta)`: the deck says "Eat 150 less", the delta is −150. */
export function optionText(o: OfferOption, floor: number): string {
  if (o.kind === 'decreaseKcal') {
    if (o.newTarget === floor && Math.abs(o.delta) < 150) return cfmt('offer.slow.kcal.floor', { n: groupThousands(o.newTarget) });
    return cfmt('offer.slow.kcal', { delta: groupThousands(Math.abs(o.delta)), n: groupThousands(o.newTarget) });
  }
  return cfmt('offer.slow.steps', { delta: groupThousands(Math.abs(o.delta)), n: groupThousands(o.newStepsTarget) });
}

export function acceptedText(o: OfferOption): string {
  return o.kind === 'decreaseKcal'
    ? cfmt('offer.accepted.kcal', { n: groupThousands(o.newTarget) })
    : cfmt('offer.accepted.steps', { n: groupThousands(o.newStepsTarget) });
}

export function OfferCard({
  offer,
  floor,
  medicationMode,
  answered,
  pending = null,
  error,
  busy,
  onAccept,
  onDecline,
  onLater,
}: {
  offer: NonNullable<CheckInDecision['offer']>;
  /** The calorie floor of the profile's formula basis. */
  floor: number;
  medicationMode: boolean;
  /** This week's answer, once recorded. */
  answered: { response: 'accepted' | 'declined'; option: OfferOption } | null;
  /** The accepted option while its profile change waits to be saved. */
  pending?: OfferOption | null;
  error: boolean;
  busy: boolean;
  onAccept: (o: OfferOption) => void;
  onDecline: (o: OfferOption) => void;
  onLater: () => void;
}) {
  const { t } = useTheme();
  const [picked, setPicked] = useState(0);
  const option = offer.options[Math.min(picked, offer.options.length - 1)];

  if (answered) {
    return (
      <Card testID="card-offer">
        <Para>{answered.response === 'accepted' ? acceptedText(answered.option) : checkinCopy['offer.declined']}</Para>
      </Card>
    );
  }

  if (pending) {
    return (
      <Card testID="card-offer">
        <Para strong>{checkinCopy[offer.key]}</Para>
        <View style={styles.flex}>
          <Text style={[body, { color: t.text }]}>{optionText(pending, floor)}</Text>
          <Note>{checkinCopy['checkin.savePending']}</Note>
        </View>
      </Card>
    );
  }

  return (
    <Card testID="card-offer">
      <Para strong>{checkinCopy[offer.key]}</Para>
      {offer.options.length > 1 ? (
        <View accessibilityRole="radiogroup" style={styles.options}>
          {offer.options.map((o, i) => {
            const on = i === picked;
            return (
              <Pressable
                key={o.kind}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, checked: on }}
                // The steps note is part of what TalkBack reads for this option (it was shown only)
                accessibilityLabel={
                  o.kind === 'increaseSteps' ? `${optionText(o, floor)}. ${checkinCopy['offer.slow.steps.note']}` : optionText(o, floor)
                }
                onPress={() => setPicked(i)}
                style={[styles.option, { borderColor: on ? t.accent : t.inputBorder, backgroundColor: on ? t.surfaceHi : 'transparent' }]}
              >
                <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={on ? t.accent : t.muted} />
                <View style={styles.flex}>
                  <Text style={[body, { color: t.text }]}>{optionText(o, floor)}</Text>
                  {o.kind === 'increaseSteps' ? <Note>{checkinCopy['offer.slow.steps.note']}</Note> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View style={styles.flex}>
          <Text style={[body, { color: t.text }]}>{optionText(option, floor)}</Text>
          {option.kind === 'increaseSteps' ? <Note>{checkinCopy['offer.slow.steps.note']}</Note> : null}
        </View>
      )}
      {medicationMode ? <Note>{checkinCopy['offer.slow.med.note']}</Note> : null}
      {error ? <Note>{checkinCopy['checkin.saveFailed']}</Note> : null}
      <Buttons>
        <CardButton title={checkinCopy['offer.accept']} variant="primary" disabled={busy} onPress={() => onAccept(option)} />
        <CardButton title={checkinCopy['offer.decline']} disabled={busy} onPress={() => onDecline(option)} />
        <CardButton title={checkinCopy['offer.later']} variant="plain" disabled={busy} onPress={onLater} />
      </Buttons>
    </Card>
  );
}

const styles = StyleSheet.create({
  options: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  flex: { flex: 1, flexShrink: 1, gap: 4 },
});
