/**
 * The "left today" widget's words (#951). Calm and neutral: never "over", never a negative number;
 * a met target is "done for today" (PM, 2026-12-19). PM sign-off on the PR.
 */
export const leftCopy = {
  'widget.label': 'Nokaru: left today',
  'widget.description': 'Protein or calories left today. You pick one when you place it.',
  protein: 'Protein',
  kcal: 'Calories',
  proteinLeft: 'protein left',
  kcalLeft: 'kcal left',
  done: 'done for today',
  tap: 'Opens Nokaru',
  open: 'Open Nokaru',
  // The configuration screen, shown when the widget is placed
  'config.title': 'What should this widget show?',
  'config.note': 'The cover screen can be seen by people nearby. You can change this later by long-pressing the widget.',
  'config.protein': 'Protein left',
  'config.kcal': 'Calories left',
  'config.cancel': 'Cancel',
  'config.off': 'This widget is off while food numbers are hidden in Settings.',
} as const;
