/**
 * Food copy deck keys (docs/research/library/copy-deck-food.md) that other features reuse, verbatim.
 * Today's own strings are still inline in its components; this holds the keys the check-in deck
 * marks *(food deck)*, so they are written once and the check-in copy imports them.
 */
export const foodCopy = {
  // Gentle safety copy (never praise, never alarm)
  'safety.lowWeek':
    "Your logged intake has been low this week. If that's real, eating a bit more is safer and easier to keep up. If it's missed logs, no problem.",
  'safety.fast': "You're losing faster than needed. Eating about 200 more a day keeps it sustainable.",
  'safety.help':
    "If food has started to feel stressful or out of control, you're not alone. You can hide numbers or pause targets in Settings, and talk to your doctor.",
} as const;

export type FoodCopyKey = keyof typeof foodCopy;
