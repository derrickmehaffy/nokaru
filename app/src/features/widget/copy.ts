/**
 * The quick-log widget's words (spec 2026-12-02-widgets-design.md §2). Labels are short enough for
 * a 72 dp cover cell; each action's content description says what it does and where.
 * PM-approved (2026-12-01, follow-up to #395): change any of these with the PM first.
 */
export const widgetCopy = {
  /** Shown in the launcher's widget list. */
  'widget.label': 'Nokaru: quick log',
  'widget.description': 'Log a meal, weigh in, add water or start a workout.',

  'action.meal': 'Log meal',
  'action.meal.a11y': 'Log a meal in Nokaru',
  'action.weight': 'Weigh in',
  'action.weight.a11y': 'Log your weight in Nokaru',
  'action.water': '+ Water',
  'action.water.a11y': 'Add water in Nokaru',
  'action.start': 'Start workout',
  'action.start.a11y': 'Start a workout in Nokaru',

  /** Signed out, or signed in without a profile yet. */
  'signedOut.text': 'Open Nokaru to get started',
  'signedOut.a11y': 'Open Nokaru to get started',
} as const;

export type WidgetCopyKey = keyof typeof widgetCopy;
