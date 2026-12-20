/** Recipes browsing words (option B, part A). New user-facing copy: listed in the PR body for the PM. */

export const BROWSE_COPY = {
  searchPlaceholder: 'Search recipes or ingredients',
  searchLabel: 'Search recipes',
  clearSearch: 'Clear search',

  filters: 'Filters',
  filtersLabel: (n: number) => (n > 0 ? `Filters, ${n} on` : 'Filters'),
  sheetTitle: 'Filter recipes',
  show: (n: number) => `Show ${n.toLocaleString('en-US')} ${n === 1 ? 'recipe' : 'recipes'}`,
  clear: 'Clear filters',

  count: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'recipe' : 'recipes'}`,
  sortLine: (name: string) => `Sort: ${name}`,
  sortLabel: (name: string) => `Sort, ${name}`,
  sortMenu: 'Sort recipes',

  meal: 'Meal',
  mealMenu: 'Choose meals',
  remove: (label: string) => `Remove ${label}`,
  removeQuoted: (label: string) => `Remove “${label}”`,

  noMatch: (labels: readonly string[]) => `No recipes match ${labels.join(' · ')}.`,

  more: 'More recipe actions',
  closeMenu: 'Close the menu',

  made: (n: number) => `Made ${n}×`,

  // Food you like (food-profile.md §5)
  matchesYou: 'Matches what you like',
  leftOut: (n: number) => `${n.toLocaleString('en-US')} left out by your food answers`,

  groups: {
    meal: 'Meal',
    time: 'Time',
    kcal: 'Calories per serving',
    protein: 'Protein per serving',
    highProtein: 'High protein',
    includes: 'Includes',
    leaveOut: 'Leave out',
    goodFor: 'Good for',
    mine: 'Mine',
    // recipe-equipment.md (#959): app copy, new for sign-off
    equipment: 'Equipment I have',
    keeps: 'Keeps',
    freezer: 'Freezer',
  },
  equipmentHint: 'Only recipes that need nothing else. Recipes we don’t know about yet are left out.',
  keepsHint: 'For cooking once and eating twice. Recipes we don’t know about yet are left out.',
  any: 'Any',
  highProteinHint: '8 g or more per 100 kcal',
  includesPlaceholder: 'Add an ingredient',
  leaveOutPlaceholder: 'Leave out an ingredient',
  add: 'Add',
  addIncludes: 'Add to includes',
  addLeaveOut: 'Add to leave out',
} as const;
