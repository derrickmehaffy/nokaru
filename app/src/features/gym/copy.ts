/**
 * Every user-facing gym string, keyed by the i18n ids of the gym copy deck
 * (docs/research/library/copy-deck-gym.md). `{name}` marks a variable; fill
 * it with fmt(). Keys marked "added" are not in the deck yet.
 */
export const copy = {
  // Readiness
  'ready.title': 'Quick readiness check',
  'ready.body': 'Seven yes/no questions from the official PAR-Q+. About 2 minutes.',
  'ready.open': 'Open PAR-Q+ (eparmedx.com)',
  'ready.allNo': 'All no',
  'ready.anyYes': 'I answered yes to something',
  'ready.yes.ask': 'Which one was it?',
  'ready.tier.hold': 'Chest pain, or fainting or dizziness with exercise',
  'ready.tier.hold.msg':
    'Please check with a doctor before starting the gym plan. Walking and the rest of the app work now.',
  'ready.tier.refer': 'A health condition or medication',
  'ready.tier.refer.msg':
    'Worth a quick check with your doctor or an exercise professional. You can start with walking meanwhile.',
  'ready.tier.caution': 'A bone or joint problem',
  'ready.tier.caution.msg':
    'Start light, skip any exercise that hurts, and mention it at your next check-up.',
  // added: explicit clearance for the hold and refer tiers
  'ready.cleared': "I've been cleared to exercise",
  'ready.cleared.confirm': 'Confirm: a doctor or exercise professional cleared me',
  'ready.continue': 'Continue',
  'ready.back': 'Back',
  'ready.redo': 'Readiness check',

  // Gym day header
  'gym.header': 'Session {n} · Week {w}',
  'gym.header.sub': 'Full body · ~{min} min · 6 machines',
  'gym.header.week1': 'Session {n} · Week 1 · Easy start',

  // Warm-up
  'warmup.title': 'Warm-up',
  'warmup.body': '5 min easy bike. Easy means you could chat in full sentences.',
  'warmup.start': 'Start 5:00',
  'warmup.sets': 'Then one light set (about half weight) before leg press and seated row.',

  // Strength logger
  'lift.target': '{sets} sets · 10–12 reps · stop with {rir} left',
  'lift.target.week1': '1–2 sets · 10–12 reps · stop with 3–4 left',
  'lift.firstTime': 'First time: pick a weight you could lift about 15 times',
  'lift.warmup': 'Light warm-up set first, about half weight',
  'lift.optional3rd': '3rd set (optional)',
  'lift.last': 'Last time: {weight} × {reps}',
  'lift.finish.confirm': '{n} sets left. Finish anyway?',
  // added
  'lift.optional2nd': '2nd set (optional)',
  'lift.set': 'Set {n}',
  'lift.warmupSet': 'Warm-up set',
  'lift.weight': 'Weight · {unit}',
  'lift.reps': 'Reps',
  'lift.done': 'Done',
  'lift.notDone': 'Not done',
  'lift.finish': 'Finish and save',
  'lift.finish.yes': 'Finish',
  'lift.finish.no': 'Keep going',
  'lift.saveFailed': "Couldn't save. Your session is still here; check the numbers and try again.",
  'lift.discard': 'Discard this session',
  'lift.discard.confirm': 'Discard this session? Nothing is saved.',
  'lift.discard.yes': 'Discard',

  // Progression hints
  'hint.addWeight': 'Next time: try {nextWeight}',

  // Rest timer
  'rest.title': 'Rest',
  'rest.skip': 'Skip rest (long-press)',
  'rest.add': '+30 s',
  'rest.notif': 'Rest · {m:ss} left',
  'rest.notif.done': 'Rest done. Next: {exercise}',
  // added
  'rest.notif.title': 'Rest done',
  'rest.notif.next': 'Next: {exercise}',

  // Cardio
  'cardio.finisher': 'Finisher · easy bike or elliptical · 10:00',
  'cardio.talk.easy': 'Easy: you could chat in full sentences',
  'cardio.talk.moderate': 'Moderate: you can talk, but not sing',
  // added
  'cardio.start': 'Start {m:ss}',
  'cardio.stop': 'Stop',
  'cardio.markDone': 'Mark done',
  'finisher.short': 'Finisher',
  'cardio.doneLabel': 'Done · {min} min',

  // Stop signs
  'stop.title': 'Stop signs',
  'stop.cardiac':
    'Stop for chest pain, pressure or tightness; feeling faint or dizzy; a racing or irregular heartbeat; or unusual breathlessness. See a doctor before your next session.',
  'stop.emergency':
    "Chest pain that doesn't settle within a few minutes of rest: call emergency services.",
  'stop.rhabdo':
    "Get care today for cola- or tea-coloured urine, or severe muscle pain, swelling or weakness after a session, or pain that keeps getting worse after 2–3 days. Skip workouts until you've been seen.",
  'stop.joint': 'Joint pain lasting more than a week: see a doctor.',
  'stop.statin':
    "On a statin? Normal soreness is on both sides, in the muscles you trained, and fades in 1–3 days. Call your doctor about muscle pain that isn't from a workout, is one-sided or spreads, or new weakness.",
  'stop.soreness': "Some soreness for 1–3 days early on is normal. Sharp pain isn't.",
  // added
  'stop.close': 'Close',
  'stop.before': 'Before your first session, read the stop signs.',

  // Summary
  'summary.title': 'Session saved',
  'summary.stats': '{min} min · {sets} sets',
  'summary.saved.offline': "Saved on your phone. It'll sync when you're back online.",
  // added
  'summary.done': 'Done',

  // Move tab
  'move.empty.noPlan':
    'Start the beginner gym plan: 3 sessions a week, about 45–50 min, machines only.',
  'move.empty.noPlan.cta': 'Start with a quick readiness check',
  'move.empty.held':
    "The gym plan is on hold until you've checked with a doctor. Walks and steps still count.",
  'move.sessions.empty': 'Your sessions and walks show up here.',
  // added
  'move.next.card': 'Next: Session {n} · Week {w} · Full body',
  'move.start': 'Start',
  'move.resume': 'Resume session {n}',
  'move.recent': 'Recent sessions',
  'move.recent.row': 'Session {n} · {date} · {sets} sets',

  // Resume
  'resume.welcomeBack': 'Welcome back. Same weights as last time is a good start.',
} as const;

export type CopyKey = keyof typeof copy;

/** Fill `{name}` placeholders. */
export function fmt(key: CopyKey, vars: Record<string, string | number> = {}): string {
  return copy[key].replace(/\{([^}]+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** Library stopSigns ids → copy deck keys, in display order. */
export const stopSignKeys: Record<string, CopyKey[]> = {
  'stop.cardiac': ['stop.cardiac', 'stop.emergency'],
  'care.rhabdo': ['stop.rhabdo'],
  'see.joint': ['stop.joint'],
  'note.statin': ['stop.statin'],
};
