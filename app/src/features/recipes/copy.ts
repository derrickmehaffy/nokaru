/** Recipe page words for newer features. New user-facing copy: listed in the PR body for the PM. */

/** Logging a recipe from its page: the compact bar, then a sheet (QA 2's UX audit). */
export const LOG_COPY = {
  /** The bar's only control: it opens the sheet, it never logs. */
  open: 'Log this…',
  openLabel: 'Log this, choose the meal',
  sheetTitle: (title: string) => `Log ${title}`,
  servings: (n: string, one: boolean) => `${n} ${one ? 'serving' : 'servings'}`,
  made: 'I made this',
  added: (slot: string) => `Added to ${slot}`,
} as const;
