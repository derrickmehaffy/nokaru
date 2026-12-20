/** History copy. Days off and unlogged days are neutral states: never red, no judgement. */
export const historyCopy = {
  'day.tooOld': 'Days more than a year ago can be looked at, but not added to.',
  title: 'History',
  eyebrow: 'Progress',
  'summary.label': 'Last 7 days',
  'summary.caption': 'Last 7 days. Days off aren’t counted. Tap a day to add or fix something.',
  'tile.kcal': 'Avg kcal',
  'tile.protein': 'Protein days',
  'tile.steps': 'Avg steps',
  'day.eyebrow': 'Past day',
  'day.forgot': 'Forgot something on {day}?',
  'day.forgot.placeholder': 'What did you eat? e.g. "chili and cornbread"',
  'day.meals': 'Meals',
  'day.noMeals': 'Nothing logged on {day}.',
  'day.markOff': 'Mark {day} as a day off',
  'day.steps': 'Steps',
  'day.weighIn': 'Weigh-in',
  'day.water': 'Water',
  'day.weighIn.add': 'Add',
  'menu.weighIn': 'Log a weigh-in for {day}',
  'menu.anotherDay': 'Log for another day',
  'weighIn.title': 'Weigh-in for {day}',
  'weighIn.save': 'Save',
  'weighIn.invalid': 'Enter a weight like {example}.',
  'weighIn.saved': 'Weigh-in saved for {day}',
  'meal.added': 'Added to {day}',
  'meal.deleted': 'Meal deleted',
  'detail.empty': 'Pick a day',
  loadMore: 'Loading earlier days',
} as const;

export const hfmt = (key: keyof typeof historyCopy, vars: Record<string, string>): string =>
  historyCopy[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
