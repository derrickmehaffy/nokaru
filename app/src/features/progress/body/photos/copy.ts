/** Progress photos copy (P10 PR B, design §4). Plain words: no scores, targets or judgement. */
export const photoCopy = {
  entry: 'Progress photos',
  entryOn: 'Progress photos · {count}',
  setupTitle: 'Progress photos',
  setupLines: [
    'Photos stay only on this phone. They’re not backed up, so they’re lost if the phone is lost or reset.',
    'Nokaru deletes them when you sign out.',
    'They’re never uploaded or shown to Claude, and Nokaru removes location data from them.',
  ],
  turnOn: 'Turn on',
  notNow: 'Not now',
  title: 'Progress photos',
  empty: 'No photos yet. Take a front, side and back photo in the same light and spot each time.',
  take: 'Take photo',
  pick: 'Pick from gallery',
  compare: 'Compare',
  deleteOne: 'Delete photo',
  deleteAll: 'Delete all',
  deleteAllTitle: 'Delete all progress photos?',
  deleteAllBody: 'This deletes {count} {photos} from this phone. It can’t be undone.',
  cancel: 'Cancel',
  close: 'Close',
  turnOff: 'Turn off progress photos',
  turnOffNote: 'Turning off keeps the photos already on this phone. Delete all removes them.',
  deleteOneTitle: 'Delete this photo?',
  deleteOneBody: 'It’s deleted from this phone. It can’t be undone.',
  pose: { front: 'Front', side: 'Side', back: 'Back' },
  poseHint: {
    front: 'Stand facing the camera, arms relaxed a little away from your sides.',
    side: 'Turn to your right side, arms relaxed.',
    back: 'Turn your back to the camera, arms relaxed a little away from your sides.',
  },
  outline: 'Show last photo',
  flip: 'Switch camera',
  noFront: 'No front camera on this phone.',
  shutter: 'Take photo',
  saving: 'Saving…',
  saveFailed: 'Couldn’t save that photo · try again',
  noCamera: 'The camera isn’t available. You can pick a photo from your gallery instead.',
  denied: 'Nokaru needs the camera to take photos here. You can allow it in Android settings, or pick a photo from your gallery.',
  photoLabel: '{pose} photo, {date}',
  compareEmpty: 'Take at least two {pose} photos on different days to compare.',
  from: 'From',
  to: 'To',
  signOutWarning: 'Signing out deletes your {count} progress {photos} from this phone.',
  signOutAnyway: 'Sign out and delete them',
  removedNotice: 'You were signed out, so the progress photos on this phone were removed.',
  switchWarning: 'Either way, the {count} progress {photos} on this phone {are} deleted.',
} as const;

/** Fills `{name}`s; `{photos}` and `{are}` follow `count` (1 photo is, 2 photos are). */
export const pfmt = (s: string, vars: Record<string, string | number>) => {
  const all: Record<string, string | number> = { photos: vars.count === 1 ? 'photo' : 'photos', are: vars.count === 1 ? 'is' : 'are', ...vars };
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(all[k]));
};

/** "Nov 28, 2026" for a YYYY-MM-DD (the calendar day as stored, no timezone shift). */
export function dayText(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}
