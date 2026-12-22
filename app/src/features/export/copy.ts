/**
 * "Export my data" (export.md §4; #953): what's in the file, what isn't, and each answer in plain
 * words. The name matches the contract and the privacy page (PM, 2026-12-19). PM sign-off on the PR.
 */
export const exportCopy = {
  title: 'Export my data',
  rowSub: 'A copy of everything you’ve logged',
  included:
    'Everything you’ve logged: meals, weights, water, steps, sleep, gym and workouts, your targets and settings, and what Claude changed. As spreadsheet (CSV) and JSON files in a zip.',
  // #1028, app copy, new for sign-off: what lives only on this phone joins the file, on this phone
  notIncluded: 'Kept only on this phone, and added here, never sent to Nokaru: recovery nights, Period dates and this phone’s settings.',
  progressPhotos: 'Include progress photos',
  progressPhotosSub: 'Only on this phone. Makes the file bigger.',
  phoneOnlyTitle: 'Nokaru export: kept only on this phone',
  phoneOnlySibling: 'What’s kept only on this phone came as a second file.',
  phoneOnlySkipped: 'Shared without what’s kept only on this phone. Try again to add it.',
  photos: 'Include meal photos',
  photosSub: 'Makes the file bigger.',
  caution: 'The file holds your health data. Share it with care.',
  go: 'Export',
  working: 'Making your file. This can take a minute.',
  offline: 'Needs a connection.',
  dialogTitle: 'Nokaru export',
  failed: 'The export didn’t finish. Try again.',
  inProgress: 'An export is already being made. Try again in a minute.',
  tooLarge: 'Your data is too large to export in one file.',
  tooLargePhotos: 'Your data is too large to export in one file. Try without meal photos.',
  rateLimitedOne: 'You can export again in about an hour.',
  rateLimited: 'You can export again in about {n} hours.',
  // #1039: a refused streamed export carries no wait time
  rateLimitedLater: 'You’ve made today’s exports. You can export again later.',
} as const;
