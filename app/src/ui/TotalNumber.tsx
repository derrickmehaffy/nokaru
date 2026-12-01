import type { ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';

import { fonts } from '@/theme/type';

/** The column width of a number cell (meal screen, usual editor). */
export const TOTAL_CELL_WIDTH = 64;
/** Number cells and totals scale less than body text, so four digits still fit at 200%. */
export const TOTAL_MAX_SCALE = 1.3;

/**
 * A read-only total in a number column (kcal or protein), shared by the meal screen and the usual
 * editor. Capped at 1.3× like the cells, on one line, and shrinking to fit the column: a four-digit
 * total never breaks mid-number ("1,26/4" at 200% on the Fold's cover; QA on #239 and #261).
 */
export function TotalNumber({ testID, color, children }: { testID?: string; color: string; children: ReactNode }) {
  return (
    <Text
      testID={testID}
      maxFontSizeMultiplier={TOTAL_MAX_SCALE}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      style={[styles.total, { color }]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  total: {
    width: TOTAL_CELL_WIDTH,
    textAlign: 'right',
    fontFamily: fonts.numeral700,
    fontSize: 18,
    lineHeight: 24,
    fontVariant: ['tabular-nums'],
  },
});
