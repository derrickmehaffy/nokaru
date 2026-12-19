/**
 * The gym day's plate sheet (plates spec §5, PM rulings 2026-12-01): what to load on each side of
 * a plate-loaded machine for the lift's weight. "Sled 90 + 2×25 per side" (or "Plates only: …"
 * with an unknown sled), and when the weight isn't loadable, "Closest you can load: 95 (2.5 under)"
 * with a one-tap "Use 95" that sets the lift's weight. Never snaps silently. The plate sizes used,
 * in words for screen readers too. A lift in another unit than the plates gets one line saying
 * which unit the plates are in, and no math (PM), with a link to this gym's equipment screen, where
 * the plates' unit and sizes are set (QA 1's follow-up on #391).
 *
 * A bottom sheet on the cover screen, a side sheet at 600 dp and up (AdaptiveSheet).
 */
import type { ComponentRef, RefObject } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { gymsCopy } from '@/features/gyms/copy';
import { body, headline } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { copy, fmt } from './copy';
import { formatWeight, spokenUnit, spokenWeight } from './plan';
import { diffText, loadLine, loadLineSpoken, platesPerSide, type PlateSetup } from './plates';
import { GymButton, Muted } from './ui';
import { useUnitPrefs } from '@/units/display';
import { liftSpoken, liftText } from '@/units/lift';

export interface PlatesSheetProps {
  /** The exercise shown (a swap's name when swapped). */
  machine: string;
  /** The lift's weight now (the total, sled included). */
  total: number;
  setup: PlateSetup;
  onClose: () => void;
  /** "Use 95": sets the lift's weight to what can be loaded. */
  onUse: (weight: number) => void;
  /** Opens this gym's equipment screen (the unit-mismatch line's link); omitted, no link. */
  onEditPlates?: () => void;
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function PlatesSheet({ machine, total, setup, onClose, onUse, onEditPlates, returnFocusRef }: PlatesSheetProps) {
  const { t } = useTheme();
  const { base, available, unit } = setup;
  // The plates' own unit first; the other only with Show both (preferences.md §3: plates and equipment)
  const { showBoth } = useUnitPrefs();
  const forOpts = { storedFirst: true, prefs: { units: unit === 'lb' ? ('imperial' as const) : ('metric' as const), showBoth } };
  const r = platesPerSide({ total, base, available });
  const sizes = [...new Set(r.perSide)].sort((a, b) => b - a);
  const diff = diffText(r.loadable, total);
  const diffSaid = diffText(r.loadable, total, unit);
  // Closest is always at or below the target; only below the sled is the sled the lightest (PM).
  const belowSled = r.loadable > total;

  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={fmt('plates.title', { machine })}
      testID="plates"
      returnFocusRef={returnFocusRef}
    >
      {setup.unitMismatch ? (
        // The lift is in another unit than the plates: no conversion, no per-side text, no Use (PM).
        <View testID="plates-sheet" style={{ gap: 12 }}>
          <Text
            testID="plates-unit-mismatch"
            accessibilityLabel={fmt('plates.unitMismatch', { unit: spokenUnit(unit) })}
            style={[body, { color: t.text }]}
          >
            {fmt('plates.unitMismatch', { unit })}
          </Text>
          {onEditPlates ? (
            <GymButton
              testID="plates-edit"
              primary
              label={gymsCopy['plates.editLink']}
              accessibilityLabel={gymsCopy['plates.editLink.a11y']}
              onPress={onEditPlates}
            />
          ) : null}
          <GymButton testID="plates-close" label={copy['plates.close']} onPress={onClose} />
        </View>
      ) : (
        <View testID="plates-sheet" style={{ gap: 12 }}>
          <Muted testID="plates-for" accessibilityLabel={fmt('plates.for', { weight: liftSpoken(total, unit, forOpts) })}>
            {fmt('plates.for', { weight: liftText(total, unit, forOpts) })}
          </Muted>
          <Text testID="plates-load" accessibilityLabel={loadLineSpoken(r, base, unit)} style={[headline, { color: t.text }]}>
            {loadLine(r, base)}
          </Text>
          {r.exact ? null : (
            <>
              <Text
                testID="plates-closest"
                accessibilityLabel={fmt(belowSled ? 'plates.lightest.spoken' : 'plates.closest.spoken', { weight: spokenWeight(r.loadable, unit), diff: diffSaid })}
                style={[body, { color: t.text }]}
              >
                {fmt(belowSled ? 'plates.lightest' : 'plates.closest', { weight: formatWeight(r.loadable), diff })}
              </Text>
              <GymButton
                testID="plates-use"
                primary
                label={fmt('plates.use', { weight: formatWeight(r.loadable) })}
                accessibilityLabel={fmt('plates.use.a11y', { weight: spokenWeight(r.loadable, unit), machine })}
                onPress={() => onUse(r.loadable)}
              />
            </>
          )}
          {sizes.length > 0 ? (
            <Muted
              testID="plates-sizes"
              accessibilityLabel={fmt('plates.sizes.spoken', { sizes: sizes.map(formatWeight).join(', '), unit: spokenUnit(unit) })}
            >
              {fmt('plates.sizes', { sizes: sizes.map(formatWeight).join(', '), unit })}
            </Muted>
          ) : null}
          <GymButton testID="plates-close" label={copy['plates.close']} onPress={onClose} />
        </View>
      )}
    </AdaptiveSheet>
  );
}
