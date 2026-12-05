/** "Fill what's left today": the screen's words. New copy, for the PM. */
export const FILL_COPY = {
  entry: "Fill what's left today",
  title: "Fill what's left",
  pickHint: 'Pick up to 5. Nokaru sizes them to fit what’s left, protein first.',
  all: 'All',
  foods: 'My foods',
  usuals: 'Usuals',
  recipes: 'Recipes',
  search: 'Search',
  upTo: 'Up to 5 at a time.',
  none: 'Nothing here with numbers yet.',
  /** A search that matches none of what's here (UX review 1.7, polish). */
  noMatch: 'No match.',
  size: (n: number) => (n === 1 ? 'Size it' : `Size these ${n}`),
  noRoom: 'No room today',
  noProtein: 'No protein',
  proteinDone: "Protein's done for today",
  noProteinPicks: 'None of these has protein',
  over: (kcal: string) => `Over by ${kcal} kcal`,
  // Past its target, protein reads "66.5 g protein (40 left)" (QA 2's nit on #421)
  fills: (kcal: string, kcalLeft: string, p: string, pLeft: number) =>
    `Fills ${kcal} of ${kcalLeft} kcal · ${Number(p) > pLeft ? `${p} g protein (${pLeft} left)` : `${p} of ${pLeft} g protein`}`,
  fewer: (name: string) => `Fewer ${name}`,
  more: (name: string) => `More ${name}`,
  meal: 'Meal',
  logAll: 'Log all',
  /** The bar's control: it opens the sheet, it never logs (QA 2's UX audit). */
  logAllOpen: 'Log all…',
  logAllOpenLabel: 'Log all, choose the meal',
  sheetTitle: 'Log these',
  barFills: (kcal: string, kcalLeft: string) => `Fills ${kcal} of ${kcalLeft} kcal`,
  change: 'Change the picks',
  logged: 'Logged',
  done: 'Done',
  couldntLog: "Couldn't log that. Try again.",
} as const;
