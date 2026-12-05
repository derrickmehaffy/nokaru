/** Foods words for newer features. New user-facing copy: listed in the PR body for the PM. */

/**
 * Settings › Food › "Hide food suggestions" (the eating-disorder setting, profile.md;
 * food-ideas.md Q2). Neutral on purpose: it names no condition and gives no reason (health-copy.md
 * §2), and it says logging is unchanged.
 */
export const FOOD_IDEAS_COPY = {
  title: 'Hide food suggestions',
  sub: 'Taste questions, lighter-order ideas and meal-timing lines',
  on: 'On',
  off: 'Off',
  /** Said once the change is in. */
  onNote: "Food suggestions are hidden. Logging works the same, and you can turn this off at any time.",
  offNote: 'Food suggestions can show again.',
} as const;
