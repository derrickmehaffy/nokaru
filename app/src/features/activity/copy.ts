/** Ad-hoc workouts' copy (house plain style). */
import type { ActivityType } from './timer';

export const activityCopy = {
  start: 'Start a workout',
  startSub: 'Walk, run, ride and more',
  pick: 'What are you doing?',
  paused: 'paused',
  pausedLabel: 'Paused',
  pause: 'Pause',
  resume: 'Resume',
  holdToFinish: 'Hold to finish',
  releaseToFinish: 'Release to finish',
  waitingForStrap: 'Waiting for strap data',
  avgHr: (n: number) => `Avg ${n} bpm`,
  maxHr: (n: number) => `max ${n}`,
  kcal: (n: number) => `${n} kcal`,
  km: (n: number) => `${n.toFixed(2)} km`,
  mi: (n: number) => `${n.toFixed(2)} mi`,
  fromApp: (name: string) => `from ${name}`,
  holdA11y: 'Finish workout',
  holdHint: 'Press and hold to finish',
  notifBody: 'Tap to open your workout',
  moving: 'Moving time',
  summary: 'Workout done',
  feel: 'How did it feel?',
  feelEasy: 'Easy',
  feelOk: 'OK',
  feelHard: 'Hard',
  notes: 'Notes (optional)',
  save: 'Save',
  discard: 'Discard',
  discardTitle: 'Discard this workout?',
  discardBody: "It won't be saved.",
  cancel: 'Cancel',
  inProgress: 'Workout in progress',
  backToIt: 'Back to it',
  badDistance: 'Enter a distance up to 1,000 km, or leave it empty.',
  dayFull: "That's the most workouts one day can hold (50).",
  distanceMi: 'Distance in miles (optional)',
  distanceKm: 'Distance in km (optional)',
  // History, Today and Progress (design goal 7)
  rowKm: (n: number) => `${n.toFixed(2)} km`,
  rowMi: (n: number) => `${n.toFixed(2)} mi`,
  rowFrom: (name: string) => `from ${name}`,
  doneToday: (minutes: number, n: number) => `Today: ${n} workout${n === 1 ? '' : 's'} · ${minutes} min`,
} as const;

const NAMES: Record<ActivityType, string> = {
  walk: 'Walk',
  run: 'Run',
  ride: 'Ride',
  hike: 'Hike',
  elliptical: 'Elliptical',
  row: 'Row',
  swim: 'Swim',
  yoga: 'Yoga',
  other: 'Workout',
};
export const typeName = (t: ActivityType): string => NAMES[t];

/** Material Symbols names for the type tiles. */
export const TYPE_ICON: Record<ActivityType, string> = {
  walk: 'directions_walk',
  run: 'directions_run',
  ride: 'directions_bike',
  hike: 'hiking',
  elliptical: 'nordic_walking',
  row: 'rowing',
  swim: 'pool',
  yoga: 'self_improvement',
  other: 'exercise',
};
