/** Meal screen words for newer features. New user-facing copy: listed in the PR body for the PM. */

/** "About how much?" on a guessed item (docs/contracts/portion-questions.md). */
export const AMOUNT_COPY = {
  question: 'About how much?',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  type: "I'll type it",
  /** Spoken for a size button: the item comes first, so a list of rows stays clear. */
  a11y: (item: string, size: string) => `${item}, about how much: ${size}`,
  typeA11y: (item: string) => `${item}: type the amount`,
  /** Said once an answer is in: what changed, in plain words. */
  answered: (item: string, size: string) => `${item} set to ${size.toLowerCase()}`,
  /** Under a meal on Today, while some of its items are guesses. */
  toCheck: (n: number) => (n === 1 ? '1 item to check' : `${n} items to check`),
} as const;
