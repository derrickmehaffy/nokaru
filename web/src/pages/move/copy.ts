/**
 * The Move area's words, reused from the app so the web and the phone say the same thing:
 * app/src/features/gym/copy.ts (keys kept as there), app/src/features/activity/effort.ts (effort).
 * Only what the web shows; a few web-only lines (keyboard help, the library page) are marked.
 */

export const copy = {
  'move.next.card': 'Next: Full body · Week {w}',
  'move.start': 'Start workout',
  'move.resume': 'Resume workout',
  'move.seePlan': 'See the plan',
  'lift.target': '{sets} {setsWord} · {lo}–{hi} reps · stop with {rir} left',
  'lift.firstTime.loaded': 'Pick a weight you could lift about 15 times',
  'lift.firstTime.bodyweight': 'Bodyweight · aim for {lo}–{hi}',
  'lift.firstTime.assisted': 'Pick enough help to do about 12',
  'lift.firstTime.band': 'Pick a band you could pull about 15 times',
  'lift.finish.confirm': '{n} {setsWord} left. End workout anyway?',
  'lift.variant.doneAs': 'Done as',
  'lift.setsCeiling': '{max} sets is the most for one lift.',
  'lift.set': 'Set {n}',
  'lift.warmupSet': 'Warm-up',
  'lift.finish': 'End workout',
  'lift.finish.no': 'Keep going',
  'lift.saveFailed': "Couldn't save. Your session is still here; check the numbers and try again.",
  'lift.swap.later': 'Do later',
  'lift.swap.skip': 'Skip',
  'lift.swap.none': 'Nothing else free here right now. Skip this one for today.',
  'lift.discard': 'Discard this session',
  'lift.discard.yes': 'Discard',
  'lift.howTo.collapsed': 'How to set up',
  'lift.more.swap': 'Swap',
  'lift.skip.row': '{machine} · not possible here',
  'lift.skip.today': '{machine} · Skipped today',
  'lift.row.later': 'later',
  'hint.addWeight': 'Next time: try {nextWeight}',
  'hint.repsTo15': 'Next time: same weight, aim for {top} reps',
  'hint.holdWeight': 'Next time: same weight, aim for 12 on every set',
  'hint.backOff': 'Next time: back to {prevWeight}. Build up again from there.',
  'hint.none': 'Next time: same weight, see how it feels',
  'hint.reduceAssist': 'Next time: {nextWeight} of help',
  'hint.unassisted': 'Next time: try it with no help',
  'hint.repsTo12': 'Next time: aim for {max} on every set',
  'hint.harder': 'Next time: make it a little harder',
  'lift.today.addWeight.to': 'Up to {weight}: {max} on every set',
  'lift.today.backOff': 'Down to {weight}: under {min} reps after the last increase',
  'lift.today.reduceAssist.to': 'Help down to {weight}: {max} on every set',
  'lift.today.noHint': 'Your plan doesn’t suggest a weight for this lift',
  'plan.today.same': 'Same as last time: {weight}',
  'rest.bar.title': 'Rest',
  'rest.bar.next': 'Next: {exercise}',
  'rest.notif.done': 'Rest done. Next: {exercise}',
  'warmup.title': 'Warm-up cardio',
  'warmup.body': '{min} min easy {machine}. Easy means you could chat in full sentences.',
  'finisher.title': 'Finisher',
  'finisher.body': '{min} min easy {machine}.',
  'cardio.fallback': 'brisk walk, marching or seated marching',
  'cardio.markDone': 'Mark done',
  'cardio.stop': 'Stop',
  'cardio.doneLabel': 'Done · {min} min',
  'summary.title': 'Session saved',
  'picker.title': 'Add a lift',
  'picker.search': 'Search lifts',
  'picker.group.here': 'At {gym}',
  'picker.group.notSetUp': 'Not set up at {gym}',
  'picker.group.notSetUp.sub': 'You can still pick these.',
  'picker.empty': 'No lift matches "{query}".',
  'picker.empty.sub': 'Try another word, or clear the filters.',
  'picker.gym.none': 'this gym',
  'picker.safeties.ask': '{lift} needs a rack whose safeties catch the bar.',
  'picker.safeties.instead': 'Instead, for the same movement:',
  'keep.ask': 'Keep {lift} in your next sessions?',
  'keep.today': 'Just today',
  'keep.keep': 'Keep it',
  'keep.kept': '{lift} will be in your next sessions.',
  'keep.full': "You're keeping 20 lifts, the most there can be. Remove one under Move › Lift library.",
  'lift.menu.stopAdding': 'Stop adding this',
  'lift.menu.stopAdding.done': "{lift} won't be added to your next sessions.",
  'lift.notSetUp': 'Not set up at {gym}',
  'lift.notSetUp.sub': 'Skipped today unless you do it anyway.',
  'lift.notSetUp.anyway': 'Do it anyway',
  'tierNote.barbell.title': 'Before your first {lift}',
  'tierNote.barbell.body': 'Start with the empty bar and add weight slowly. Skip it if it hurts. Machines build strength just as well.',
  'tierNote.barbell.breath': 'Breathe out as you push or pull.',
  'tierNote.barbell.add': 'Add it',
  'tierNote.barbell.other': 'Pick another',
  'lift.added.badge': 'Added',
  'lift.added.kept.badge': 'Kept',
  'effort.question': 'How hard was it overall?',
  'effort.hint': 'Optional. You can change it later.',
  'stop.summary': 'Stop and rest if you feel chest pain, dizziness or unusual breathlessness',
} as const;

export type CopyKey = keyof typeof copy;

/** A copy line with `{name}` placeholders filled. */
export function fmt(key: CopyKey, vars: Record<string, string | number> = {}): string {
  return copy[key].replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export const setsWord = (n: number) => (n === 1 ? 'set' : 'sets');

/** The four effort chips (app/src/features/activity/effort.ts EFFORT_CHIPS): anchors on the 0–10 scale. */
export const EFFORT_ANCHORS: Record<number, string> = { 3: 'Easy', 5: 'OK', 7: 'Hard', 9: 'Very hard' };

/** The skip reasons an added lift can carry (SkipReason in @nokaru/shared/schemas, less `sore`). */
export const SKIP_REASONS = [
  { value: 'equipment_busy', label: 'Busy right now' },
  { value: 'equipment_missing', label: 'Not at this gym' },
  { value: 'pain', label: 'It hurts' },
  { value: 'time', label: 'Out of time' },
  { value: 'energy', label: 'Low energy' },
  { value: 'other', label: 'Something else' },
] as const;
export type SkipReasonValue = (typeof SKIP_REASONS)[number]['value'];

/** Activity types (activity.md §1) as the web names them. */
export const ACTIVITY_LABEL: Record<string, string> = {
  walk: 'Walk',
  run: 'Run',
  ride: 'Ride',
  hike: 'Hike',
  elliptical: 'Elliptical',
  row: 'Row',
  swim: 'Swim',
  yoga: 'Yoga',
  other: 'Other workout',
};
