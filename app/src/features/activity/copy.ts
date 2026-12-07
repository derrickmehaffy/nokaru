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
  // A watch that writes only a total (#496): never passed off as active calories
  totalKcal: (n: number) => `${n} kcal total, includes resting`,
  km: (n: number) => `${n.toFixed(2)} km`,
  mi: (n: number) => `${n.toFixed(2)} mi`,
  fromApp: (name: string) => `from ${name}`,
  importTitle: 'Workouts from other apps',
  importSub: 'Brings in walks, runs and rides that Zepp, Samsung Health and other apps save to Health Connect. One that overlaps a workout you timed here fills in its numbers instead.',
  importHistoryTitle: 'Include older workouts',
  importHistorySub: 'Up to a year back. Health Connect asks to share your history.',
  importNeedsExercise: 'To import, allow Exercise for Nokaru in Health Connect.',
  importNeedsHistory: 'Older workouts need history access in Health Connect. The last 30 days still come in.',
  importNothingNew: 'Nothing new to bring in right now.',
  importDone: (created: number, merged: number) =>
    [created ? `Brought in ${created} workout${created === 1 ? '' : 's'}` : '', merged ? `filled in ${merged} of yours` : '']
      .filter(Boolean)
      .join(', ')
      .replace(/^./, (c) => c.toUpperCase()) + '.',
  holdA11y: 'Finish workout',
  holdHint: 'Press and hold to finish',
  notifBody: 'Tap to open your workout',
  // The one line before a system sheet (UX audit): why, then Continue or Not now
  readsWhy: 'Nokaru can add heart rate, calories and distance from Health Connect to your workouts.',
  notifWhy: 'Your workout timer can show on your lock screen while you move.',
  moving: 'Moving time',
  // A saved workout's summary (owner request 2026-12-07, new for sign-off): from Move's Recent
  // workouts and History's day, like a gym session's review
  summaryMoving: (min: number) => `${min} min moving`,
  summaryPaused: (min: number) => `paused ${min} min`,
  summaryNote: 'Note',
  summaryMissing: "This workout isn't on this phone.",
  summaryOpenHint: "Open this workout's summary",
  feltEasy: 'Felt easy',
  feltOk: 'Felt OK',
  feltHard: 'Felt hard',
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
  // GPS distance (1.6, design 2026-12-01-gps-distance)
  gpsSwitch: 'Track distance with GPS',
  gpsSwitchSub: 'Uses your location only during this workout.',
  startWorkout: (type: string) => `Start ${type.toLowerCase()}`,
  back: 'Back',
  gpsDisclosureTitle: 'Track distance with GPS',
  // The disclosure comes before any system prompt (Security §4)
  gpsDisclosure: [
    'Nokaru uses your location only during this workout to measure distance.',
    'Locations stay on this phone and are deleted when the workout is saved, discarded or stopped. Only the total distance is kept.',
    'Location stops when you pause, finish or leave the workout.',
  ],
  gpsContinue: 'Continue',
  gpsNotNow: 'Not now',
  gpsDenied: 'Location is off for Nokaru, so distance is not tracked.',
  gpsOpenSettings: 'Open app settings',
  gpsFinding: 'GPS: finding you…',
  gpsWeak: 'Weak GPS',
  gpsRough: 'Rough distance (approximate location)',
  gpsOff: 'GPS stopped. It starts again when you resume.',
  distance: 'Distance',
  pace: 'Pace',
  speed: 'Speed',
  sourceGps: 'from GPS',
  sourceHealthConnect: 'from Health Connect',
  // History, Today and Progress (design goal 7)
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
