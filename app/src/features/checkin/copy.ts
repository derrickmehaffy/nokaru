/**
 * Every check-in, target, steps, milestone, if-then and medication-mode string, keyed by the ids
 * of docs/research/library/copy-deck-checkin.md, verbatim. `{n}` marks a variable; fill it with
 * cfmt().
 *
 * - Keys the deck marks *(food deck)* (`safety.fast`, `safety.lowWeek`, `safety.help`) come from
 *   the food copy (features/today/copy.ts) and are not written twice.
 * - Where the deck lists sibling keys as "a / .b / .c", each label is its own key.
 * - Keys marked "added" are not in the deck: action labels the deck shows only in its Actions
 *   column, and the area examples of A31. They are listed in the PR's decisions.
 * - `ifthen.dropped` has no copy (the plan just leaves the list), so it has no key.
 */
import { foodCopy } from '@/features/today/copy';

export const checkinCopy = {
  // Banner (Monday, Today)
  'checkin.banner': 'Your week in review is ready',
  'checkin.banner.safety': 'Your week in review · one thing to look at first',
  'checkin.later': 'Later',
  // added (K5): the sheet's closing action, and the line when an accepted change can't be saved
  // (PM ruling: the online profile write; the offer stays open)
  'checkin.done': 'Done',
  'checkin.saveFailed': "Couldn't save the change. Try again when you're online.",
  // added (follow-up 3; PM wording on #95): an accepted change kept on the phone until the server
  // has it (the offline profile patch). Covers offline and the server being down.
  'checkin.savePending': "Saved on this phone. It'll be sent when Nokaru can reach the server.",

  // Hero and stats
  'checkin.title': 'Week {n}',
  'checkin.hero.down': 'Trend down {w} this week',
  'checkin.hero.up': 'Trend up {w} this week',
  'checkin.hero.same': 'Trend about the same this week',
  'checkin.hero.sub': '{w} since you started',
  'checkin.stat.kcal': '{n} kcal a day on average',
  'checkin.stat.protein': '{n} of {m} protein days',
  'checkin.stat.steps': '{n} steps a day on average',
  // Water (owner request): device-local, shown only in a week with some water logged
  'checkin.stat.water': '{amount} of water a day on average',
  'checkin.stat.active': '{n} of 150 active minutes',
  'checkin.stat.strength': 'Strength {n} of 3 · bonus {b}',
  'checkin.stat.logged': '{n} of 7 days logged',
  // E5 (estimate-accuracy.md, Research #528), approved by the PM 2026-12-18
  'checkin.stat.logged.info': 'Logging most meals, even roughly, matters more than exact numbers.',
  // Sleep (P7 PR 2, design 2026-12-02-sleep-app §4): worked out on the device, never stored in stats.
  // Plain numbers only: no score, colour, target or "debt" (Brief 2 §7; a copy test pins it)
  'checkin.sleep.title': 'Sleep',
  'checkin.sleep.line': 'This week: avg {time} {kind} · {n} of 7 nights recorded',
  'checkin.sleep.bedtime': 'bedtime within ±45 min on {n} nights',
  'checkin.sleep.asleep': 'asleep',
  'checkin.sleep.inBed': 'in bed',
  'checkin.sleep.spark': 'Sleep each night this week: {nights}',
  'checkin.sleep.sparkNight': '{day} {time}',
  'checkin.sleep.sparkNone': '{day} not recorded',
  'checkin.sleep.about': 'About these numbers',
  'checkin.sleep.info': "Sleep times come from {app} via Health Connect and are your device's estimate. When a night has no sleep stages, the time shown is time in bed. Many adults aim for 7 hours or more. Many people find a regular bedtime helps them feel rested. Needs vary.",
  'checkin.sleep.yourWatch': 'your watch',
  // Bedtime (review-share-sleep-media.md §3, option B): the user's own pattern and an optional aim they set
  'checkin.sleep.usual': 'Usual bedtime this week: around {time}',
  'checkin.sleep.aimed': 'You aimed for {time} · within {window} min on {n} nights',
  'checkin.sleep.aimedOne': 'You aimed for {time} · within {window} min on 1 night',
  // No night near it: the aim alone, never "0 nights" or "missed"
  'checkin.sleep.aimedOnly': 'You aimed for {time}',
  'checkin.sleep.setBedtime': 'Set a bedtime',
  'checkin.sleep.changeBedtime': 'Change bedtime',
  'checkin.sleep.removeBedtime': 'Remove bedtime',
  'checkin.sleep.bedtimeSheet': 'Bedtime you’re aiming for',
  // Body (P10, design 2026-12-02-p10-body-tracking §2): only for a 4-week waist change of 2 cm or
  // more, worked out on the device, never stored in stats. Neutral both ways; no target or verdict
  'checkin.body.down': 'Waist: {value}, down {change} over 4 weeks',
  'checkin.body.up': 'Waist: {value}, up {change} over 4 weeks',
  // Inside the check-in (the reminder budget): never their own notification, off until turned on
  'checkin.nudge.waist': 'Measure your waist this week? Same way, same time of day as before.',
  'checkin.nudge.waist.go': 'Measure',
  'checkin.nudge.photos': 'A progress photo this month? Same spot and light as last time.',
  'checkin.nudge.photos.go': 'Take one',
  'checkin.stat.noData': 'Nothing logged for this yet',
  // Spoken only (TalkBack): a stat with no data says which stat it is; the visible line stays noData
  'checkin.stat.noData.spoken': '{name}: nothing logged yet',
  'checkin.stat.name.kcal': 'Average calories',
  'checkin.stat.name.protein': 'Protein days',
  'checkin.stat.name.steps': 'Average steps',
  'checkin.stat.name.water': 'Average water',
  'checkin.stat.name.active': 'Active minutes',
  'checkin.stat.name.strength': 'Strength sessions',
  'checkin.stat.name.logged': 'Days logged',
  'checkin.rate.tooEarly': 'Your weekly rate shows from week 4, once the early water weight has settled.',
  'checkin.rate.notEnough': 'Weigh in 4 or more days a week to see your rate. Any time of day works; mornings are steadiest.',
  // App copy, new for sign-off: after a gap (coming-back.md C1), in place of rate.notEnough
  'checkin.rate.rebuilding': 'Your weekly picture rebuilds over the next 2–3 weeks as you weigh in and log. Nothing changes until then.',
  'checkin.rate.breaks': 'Weight often goes up a little during breaks; that’s normal and usually settles.',
  'checkin.rate.value': 'About {pct}% a week ({w} a week) over the last 3 weeks',

  // Safety (always first; also a Today banner)
  'safety.fast': foodCopy['safety.fast'],
  'safety.fast.accepted': 'Target is now {n} kcal.',
  'safety.fast.med': 'Fast loss is common on these medicines. Check your pace with your prescriber.',
  'safety.doctor':
    "At this pace, it's worth talking to your doctor. Losing this fast for weeks can raise the risk of gallstones.",
  'safety.doctor.med': "At this pace, it's worth talking to your prescriber about how it's going.",
  'safety.lowWeek': foodCopy['safety.lowWeek'],
  'safety.lowIntake.doctor': "It's been low for two weeks. If that's what you're eating, please check in with your doctor.",
  'safety.help': foodCopy['safety.help'],
  // added: the safety cards' actions (the deck's Actions column)
  'safety.fast.accept': 'Accept',
  'safety.fast.notNow': 'Not now',
  'safety.fast.undo': 'Undo',
  'safety.ok': 'OK',

  // Adaptive offer (from week 4)
  'offer.slow': 'Your trend has been about flat for 3 weeks. Want a small change?',
  'offer.slow.kcal': 'Eat {delta} less a day ({n} kcal)',
  'offer.slow.kcal.floor': 'Lower to {n} kcal, the lowest Nokaru sets',
  'offer.slow.steps': 'Add {delta} steps a day (target {n})',
  // Research #522 O2 (PM): honest about the size of the effect (health copy #491)
  'offer.slow.steps.note': 'More steps help your health and add a little to your loss. Eating less moves your weight more.',
  'offer.slow.med.note': 'Calorie changes are off while medication mode is on.',
  'offer.accept': 'Accept',
  'offer.decline': 'No thanks',
  'offer.later': 'Ask me next week',
  // Deliberate deck deviation (PM, 2026-11-29): "4 weeks", matching shared A14 (the window must
  // start after the change); the deck still says 3 until research updates it.
  'offer.accepted.kcal': 'Target is now {n} kcal. Nokaru checks again in 4 weeks.',
  'offer.accepted.steps': 'Steps target is now {n}. Nokaru checks again in 4 weeks.',
  'offer.declined': 'No change. Nokaru will check again in 2 weeks.',
  'offer.onTrack': 'Your pace is in the steady range. No change needed.',
  // Research #525 A1 (health copy #491): no cut or extra steps is suggested at or below the goal
  'offer.atGoal': 'Your trend is at your goal weight or below it, so Nokaru isn’t suggesting any change to eating or steps.',

  // Maintenance mode (maintenance.md §3, §5; #958). No loss-rate wording, and never a promise of a
  // quick effect: a calorie step "may take a few weeks to show" (Research)
  'offer.maintain': "Your trend has been at your goal for two weeks. Want to switch to keeping your weight steady?",
  'offer.maintain.option': 'Keep my weight steady ({n} kcal a day)',
  'offer.maintain.note': 'Nokaru stops aiming for a loss and helps you hold your weight where it is now.',
  'offer.declined.maintain': 'No change. Nokaru will ask again in 2 weeks.',
  'offer.accepted.maintain': 'Keeping your weight steady. Target is now {n} kcal.',
  'offer.steady': 'Your trend has been outside your steady range for two weeks. Want a small change?',
  'offer.steady.kcalUp': 'Eat {delta} more a day ({n} kcal)',
  'offer.steady.restart': 'Go back to losing weight ({n} kcal a day)',
  'offer.steady.note': 'A small change like this may take a few weeks to show in your trend.',
  'offer.accepted.kcal.steady': 'Target is now {n} kcal. It may take a few weeks to show. Nokaru checks again in 4 weeks.',
  'offer.accepted.restart': 'Back to losing weight. Target is now {n} kcal. Nokaru checks again in 4 weeks.',
  'offer.steady.inBand': 'Your trend is in your steady range. No change needed.',
  'checkin.steady.band': 'Steady range {low}–{high}',
  // #1049: the eating-disorder setting held back the week's offer. Calm, and no "eat less" anywhere
  'offer.edSafe': 'Nokaru isn’t suggesting any change this week.',
  // App copy, new for sign-off (pauses.md §3a, PM 2026-12-20): a planned break in the last 3 weeks
  'offer.paused': 'No change suggested yet: your break is still in the last three weeks.',

  // Targets: manual edit
  'target.clamped': '{n} kcal is the lowest Nokaru sets for this formula basis. Saved as {n}.',
  'target.saved': 'Target saved: {n} kcal.',

  // Steps target
  'steps.baseline': 'Building your baseline · day {n} of 14',
  'steps.baseline.set': 'Your steps target starts at {n}, your own average.',
  'steps.baseline.short': 'Not enough step data yet. Nokaru will set your target next week.',
  'steps.raise': "You've been meeting {old} steps, so your target is now {n}.",
  'steps.raise.undo': 'Keep {old}',
  'steps.raise.undone': "Kept at {old}. Nokaru won't raise it for 2 weeks.",
  // The user's ceiling (Research #522 S3): 8,000 unless they chose another in Settings
  'steps.raise.cap': "You're at {n} or more a day, your step ceiling. The target stays here.",
  'steps.stepBack': 'Steps have been well under {old} for 2 weeks. Set the target to {n}?',
  'steps.stepBack.done': 'Steps target is now {n}.',
  // added: the step-back offer's actions (the deck's Actions column)
  'steps.stepBack.set': 'Set to {n}',
  'steps.stepBack.keep': 'Keep {old}',

  // Milestones (Progress)
  'milestone.next': 'Next: {w}',
  'milestone.reached': '{w} reached.',
  'milestone.best': 'Best so far: {w}',
  'milestone.fivePct': "5% of your starting weight. That's a meaningful change for health.",
  'milestone.goal': 'Goal reached: {w}.',
  'milestone.goalRange': 'At this pace, around {range}',

  // If-then plans
  'ifthen.title': 'One small plan for this week',
  'ifthen.example': "After {cue}, I'll {action}.",
  'ifthen.cue.edit': 'Change "{cue}"',
  'ifthen.try': 'Try it',
  'ifthen.another': 'Another',
  'ifthen.skip': 'Skip',
  'ifthen.added': 'Added. Nokaru will ask next week how it went.',
  'ifthen.stick.q': 'Did "{plan}" stick?',
  'ifthen.stick.yes': 'Yes',
  'ifthen.stick.no': 'Not really',
  'ifthen.stick.yes.done': 'Keeping it.',
  'ifthen.barrier': 'Want a backup? "If {obstacle} gets in the way, I\'ll {action}."',
  'ifthen.barrier.another': 'Or try a different plan',
  // added (K5): the barrier version's starting obstacle (editable like the cue, `ifthen.cue.edit`)
  'ifthen.barrier.obstacle': 'a busy day',
  'ifthen.habit': '"{plan}" has been part of your week for 8 weeks. It\'s yours now.',
  'ifthen.full': "You have 3 plans going. That's plenty for now.",
  'ifthen.remove': 'Remove plan',
  'ifthen.removed': 'Removed.',
  // added (CP): the plan list, the plan menu's label, and Remove's confirm
  'ifthen.plans': 'Your plans',
  'ifthen.menu': 'Plan options for "{plan}"',
  'ifthen.remove.confirm': 'Remove "{plan}"? Nokaru won\'t ask about it again.',
  'ifthen.remove.yes': 'Remove',
  'ifthen.remove.keep': 'Keep it',
  // added: the area-specific suggestion examples (A31)
  'ifthen.example.logging': "After I sit down to eat, I'll type what's on the plate.",
  'ifthen.example.protein': "After my gym session, I'll have a shake.",
  'ifthen.example.steps': "After lunch, I'll walk for 10 minutes.",
  'ifthen.example.workouts': "After work on gym days, I'll go straight to the gym.",

  // Medication mode (Settings, phase 3)
  'med.title': 'Weight-loss medication',
  'med.help':
    'Turn this on if you take a GLP-1 or another weight-loss medicine. Nokaru keeps your floors, protein and gym plan, and stops suggesting eating less.',
  'med.startDate': 'Started on',
  'med.on.note': 'Protein and strength training help keep muscle while you lose weight.',
  'med.off.note': 'Weight often returns after stopping. Keep logging and lifting, and the app will help you hold steady.',
} as const;

export type CheckinCopyKey = keyof typeof checkinCopy;

/** Fill `{name}` placeholders; an unknown one is left as it is. */
export function cfmt(key: CheckinCopyKey, vars: Record<string, string | number> = {}): string {
  return checkinCopy[key].replace(/\{([^}]+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}
