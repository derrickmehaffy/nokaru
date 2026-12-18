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

/** Recent meals in Today's meal box: one tap logs one again (the owner's UX fixes, item 1). */
export const RECENT_COPY = {
  label: 'Recent',
  /** Spoken for a chip: what a tap does, then the meal. */
  a11y: (description: string, kcal: string | null) => `Log again: ${description}${kcal ? `, ${kcal} kcal` : ''}`,
} as const;

/** A row whose numbers came from the user's own earlier ones (docs/contracts/food-memory.md). App copy, new for sign-off. */
export const MEMORY_COPY = {
  /** Under the row: where the numbers came from. `day` is "Dec 12"; My foods has no date. */
  line: (from: string, day: string) => (from === 'food' ? 'Using your numbers from My foods' : `Using your numbers from ${day}`),
  use: 'Use estimate',
  /** Spoken for the button: the item first, then what the estimate is. */
  takeA11y: (item: string, kcal: number) => `${item}: use the estimate, ${kcal} kcal, instead of your numbers`,
  /** Said once it's in. */
  used: (item: string) => `${item} uses the estimate now`,
  /** Under a meal on Today, while some of its items use the user's numbers. */
  onToday: (n: number) => (n === 1 ? '1 item uses your numbers' : `${n} items use your numbers`),
} as const;
