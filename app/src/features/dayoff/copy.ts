/**
 * Day off copy. Spec §8.6: a day off is a neutral state; the app says nothing about it beyond
 * the fact. Never red, never judgement.
 */
export const dayOffCopy = {
  'menu.label': 'Day menu',
  'menu.mark': 'Mark as day off',
  'menu.unmark': 'Not a day off',
  'menu.hint': 'A day off drops out of your averages. You can undo it.',
  'menu.hint.off': 'Counts in your averages again.',
  'line.text': 'Day off · not counted',
  'line.undo': 'Undo',
  'line.undo.spoken': 'Undo the day off',
  'toast.marked': 'Marked as a day off',
  'toast.unmarked': 'Day off removed',
} as const;
