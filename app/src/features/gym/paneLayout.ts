/**
 * One column or two panes, by the window's width: the gym day's rule (task COVER), shared with the
 * Move tab so both split at the same width. No imports, so any screen can use it.
 */

/** The two-pane gym day (gym density H): the list pane's widest, and the gap to the exercise pane. */
export const LIST_PANE_DP = 300;
/** The list pane's narrowest: its rows still read at this width (they wrap at large text). */
export const LIST_PANE_MIN_DP = 200;
/** The exercise pane's narrowest: a card at least as wide as the cover's (a set row on one line). */
export const CARD_PANE_MIN_DP = 320;
export const PANE_GAP = 12;
/** The panes' side padding. */
export const PANE_PAD = 12;
/** The narrowest window that gets two panes: both panes at their narrowest, plus the padding and the gap. */
export const TWO_PANE_MIN_DP = LIST_PANE_MIN_DP + CARD_PANE_MIN_DP + 2 * PANE_PAD + PANE_GAP;

/**
 * One column or two panes, by whether two panes fit the window (task COVER). The old rule was a
 * fixed 600 dp, so the inner screen at a larger Display size (564 dp on the emulator's "Larger")
 * fell back to the cover's column. The list pane gives up width first (300 down to 200 dp); the
 * card pane never goes below 320 dp.
 */
export function paneLayout(width: number): { wide: boolean; listWidth: number } {
  const wide = width >= TWO_PANE_MIN_DP;
  const listWidth = Math.min(LIST_PANE_DP, Math.max(LIST_PANE_MIN_DP, width - 2 * PANE_PAD - PANE_GAP - CARD_PANE_MIN_DP));
  return { wide, listWidth };
}
