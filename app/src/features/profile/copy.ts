/** Settings › Profile words. New user-facing copy: listed in the PR body for the PM. */
export const PROFILE_COPY = {
  title: 'Profile',
  /** The Settings name card's spoken hint. */
  openHint: 'Opens your profile',
  units: 'Units',
  aboutYou: 'About you',
  height: 'Height',
  heightTitle: 'Your height',
  birthDate: 'Birth date',
  usualDay: 'Your usual day',
  usualDayNote: 'This doesn’t change your calorie target.',
  weight: 'Weight',
  current: 'Current weight',
  currentSub: 'Log a weigh-in on Progress',
  currentNone: 'No weigh-ins yet',
  goal: 'Goal weight',
  goalTitle: 'Your goal weight',
  start: 'Starting weight',
  startSub: 'From setup. Progress counts from here.',
  save: 'Save',
  cancel: 'Cancel',
  /** Under the fields the calorie target is computed from. */
  autoNote: 'Your daily targets follow these.',
  manualNote: 'Your calorie target is set by hand in Daily targets. Protein follows your goal weight unless it’s set by hand too.',
  heightError: (range: string) => `Enter a height between ${range}.`,
  goalError: 'Enter a weight between 20 and 400 kg (44 and 881 lb).',
  saved: 'Saved',
  pending: 'Saved on this phone. It syncs when you’re online.',
  invalid: "Couldn't save that. Check it and try again.",
  failed: "Couldn't save that. Try again.",
  // Maintenance mode (maintenance.md §5, #958): never a promise of a quick effect
  goalSection: 'Your goal',
  goalLose: 'Lose weight',
  goalLoseSub: 'A moderate deficit, tuned to your trend.',
  goalSteady: 'Keep my weight steady',
  goalSteadySub: 'No deficit. Nokaru helps you hold your weight where it is.',
  toSteadyTitle: 'Keep your weight steady?',
  toSteadyMessage: (centre: string) =>
    `Nokaru stops aiming for a loss and keeps your trend around ${centre}. Your calorie target moves up to about what a typical day uses.`,
  toSteadyMessageManual: (centre: string) =>
    `Nokaru stops aiming for a loss and keeps your trend around ${centre}. Your calorie target is set by hand, so it stays as it is.`,
  toSteadyConfirm: 'Keep it steady',
  // Worded for someone who started on steady too, and it asks for the goal: steady's goal weight is
  // the current weight, a deficit with nothing to lose (QA 2 on #1066)
  toLoseTitle: 'Aim to lose weight?',
  toLoseMessage: "Nokaru aims for a moderate loss. Enter the weight you'd like to reach.",
  toLoseBelow: (now: string) => `Enter a goal below your current weight (${now}).`,
  toLoseConfirm: 'Lose weight',
  keepAsIs: 'Not now',
  steadyAround: 'Steady around',
  steadyAroundSub: 'Your trend when you chose to keep it steady.',
  raised: (kcal: string) => `Your calorie target went up to ${kcal} kcal, the lowest for this basis.`,
} as const;
