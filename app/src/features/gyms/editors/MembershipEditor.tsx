/**
 * Membership (brief §1.7), all optional: plan or tier (≤80), cost per month with its
 * currency, and the renewal date. The currency is prefilled from the device locale when
 * the editor opens (the stored one, if any, wins), so `currency_required` can't happen;
 * it is saved only together with a cost. The currency is a 3-letter ISO code field.
 * Nothing here feeds a calculation.
 */
import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { gymsCopy } from '../copy';
import { deviceCurrency } from '../locale';
import { GymField } from '../ui';
import { DateField } from './DateField';
import { SaveButton, SaveFailed, textOrNull, useGymSave, type EditorProps } from './shared';

/** Digits and one decimal point (a comma becomes a point), at most 2 decimals. */
export function sanitizeCost(raw: string): string {
  const text = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const dot = text.indexOf('.');
  if (dot === -1) return text.slice(0, 5);
  return `${text.slice(0, dot).slice(0, 5)}.${text.slice(dot + 1).replace(/\./g, '').slice(0, 2)}`;
}

/** The currency column's least width: its uppercase label in one piece, growing with the font scale. */
export const currencyMinWidth = (fontScale: number) => Math.ceil(96 * Math.max(1, fontScale));

/** 30 → "30", 29.5 → "29.50": as a price is written. */
const costText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

const costOf = (text: string): number | null => {
  const n = Number.parseFloat(text);
  return Number.isFinite(n) ? Math.min(10_000, Math.round(n * 100) / 100) : null;
};

export function MembershipEditor({ gym, onDone }: EditorProps) {
  const [plan, setPlan] = useState(gym.planName ?? '');
  const [cost, setCost] = useState(gym.monthlyCost != null ? costText(gym.monthlyCost) : '');
  const [currency, setCurrency] = useState(() => gym.currency ?? deviceCurrency());
  const { fontScale } = useWindowDimensions();
  const [renewal, setRenewal] = useState<string | null>(gym.renewalDate);
  const { save, failed } = useGymSave(gym, onDone);

  const onCost = (raw: string) => {
    const next = sanitizeCost(raw);
    setCost(next);
    if (next.length > 0 && currency.length === 0) setCurrency(deviceCurrency());
  };
  const submit = () => {
    const monthlyCost = costOf(cost);
    save({
      planName: textOrNull(plan),
      monthlyCost,
      // Only with a cost: a prefilled currency alone is never saved.
      ...(monthlyCost != null ? { currency: textOrNull(currency.toUpperCase()) } : {}),
      renewalDate: renewal,
    });
  };

  return (
    <>
      <GymField label={gymsCopy['gyms.membership.plan']} value={plan} maxLength={80} onChangeText={setPlan} />
      <View style={styles.costRow}>
        <View style={{ flex: 2, minWidth: 140 }}>
          <GymField
            label={gymsCopy['gyms.membership.cost']}
            value={cost}
            keyboardType="decimal-pad"
            onChangeText={onCost}
            error={failed?.path === 'monthlyCost' ? gymsCopy['gyms.saveFailed'] : null}
          />
        </View>
        {/* Wide enough for "CURRENCY" whole at any font scale; it wraps under the cost rather than split the word. */}
        <View testID="membership-currency" style={{ flex: 1, minWidth: currencyMinWidth(fontScale) }}>
          <GymField
            label={gymsCopy['gyms.membership.currency']}
            value={currency}
            maxLength={3}
            autoCapitalize="characters"
            autoCorrect={false}
            onChangeText={(v) => setCurrency(v.replace(/[^a-zA-Z]/g, '').toUpperCase())}
            error={failed?.path === 'currency' ? gymsCopy['gyms.saveFailed'] : null}
          />
        </View>
      </View>
      <DateField label={gymsCopy['gyms.membership.renewal']} value={renewal} onChange={setRenewal} />
      {failed && failed.path !== 'monthlyCost' && failed.path !== 'currency' ? <SaveFailed /> : null}
      <SaveButton onPress={submit} />
    </>
  );
}

const styles = StyleSheet.create({
  costRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
});
