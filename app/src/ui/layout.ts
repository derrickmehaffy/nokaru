/**
 * The one layout breakpoint (spec §7, §15): at 600 dp and up the app uses split panes
 * and the nav rail; below it, one column and bottom sheets.
 */
import { useWindowDimensions } from 'react-native';

import { WIDE_BREAKPOINT } from './navItems';

export const WIDE_MIN_DP = WIDE_BREAKPOINT;

/** True at WIDE_MIN_DP and up (the inner screen), false on the cover screen. */
export function useIsWide(): boolean {
  return useWindowDimensions().width >= WIDE_MIN_DP;
}
