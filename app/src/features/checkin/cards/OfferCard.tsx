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
import type { GoalCheckInDecision, GoalOfferOption } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import { Buttons, Card, CardButton, groupThousands, Note, Para } from './ui';

/** An option in words. `Math.abs(delta)`: the deck says "Eat 150 less", the delta is −150. */
export function optionText(o: GoalOfferOption, floor: number): string {
  const n = (x: number) => groupThousands(x);
  switch (o.kind) {
    case 'decreaseKcal':
      if (o.newTarget === floor && Math.abs(o.delta) < 150) return cfmt('offer.slow.kcal.floor', { n: n(o.newTarget) });
      return cfmt('offer.slow.kcal', { delta: n(Math.abs(o.delta)), n: n(o.newTarget) });
    case 'increaseSteps':
      return cfmt('offer.slow.steps', { delta: n(Math.abs(o.delta)), n: n(o.newStepsTarget) });
    case 'increaseKcal':
      return cfmt('offer.steady.kcalUp', { delta: n(Math.abs(o.delta)), n: n(o.newTarget) });
    case 'startMaintenance':
      return cfmt('offer.maintain.option', { n: n(o.newTarget) });
    case 'restartLoss':
      return cfmt('offer.steady.restart', { n: n(o.newTarget) });
  }
}

/** The line once accepted. In maintain a calorie step "may take a few weeks to show" (Research, maintenance.md §5). */
export function acceptedText(o: GoalOfferOption, key: OfferKey = 'offer.slow'): string {
  switch (o.kind) {
    case 'increaseSteps':
      return cfmt('offer.accepted.steps', { n: groupThousands(o.newStepsTarget) });
    case 'startMaintenance':
      return cfmt('offer.accepted.maintain', { n: groupThousands(o.newTarget) });
    case 'restartLoss':
      return cfmt('offer.accepted.restart', { n: groupThousands(o.newTarget) });
    default:
      return cfmt(key === 'offer.steady' ? 'offer.accepted.kcal.steady' : 'offer.accepted.kcal', { n: groupThousands(o.newTarget) });
  }
}

export type OfferKey = NonNullable<GoalCheckInDecision['offer']>['key'];

/** The note under an option, if any: the honest size of a steps change, or a steady step's pace. */
function noteOf(o: GoalOfferOption, key: OfferKey): string | null {
  if (o.kind === 'increaseSteps') return checkinCopy['offer.slow.steps.note'];
  if (key === 'offer.steady' && o.kind !== 'restartLoss') return checkinCopy['offer.steady.note'];
  if (o.kind === 'startMaintenance') return checkinCopy['offer.maintain.note'];
  return null;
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
  offer: NonNullable<GoalCheckInDecision['offer']>;
  /** The calorie floor of the profile's formula basis. */
  floor: number;
  medicationMode: boolean;
  /** This week's answer, once recorded. */
  answered: { response: 'accepted' | 'declined'; option: GoalOfferOption } | null;
  /** The accepted option while its profile change waits to be saved. */
  pending?: GoalOfferOption | null;
  error: boolean;
  busy: boolean;
  onAccept: (o: GoalOfferOption) => void;
  onDecline: (o: GoalOfferOption) => void;
  onLater: () => void;
}) {
  const { t } = useTheme();
  const [picked, setPicked] = useState(0);
  const option = offer.options[Math.min(picked, offer.options.length - 1)];
  const optionNote = noteOf(option, offer.key);

  if (answered) {
    return (
      <Card testID="card-offer">
        <Para>{answered.response === 'accepted' ? acceptedText(answered.option, offer.key) : checkinCopy[offer.key === 'offer.maintain' ? 'offer.declined.maintain' : 'offer.declined']}</Para>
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
            const note = noteOf(o, offer.key);
            return (
              <Pressable
                key={o.kind}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, checked: on }}
                // The steps note is part of what TalkBack reads for this option (it was shown only)
                accessibilityLabel={note ? `${optionText(o, floor)}. ${note}` : optionText(o, floor)}
                onPress={() => setPicked(i)}
                style={[styles.option, { borderColor: on ? t.accent : t.inputBorder, backgroundColor: on ? t.surfaceHi : 'transparent' }]}
              >
                <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={on ? t.accent : t.muted} />
                <View style={styles.flex}>
                  <Text style={[body, { color: t.text }]}>{optionText(o, floor)}</Text>
                  {note ? <Note>{note}</Note> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View style={styles.flex}>
          <Text style={[body, { color: t.text }]}>{optionText(option, floor)}</Text>
          {optionNote ? <Note>{optionNote}</Note> : null}
        </View>
      )}
      {medicationMode && offer.key === 'offer.slow' ? <Note>{checkinCopy['offer.slow.med.note']}</Note> : null}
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
