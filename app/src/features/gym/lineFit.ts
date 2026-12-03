/**
 * Whether a line fits one line of the room it has, by its measured width or, until measured, an
 * estimate. Shared by the Today card's line 3 (fitLine) and the gym card's "Last time" (lastLineFit).
 */

/**
 * About how wide a Label character is, in dp at 1× text (Inter 13; COVER's estimate). Only the
 * first frame's guess: a line is fitted by measuring its candidates once they are laid out.
 */
export const LABEL_CHAR_DP = 6.2;
/** A hidden measuring row's width: wider than any line, so each candidate lays out uncut. */
export const MEASURE_WIDTH = 4000;

/**
 * Whether `line` fits `roomDp` on one line. `measured` gives a candidate's laid-out width (dp, at
 * the current text size); the estimate is used until every one of `candidates` is measured, so one
 * frame never mixes a measured width with a guessed one.
 */
export function fitsWhole(
  line: string,
  candidates: readonly string[],
  roomDp: number,
  fontScale = 1,
  measured?: (line: string) => number | undefined,
): boolean {
  const widths = measured ? candidates.map(measured) : [];
  const exact = measured !== undefined && widths.every((w) => w !== undefined);
  const width = exact ? (measured!(line) as number) : line.length * LABEL_CHAR_DP * fontScale;
  return width <= roomDp;
}
