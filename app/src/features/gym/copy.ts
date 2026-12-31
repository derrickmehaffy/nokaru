/**
 * Every user-facing gym string, keyed by the i18n ids of the gym copy deck
 * (docs/research/library/copy-deck-gym.md). `{name}` marks a variable; fill
 * it with fmt(). Keys marked "added" are not in the deck yet.
 */
export const copy = {
  // Quick readiness check: verbatim from docs/research/library/parq-in-app.md,
  // "Option C: final text". Our own questions; never PAR-Q+ wording.
  'ready.title': "Quick readiness check",
  'ready.intro': "Five quick questions before your first gym session. It takes under a minute and isn't a medical exam.",
  'ready.yes': "Yes",
  'ready.no': "No",
  'ready.q.symptoms': "In the past few months, has being active ever brought on chest discomfort or tightness, breathlessness that felt out of proportion, dizziness or a near-faint, or a pounding or fluttering heartbeat?",
  'ready.q.disease': "Has a doctor ever told you that you have heart disease, diabetes (type 1 or 2) or kidney disease?",
  'ready.q.active': "Over the past 3 months, have you exercised on purpose at least 3 days a week, for 30 minutes or more, at a moderate effort or harder?",
  'ready.q.joint': "Are you nursing an injury right now, or a sore joint, back or muscle that flares up when you move?",
  'ready.q.other': "Has a doctor asked you to limit exercise, are you pregnant, or is there another health reason you're unsure about starting?",
  'ready.learnMore': "Learn more: the official PAR-Q+ (opens eparmedx.com)",
  'ready.learnMore.note': "The PAR-Q+ is a separate, more detailed questionnaire from the PAR-Q+ Collaboration. Nokaru isn't affiliated with it.",
  'ready.submit': "See my result",
  'ready.result.hold.title': "Check with a doctor first",
  'ready.result.hold.body': "What you described can have causes worth ruling out before you start lifting. Please check with a doctor before the gym plan. Everyday movement and the rest of the app work now.",
  'ready.result.hold.cta': "I've checked with a doctor",
  'ready.result.hold.urgent': "If you have chest pain or discomfort right now, or it comes on at rest, call emergency services.",
  'ready.result.refer.title': "A quick check-up first is a good idea",
  'ready.result.refer.body': "Exercise helps most people with these conditions, but it's worth checking with your doctor before starting a new plan. Easy everyday activity, like walking, is usually fine meanwhile, unless you've been told otherwise.",
  'ready.result.refer.cta1': "I've checked, start the plan",
  'ready.result.refer.cta2': "Start with light activity for now",
  'ready.result.start.disease.note': "You're already active, so the plan's moderate effort should suit you. Check with your doctor before doing anything much harder.",
  'ready.result.caution.title': "Start light",
  'ready.result.caution.body': "Pick lighter weights, skip any exercise that hurts (not just effort), and use the swap list for that machine. If it's still sore after a week, see a doctor or physiotherapist.",
  'ready.result.start.title': "You're ready to start",
  'ready.result.start.body': "Pick your first day. Week 1 is deliberately easy.",
  'ready.result.start.cta': "Choose a start day",
  'ready.result.disclaimer': "This check is a guide, not medical advice. If anything about your health changes, take it again.",
  'ready.recheck': "It's been a year, or something's changed? Take the quick readiness check again.",
  // App copy, PM-approved: the intro when a readiness record already exists (a recheck), in
  // place of ready.intro's "before your first gym session".
  'readiness.intro.recheck': "A quick check on how you're feeling now.",
  // added
  'ready.back': 'Back',
  'ready.walk.card': 'For now: easy walks. Your steps still count, and the strength plan waits here.',
  'ready.continue': 'Continue',
  'ready.notNow': 'Not now',
  'ready.redo': 'Quick readiness check',

  // Gym day header
  // UI/UX deep dive #3: the session's name, never its number (sessionTitle.ts).
  'gym.header': 'Full body · Week {w}',
  // Phase 2 brief §3.4: counts the lifts possible at this gym ({liftWord} from liftWord()).
  'gym.header.sub': '~{min} min · {n} {liftWord}',
  'gym.header.week1': 'Full body · Week 1 · Easy start',
  // A custom training plan's day (training-plans.md §7): its user-written name and the plan's week
  'gym.header.plan': '{day} · Week {w}',
  'gym.header.plan.beyond': '{day} · Week {w}+',
  // A saved custom-plan session whose plan isn't on this phone (not synced, or purged)
  'gym.header.plan.unknown': 'Your plan',

  // Warm-up
  // UI/UX deep dive #2: "Warm-up cardio", so it isn't confused with the warm-up sets.
  'warmup.title': 'Warm-up cardio',
  // Phase 2 brief §3.5: {machine} is the session's cardio machine (cardio.machine.*, see cardio.ts).
  'warmup.body': '5 min easy {machine}. Easy means you could chat in full sentences, or breathe comfortably.',
  // added (I1): the same line at a gym with no cardio machine; {move} is cardio.fallback, lower-cased.
  'warmup.body.move': '5 min {move}. Easy means you could chat in full sentences, or breathe comfortably.',
  'warmup.start': 'Start 5:00',
  // I1: {lifts} names this session's picks that have a warm-up set (joined with warmup.sets.and).
  // PM-approved (warm-up ramp): one or two warm-ups by the weight.
  'warmup.sets': 'Then a light warm-up set before {lifts}; heavier lifts get a second.',
  // added (I1)
  'warmup.sets.and': '{a} and {b}',
  // Bodyweight, band and assisted picks: no "half weight" (copy deck, PM 2026-11-29).
  'warmup.sets.easy': 'Then one easy practice set before {lifts}.',

  // Strength logger
  'lift.target': '{sets} {setsWord} · 10–12 reps · stop with {rir} left',
  'lift.target.week1': '1–2 sets · 10–12 reps · stop with 3–4 left',
  // A custom plan's lift (training-plans.md §2): its own sets and rep range
  'lift.target.plan': '{sets} {setsWord} · {min}–{max} reps',
  'lift.firstTime': 'First time: pick a weight you could lift about 15 times',
  // App copy, PM-approved: the plan preview's first time, by the exercise's load (firstTimeLine).
  'lift.firstTime.loaded': 'Pick a weight you could lift about 15 times',
  'lift.firstTime.bodyweight': 'Bodyweight · aim for {lo}–{hi}',
  'lift.firstTime.assisted': 'Pick enough help to do about 12',
  'lift.firstTime.band': 'Pick a band you could pull about 15 times',
  'lift.warmup': 'Light warm-up set first, about half weight',
  // A bodyweight, band or assisted pick: "half weight" doesn't apply (shared load).
  'lift.warmup.easy': 'One easy practice set first',
  'lift.optional3rd': '3rd set (optional)',
  'lift.last': 'Last time: {weight} × {reps}',
  // Owner feedback 2026-12-07: "Finish" under the open card read as "finish this machine", so the
  // action is "End workout" (PM decision), in the top bar and at the end of the list.
  'lift.finish.confirm': '{n} {setsWord} left. End workout anyway?',
  // added
  'lift.optional2nd': '2nd set (optional)',
  // App copy, new for sign-off (owner feedback 2026-12-16): one slot's sets on different variants
  'lift.variant.doneAs': 'Done as',
  'lift.variant.a11y': '{set} done as',
  // Owner feedback 2026-12-16: sets past the plan's (4th, 5th …), optional like the 3rd.
  'lift.optionalNth': '{nth} set (optional)',
  // Add a set at its ceiling: said calmly where the button was.
  'lift.setsCeiling': '{max} sets is the most for one lift.',
  'lift.setsSessionFull': 'Today’s workout holds {max} sets, the most it can save.',
  'lift.set': 'Set {n}',
  'lift.warmupSet': 'Warm-up set',
  'lift.weight': 'Weight · {unit}',
  // An assisted lift's number is the help (#1125): its field says so, in sight and spoken
  'lift.weight.assist': 'Help · {unit}',
  // #964: the cover screen's number pad
  'pad.delete': 'Delete',
  'pad.point': 'point',
  'pad.max': 'Max {max}',
  'pad.bar.included': 'Total, including the {bar} bar',
  'pad.bar.add': 'Plates only? Add the bar (+{bar})',
  'pad.bar.add.spoken': 'Plates only? Add the {bar} bar to this total',
  'pad.bar.added': 'Bar added: {total}',
  'pad.prev': 'Previous set',
  'pad.next': 'Next set',
  'pad.title.weight': '{machine} · {what}',
  'pad.title.reps': '{machine} · {set} reps',
  'pad.open.hint': 'Opens the number pad',
  // App copy, new for sign-off (owner decision 2026-12-16): what the weight number means, under it
  'weight.basis.per_dumbbell': 'per dumbbell',
  'weight.basis.dumbbell': 'dumbbell',
  'weight.basis.with_bar': 'with the bar',
  // App copy, new for sign-off: a barbell lift's total names its bar (owner feedback 2026-12-30). {bar} is "45 lb" or "20 kg".
  'weight.basis.with_bar.n': 'incl. {bar} bar',
  'weight.basis.plates_only': 'plates only, not the sled',
  'weight.basis.with_sled': 'with the sled',
  'weight.basis.stack': 'stack',
  // On the card, where there's room for less (PM 2026-12-17, QA 2 on #816): the spoken label keeps the full words
  'weight.basis.plates_only.short': 'plates only',
  'lift.reps': 'Reps',
  // App copy, new for sign-off (deep dive, small gym items): the reps − / + buttons, spoken with the
  // lift and the count ("Leg press, Set 2, 10 reps. Fewer reps").
  'lift.reps.down.a11y': '{machine}, {set}, {reps} reps. Fewer reps',
  // App copy, new for sign-off
  'lift.reps.up.a11y': '{machine}, {set}, {reps} reps. More reps',
  'lift.done': 'Done',
  'lift.notDone': 'Not done',
  'lift.finish': 'End workout',
  'lift.finish.yes': 'End workout',
  'lift.finish.no': 'Keep going',
  'lift.saveFailed': "Couldn't save. Your session is still here; check the numbers and try again.",
  // Phase 2 brief §4.4 (D11): the text changed from "Machine busy? Swap".
  'lift.swap': 'Busy or not here? Swap',
  // added
  'lift.swap.instead': 'Instead of {machine}',
  // App copy, new for sign-off: why a planned lift was swapped (owner feedback 2026-12-30). {lift} is a
  // library name; {equipment} the families it lacks, in words.
  'lift.why.safeties': '{lift} needs a rack with safeties that catch the bar.',
  'lift.why.missing': '{lift} needs {equipment}.',
  'lift.why.setup': 'Add it in Gym setup',
  'lift.weight.cap': 'Kept to {max} {unit} and 2 decimals',
  // Phase 2 brief §4.4: the swap sheet's reasons and the skipped row.
  'lift.swap.reason.busy': 'Busy right now',
  'lift.swap.reason.missing': 'Not at this gym',
  'lift.swap.needs': 'Needs: {equipment}',
  // App copy, new for sign-off (the PM, 2026-12-16): the swap sheet's catalogue group
  'lift.swap.library': 'From the lift library',
  'lift.swap.later': 'Do later',
  'lift.swap.none': 'Nothing else free here right now. Skip this one for today.',
  'lift.swap.skip': 'Skip',
  'lift.swap.wait': 'Wait',
  // added (H1): Not at this gym, when the exercise needs two families (a dumbbell and a bench).
  'lift.swap.notHere.which': "Which one isn't here?",
  // added (PM ruling on the H review, option b): the swap sheet once the slot has a done set.
  'lift.swap.logged': "You've logged sets here. Finish this one, or do it later.",
  // #992: the machine got taken after a set or two; the sets done stay as they were
  'lift.swap.rest.intro': 'Your logged sets stay as {machine}. Do the rest on another lift, wait, or do it later.',
  'lift.swap.rest': 'Do the rest on',
  'lift.skip.row': '{machine} · not possible here',
  'lift.skip.change': 'Change equipment',
  'lift.last.otherGym': 'Last time: {weight} × {reps} at {gym}',
  // App copy, new for sign-off (PM ruling 2): working sets at different weights, each weight with
  // its unit and its sets' reps in set order, joined by ", ": "Last time: 90 lb × 12/12, 80 lb × 10".
  'lift.last.sets': 'Last time: {sets}',
  // App copy, new for sign-off
  'lift.last.sets.otherGym': 'Last time: {sets} at {gym}',
  // App copy, new for sign-off: one weight's sets in that list, "90 lb × 12/12".
  'lift.last.group': '{weight} × {reps}',
  // App copy, new for sign-off: the list doesn't fit the line, so the top weight's sets only.
  'lift.last.top': 'Last time: top {weight} × {reps}',
  // App copy, new for sign-off
  'lift.last.top.otherGym': 'Last time: top {weight} × {reps} at {gym}',
  // By load: bodyweight and band show reps only; assisted shows help, not weight.
  'lift.last.reps': 'Last time: {reps} reps',
  'lift.last.reps.otherGym': 'Last time: {reps} reps at {gym}',
  'lift.help': '{weight} of help',
  'lift.help.none': 'no help',
  'lift.discard': 'Discard this session',
  'lift.discard.confirm': 'Discard this session? Nothing is saved.',
  'lift.discard.yes': 'Discard',
  // App copy, new for sign-off (QA 1 on #620, PM): the sheet's Discard is press and hold, the workout
  // screen's "Hold to finish" pattern, so no tap (a second tap on the link) can discard. Its words once
  // held, then its spoken label and hint (as Hold to finish's "Finish workout" / "Press and hold to finish").
  'lift.discard.hold': 'Hold to discard',
  'lift.discard.release': 'Release to discard',
  'lift.discard.hold.a11y': 'Discard this session',
  'lift.discard.hold.hint': 'Press and hold to discard',
  // Copy deck "Compact gym-day layout": the setup text behind a tap ({machine} is the card's name).
  'lift.howTo.collapsed': 'How to set up',
  'lift.howTo.expanded': 'Hide setup',
  'lift.howTo.a11y.hint': 'Shows the seat, the starting position and the form cues for {machine}',
  // Copy deck "Compact gym-day layout": the card's ⋯ menu (Swap opens the unchanged swap sheet;
  // Do later is the same action as lift.swap.later).
  'lift.more.a11y': 'More for {machine}',
  'lift.more.swap': 'Swap',
  'lift.more.swap.a11y.hint': 'Pick another exercise for the same muscles',
  'lift.more.later': 'Do later',
  'lift.more.later.a11y.hint': "Moves {machine} to the end of today's list",
  'lift.more.close': 'Close menu',
  'lift.more.pair': 'Pair with next lift',
  'lift.more.pair.a11y.hint': 'Alternates sets with {partner}, for this session only',
  'lift.more.unpair': 'Unpair',
  'lift.more.unpair.a11y.hint': 'Stops alternating with {partner}. Done sets stay as they are',
  'lift.paired': 'Paired with {partner}',
  'lift.paired.and': ' and ',
  'lift.superset': 'Superset: {lifts}',
  // Copy deck "Compact gym-day layout": the collapsed exercise rows ({weight} is the slot's
  // weight in its own unit). lift.row.next takes {setsWord} (deck: "{sets} sets"), so one set
  // reads "1 set".
  'lift.row.next': '{machine} · {sets} {setsWord}',
  'lift.row.done': '{machine} · {n} of {sets} · {weight}',
  'lift.row.partial': '{machine} · {n} of {sets} · {weight}',
  'lift.row.current': '{machine} · set {n} of {sets}',
  // The session card (Research 38, item 2; PM 2026-12-19): the lock and cover screens' one notification
  'card.warmup': '{machine} · warm-up',
  'card.rest': 'Rest',
  'card.upNext': 'Up next',
  'card.public.rest': 'Gym session · resting',
  'card.public': 'Gym session',
  // A lift's setup at this gym (gym.md "Setup notes", Research 38 item 3)
  'setupNote.add': 'Add setup note',
  'setupNote.add.a11y': 'Add a setup note for {machine} at this gym',
  'setupNote.line.a11y': 'Setup at this gym: {note}. Tap to change.',
  'setupNote.sheet.title': '{machine} setup',
  'setupNote.sheet.intro': 'One line for this gym: seat, pins, handles.',
  'setupNote.sheet.field': 'Setup note for {machine}',
  'setupNote.sheet.placeholder': 'Seat 4 · pin 7',
  'setupNote.save': 'Save',
  'setupNote.clear': 'Clear',
  'setupNote.error': 'Couldn’t save the note. Try again.',
  'lift.row.later': '{machine} · later',
  'lift.row.a11y': '{machine}, {status}. Tap to open.',
  // added (not in the deck): done or partial with no weight to show (bodyweight, band, or none typed).
  'lift.row.noWeight': '{machine} · {n} of {sets}',
  // App copy, PM-approved: a done or partial row whose exercise has added optional
  // sets ("+ 2nd set (optional)") says so; {n} of {sets} counts the required sets only.
  'lift.row.optional': '{machine} · {n} of {sets} · {optional} · {weight}',
  // App copy, PM-approved: the same with no weight to show.
  'lift.row.optional.noWeight': '{machine} · {n} of {sets} · {optional}',
  // App copy, PM-approved: {optional} above, while an added set isn't ticked.
  'lift.row.optional.count': '+{n} optional',
  // App copy, PM-approved: {optional} above, once every added set is ticked.
  'lift.row.optional.countDone': '+{n} optional done',
  // App copy, PM-approved: Start now (owner feedback on 1.2.1, busy machines). A tap on
  // the row of an exercise with a set left makes it the current one; the row shows this cue.
  'lift.row.start': 'Start now',
  // App copy, PM-approved: that row's spoken label; {status} is the row's own words
  // after the name ("3 sets", "1 of 2 · 90 lb", "later").
  'lift.row.start.a11y': 'Start {machine} now. {status}.',
  // App copy, PM-approved (QA nit on #217): the same for a swapped row, {machine} the exercise
  // shown and {planned} the plan's ("Start One-arm dumbbell row now, instead of Seated row. 1 set.",
  // moved: "… instead of Seated row. Moved to later.").
  'lift.row.start.swap.a11y': 'Start {machine} now, instead of {planned}. {status}.',
  // App copy, PM-approved: a moved row's status for screen readers (the visible row says "later")
  'lift.row.later.spoken': 'Moved to later',
  // App copy, PM-approved: the current card's title, spoken ({machine} is its name,
  // with "Instead of …" for a swap).
  'lift.card.current.a11y': '{machine}. Current exercise.',
  // App copy, PM-approved: the one-tap Do later on the open card (the same action as
  // ⋯ › Do later, which stays).
  'lift.busyLater': 'Busy, do later',
  // App copy, PM-approved: its spoken label (its hint is lift.more.later.a11y.hint).
  'lift.busyLater.a11y': '{machine} is busy, do it later',

  // Cover layout (task COVER).
  // App copy, PM-approved: Busy, do later as a small button beside ⋯ (its spoken
  // label stays lift.busyLater.a11y).
  'lift.busyLater.short': 'Busy',
  // App copy, PM-approved: the setup toggle on an exercise this device never saved.
  'lift.howTo.collapsed.first': 'How to set up (first time)',
  // App copy, PM-approved: the warm-up set's visible row label (spoken: lift.warmupSet).
  'lift.warmupSet.short': 'Warm-up',
  // App copy, PM-approved: the one-line header under the top bar (what you're on).
  'gym.now.set': '{machine} · Set {n} of {sets}',
  'gym.now.warmupSet': '{machine} · Warm-up set',
  'gym.now.done': '{machine} · Done',
  'gym.now.warmup': 'Warm-up cardio · {min} min',
  'gym.now.finisher': 'Finisher · {min} min',
  // App copy, PM-approved: the cover's one-row rest bar. {time} is the live countdown.
  'rest.compact': 'Rest {time} · Next: {machine}',
  // App copy, PM-approved: its Skip button's visible text (the spoken label keeps the hold:
  // rest.bar.skip.a11y "Skip rest. Press and hold.").
  'rest.bar.skip.short': 'Skip',

  // App copy, PM-approved: the units as a screen reader says them (accessibility
  // labels only; the visible text keeps "lb" and "kg").
  'unit.lb.spoken': 'pounds',
  'unit.lb.spoken.one': 'pound',
  'unit.kg.spoken': 'kilograms',
  'unit.kg.spoken.one': 'kilogram',

  // Progression hints. {reps} and {min} are the lift's rep range (training-plans.md §6): 12 / 15 and
  // 8 on the built-in plan, a custom plan lift's own repMax (repMax + 3 for repsTo15) and repMin.
  'hint.addWeight': 'Next time: try {nextWeight}',
  'hint.repsTo15': 'Next time: same weight, aim for {reps} reps',
  'hint.holdWeight': 'Next time: same weight, aim for {reps} on every set',
  // plan-week-values.md §2 (#1003): a scheduled lighter week's reduced weight
  'hint.lighter': 'Lighter week: {reps} at {weight}',
  // #950 (Server's shared rule; App 1 owns the words): the last working set felt hard or went to failure
  'hint.holdHard': 'Same weight: last set felt hard',
  // #950: the synced preference's switch (Settings › Gym)
  'settings.rateSets': 'Rate each set',
  'settings.rateSets.sub': 'After a set, tap Easy, OK or Hard. A hard last set keeps the same weight next time.',
  'hint.backOff': 'Next time: back to {prevWeight}. Build up again from there.',
  'hint.none': 'Next time: same weight, see how it feels',
  // Progression by load (shared #75; copy deck "By load"). Assisted: the weight is help.
  'hint.reduceAssist': 'Next time: {nextWeight} of help',
  'hint.unassisted': 'Next time: try it with no help',
  'hint.holdWeight.assist': 'Next time: same help, aim for {reps} on every set',
  'hint.holdWeight.assistZero': 'Next time: no help again, aim for {reps} on every set',
  'hint.backOff.assist': 'Next time: back to {prevWeight} of help. Build up again from there.',
  // App copy, PM-approved: in place of an increase while the readiness result says
  // start light (the weight field keeps last time's weight then).
  'hint.startLight': 'Same as last time: your readiness check said start light',
  'hint.startLight.assist': 'Same help as last time: your readiness check said start light',
  // #994: a hurt hold on this lift (no advice: what stayed and why). Never the area: the gym day is
  // read in public (the PM on #1167); the area shows only on the session's review
  'hint.hurtHold': 'Same as last time: you said something hurt',
  'hint.hurtHold.assist': 'Same help as last time: you said something hurt',
  // App copy, PM-approved: in place of the hint when the weight field started at the
  // suggestion, so the line explains today's number ({step}: the change, "5 lb", only when it is the
  // normal step; {weight}: today's).
  'lift.today.addWeight': 'Up {step} from last time: {reps} on every set',
  'lift.today.backOff': 'Down to {weight}: under {min} reps after the last increase',
  'lift.today.reduceAssist': '{step} less help: {reps} on every set',
  'lift.today.backOff.assist': 'Back to {weight} of help: under {min} reps after the last change',
  // App copy, PM-approved: the same when snapping to the plate grid made the change a different
  // amount from the normal step (41 to 42.5 kg): name today's weight, never "Up 1.5 kg".
  'lift.today.addWeight.to': 'Up to {weight}: {reps} on every set',
  'lift.today.reduceAssist.to': 'Help down to {weight}: {reps} on every set',
  // Bodyweight and band: no weight is ever suggested.
  'hint.repsTo12': 'Next time: aim for {reps} on every set',
  'hint.harder': 'Next time: make it a little harder',
  'harder.box-squat-bw': 'Next time: a lower seat, or pause at the bottom',
  'harder.incline-pushup': 'Next time: hands on a lower surface',
  'harder.glute-bridge': 'Next time: hold 3 seconds at the top',
  'harder.band-row': 'Next time: a stronger band, or sit further back',
  'harder.band-pulldown': 'Next time: a stronger band, or kneel further back',
  'harder.band-overhead-press': 'Next time: a stronger band, or feet wider on it',

  // Phase 2 brief §4.4: which gym today
  'session.gym.chip': 'At {gym}',
  'session.gym.none': 'Add your gym',
  'session.gym.pick': 'Where are you training today?',
  'session.gym.useFor': 'Use {gym} for:',
  'session.gym.thisSession': 'This session',
  'session.gym.until': 'Until {date}',
  'session.gym.trip': 'Using {gym} until {date} · End trip',
  'session.gym.locked': "The gym is set once you've logged a set.",

  // Rest timer
  'rest.title': 'Rest',
  'rest.skip': 'Skip rest (long-press)',
  'rest.add': '+30 s',
  'rest.notif': 'Rest · {m:ss} left',
  'rest.notif.done': 'Rest done. Next: {exercise}',
  // added
  'rest.notif.title': 'Rest done',
  'rest.notif.next': 'Next: {exercise}',
  // added (PM wording): the one-time ask for on-time rest alerts, and its Settings row
  'rest.exact.ask': 'For on-time rest alerts, allow Alarms & reminders.',
  'rest.exact.allow': 'Allow',
  'rest.exact.notNow': 'Not now',
  'rest.exact.row': 'Rest alerts on time',
  'rest.exact.row.sub': 'Uses Alarms & reminders',
  'rest.exact.on': 'On',
  'rest.exact.off': 'Off',
  // App copy, new for sign-off (settings audit 2026-12-17, C): the rest-end notification's Settings row,
  // the way back after "Not now" at a gym day's Start
  'rest.notify.row': 'Rest-end notification',
  'rest.notify.row.sub': 'A notification when your rest is over',
  'rest.notify.settings': 'Off in Android settings · tap to open',
  // Copy deck "Compact gym-day layout": the compact rest bar above the list.
  'rest.bar.title': 'Rest',
  'rest.bar.of': 'of {total}',
  'rest.bar.next': 'Next: {exercise}',
  'rest.bar.add': '+30 s',
  // App copy, PM-approved: +30 s's spoken label.
  'rest.bar.add.a11y': 'Add 30 seconds to the rest',
  // App copy, PM-approved: −15 s beside +30 s on the opened rest bar and the inner dock (a real
  // minus sign, U+2212), and its spoken label (the screen reader would say "minus 15 s").
  'rest.bar.sub': '−15 s',
  'rest.bar.sub.a11y': 'Take 15 seconds off the rest',
  'rest.bar.skip': 'Skip (hold)',
  'rest.bar.skip.a11y': 'Skip rest. Press and hold.',
  'rest.bar.a11y': 'Rest, {m:ss} left of {total}. Next: {exercise}.',
  // added: dev-only tester (Developer options, __DEV__ builds only)
  'rest.dev.test': 'Test rest timer (90 s)',

  // Cardio
  // Phase 2 brief §3.5 / plan I1: {machine} is cardio.machine.*.
  'cardio.finisher': 'Finisher · easy {machine} · 10:00',
  // added (I1; shortened by PM decision for PR 10): the finisher at a gym with no cardio
  // machine. The card's first line is then cardio.fallback, word for word (cardio.ts).
  'cardio.finisher.move': 'Finisher · 10:00',
  'cardio.machine.bike': 'bike',
  'cardio.machine.elliptical': 'elliptical',
  'cardio.machine.treadmill': 'treadmill',
  // App copy, new for sign-off: a treadmill walk's speed (owner feedback 2026-12-30). Incline is
  // never asked for: it changes as you go.
  'cardio.speed': 'Speed {speed} {unit} · incline as you go',
  'cardio.speed.none': 'Speed: set it if you like · incline as you go',
  'cardio.speed.less': 'Slower',
  'cardio.speed.more': 'Faster',
  'cardio.talk.easy': 'Easy: you could chat in full sentences, or breathe comfortably',
  'cardio.fallback': 'Brisk walk, marching or seated marching',
  'cardio.talk.moderate': 'Moderate: you can talk, but not sing',
  // added
  'cardio.start': 'Start {m:ss}',
  'cardio.stop': 'Stop',
  'cardio.markDone': 'Mark done',
  'finisher.short': 'Finisher',
  'cardio.doneLabel': 'Done · {min} min',
  // Copy deck "Compact gym-day layout": the collapsed warm-up and finisher rows. {machine} is
  // the session's cardio machine (the deck's example: bike); {min} the minutes done.
  'warmup.row': 'Warm-up cardio · 5 min easy {machine}',
  'warmup.row.done': 'Warm-up cardio · done {min} min',
  'cardio.finisher.row': 'Finisher · {min} min easy {machine}',
  'cardio.finisher.row.done': 'Finisher · done {min} min',
  // added (not in the deck): the same rows at a gym with no cardio machine ({move} is cardio.fallback, lower-cased).
  'warmup.row.move': 'Warm-up cardio · 5 min {move}',
  'cardio.finisher.row.move': 'Finisher · {min} min {move}',
  // Phase 2 brief §4.4: the bonus incline walk
  'cardio.incline.unavailable': 'No treadmill here. Do the finisher instead; your walk picks up next time.',
  'cardio.incline.capped': 'This treadmill tops out at {n} %. Same time, {n} % today.',
  // added (I2 review): the capped line when the time changed this walk (no "Same time").
  'cardio.incline.cappedOnly': '{n} % today, the most this treadmill goes',
  // Copy deck, "Cardio timer": the walk timer (spec §9.2)
  'cardio.block': '{incline}% · {speed} mph',
  'cardio.rail': 'A light hand for balance is fine. If you have to grip to keep up, ease off.',
  'cardio.pause': 'Pause',
  'cardio.skip': 'Skip block (long-press)',
  'cardio.end': 'End early and save',
  'cardio.rate.ask': 'How did that feel?',
  'cardio.rate.options': 'Easy · Moderate · Hard · Very hard',
  'cardio.cap': "You're at 45 minutes. From here, only the incline goes up.",
  // Copy deck (PM ruling, PR 10): after the rating; incline.ts nextTimeLine picks the half of {…}.
  'cardio.rate.next.up': 'Next time: {+5 min / +1% on the steepest part}',
  'cardio.rate.next.hold': 'Next time: same as today',
  'cardio.rate.next.back': "Next time: back to last week's version",
  // Copy deck: the heads-up in the last 10 s of a block.
  'cardio.next': 'Next: {incline}% at {speed} mph in {s} s',
  // Plan I2, open question 11: asked at the next walk, about the last one.
  'cardio.pain.ask': 'Did anything hurt for more than a day after your last walk?',
  'cardio.pain.yes': 'Yes',
  'cardio.pain.no': 'No',
  // added (I2): the walk screen, from the Cardio mockups
  'cardio.walk.title': 'Rolling incline walk',
  'cardio.walk.sub': 'Week {w} · bonus',
  'cardio.walk.plan': '{min} min · up to {pct} %',
  'cardio.block.warm': 'Warm-up',
  'cardio.block.climb': 'Climb {n}',
  'cardio.block.cool': 'Cool-down',
  'cardio.now': 'Now · {block}',
  'cardio.progress': '{elapsed} / {total}',
  'cardio.unit.incline': 'incline',
  'cardio.unit.speed': 'mph',
  'cardio.left': 'left in this block',
  'cardio.next.block': 'Next · {block} · {min} min',
  'cardio.next.last': 'Last block',
  'cardio.resume': 'Resume',
  'cardio.paused': 'Paused',
  'cardio.saved': 'Walk saved',
  // added (walk Resume, QA #78 follow-up): a walk left past its end plus the grace.
  'cardio.stale': 'This walk from {date} was never finished. Save what the timer counted, or discard it.',
  'cardio.stale.finish': 'Finish',
  'cardio.stale.discard': 'Discard',
  'cardio.stale.discard.confirm': 'Discard this walk? Nothing is saved.',
  // added (WR review): the stale line by walked time, and neutral buttons.
  'cardio.stale.short': "This walk from {date} was under 5 minutes, so it won't be saved.",
  'cardio.stale.unrated': "This walk from {date} wasn't rated. Rate it, or discard it.",
  'cardio.stale.clear': 'Clear',
  'cardio.stale.discard.no': 'Keep it',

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
    "If you take a statin: normal soreness is on both sides, in the muscles you trained, and fades in 1–3 days. Call your doctor about muscle pain that isn't from a workout, is one-sided or spreads, or new weakness.",
  'stop.soreness': "Some soreness for 1–3 days early on is normal. Sharp pain isn't.",
  // added
  'stop.close': 'Close',
  // added (owner's wording, via the coordinator): the one-line row on the gym day
  'stop.summary': 'Stop and rest if you feel chest pain, dizziness or unusual breathlessness',
  'stop.open': 'Stop signs',

  // App copy, new for sign-off (QA 2's audit): the ask at Start, before the sets show (the gym
  // day's own card), then the system's notifications dialog. Not now: no rest notification.
  'start.notif.why': 'The rest timer can show on your lock screen and buzz when your rest ends.',
  'start.notif.continue': 'Continue',
  'start.notif.notNow': 'Not now',

  // Summary
  'summary.title': 'Session saved',
  'summary.stats': '{min} min · {sets} {setsWord}',
  // App copy, new for sign-off (QA 2's audit): warm-ups done, said apart from the working sets, after
  // a sets count ("52 min · 4 sets · 2 warm-ups", the review's "4 of 12 sets · 2 warm-ups"). Shown
  // only when one was done. A non-breaking hyphen (U+2011), so it never breaks "warm / -ups" at 200%.
  'count.warmups': '{n} {warmupWord}',
  'summary.saved.offline': "Saved on your phone. It'll sync when you're back online.",
  // added
  'summary.done': 'Done',
  // Phase 2 brief §4.4; {liftWord} from liftWord()
  'summary.skipped': '{n} {liftWord} not possible here',

  // Move tab
  'move.empty.noPlan':
    'Start the beginner gym plan: 3 sessions a week, about 45–50 min, machines only.',
  'move.empty.noPlan.cta': 'Start with a quick readiness check',
  'move.empty.held':
    "The gym plan is on hold until you've checked with a doctor. Everyday movement still counts.",
  // added
  'move.next.card': 'Next: Full body · Week {w}',
  // The active custom plan's next day (training-plans.md §7): its user-written name and the plan's week
  'move.next.plan': 'Next: {day} · Week {w}',
  'move.next.plan.beyond': 'Next: {day} · Week {w}+',
  'move.start': 'Start',
  'move.held.cleared': "I've checked with my doctor, start the plan",
  'move.resume': 'Resume workout',
  // App copy, PM-approved: (4a) the plan preview. Move's secondary button beside Start
  // (not while a session is open, nor before the readiness check is cleared).
  'move.seePlan': 'See the plan',
  // App copy, PM-approved: Move's nudge when the answers that hold increases are
  // 14 or more days old, its spoken label, and the line after a recheck that lifts the hold.
  'move.recheck': 'Recheck how you feel',
  'move.recheck.a11y': 'Recheck how you feel. Takes the quick readiness check again.',
  'move.recheck.lifted': 'Hold lifted. Increases resume next session.',
  // App copy, PM-approved: the preview's pinned button (opens the gym day, as Start does).
  'plan.start': 'Start session',
  // App copy, PM-approved: a lift's row ({sets}: plan.sets, "2 × 10–12").
  'plan.row': '{machine} · {sets}',
  'plan.sets': '{sets} × {lo}–{hi}',
  // App copy, PM-approved: the row as a screen reader says it, before the weight and
  // the why line ("Leg press, 2 sets of 10 to 12").
  'plan.row.a11y': '{machine}, {sets} {setsWord} of {lo} to {hi}',
  // App copy, PM-approved: the inner screen's detail pane, today's starting weight.
  'plan.detail.start': 'Start at {weight}',
  // App copy, PM-approved: the preview is about today, so a lift that isn't changing says so
  // ({weight}: "100 lb"; {help}: "40 lb").
  'plan.today.same': 'Same as last time: {weight}',
  'plan.today.same.assist': 'Same as last time: {help} of help',
  // App copy, PM-approved: the same at no help, and for a band (no weight to name).
  'plan.today.same.noHelp': 'Same as last time: no help',
  'plan.today.same.band': 'Same band as last time',
  // App copy, PM-approved: (4b) Today's "Next session" card. Line 2's kind, before
  // the gym button; line 3 ("6 lifts · ~50 min · Leg press 95 · Chest press 60 · +4").
  'today.next.kind': 'Full body',
  'today.next.line': '{n} {liftWord} · ~{min} min',
  'today.next.more': '+{n}',
  // App copy, PM-approved: the card as a screen reader says it
  // ("Next session, Session 4 · Week 2. Full body. 6 lifts, about 50 minutes. Leg press 95
  // pounds, Chest press 60 pounds, and 4 more"), and the gym button's hint.
  'today.next.a11y': 'Next session, {title}',
  'today.next.line.a11y': '{n} {liftWord}, about {min} minutes',
  'today.next.more.a11y': 'and {n} more',
  'today.next.gym.hint': 'Choose the gym',
  // Recent workouts on Move (owner request 2026-12-07, new for sign-off): the last workouts of every
  // kind, one line each, "Full body · Week 3 · Dec 2 · 42 min · 12 sets" (gym, sessionTitle) or "Run · Dec 3 · 32 min ·
  // 3.10 mi" (activity/copy.ts). Nothing at all when there are none.
  'move.recent': 'Recent workouts',
  'move.recent.min': '{min} min',
  'move.recent.sets': '{sets} {setsWord}',
  'move.recent.seeAll': 'See all in History',
  'move.recent.open.hint': 'Opens its summary',
  // Copy deck, "Gym day header": the bonus walk on Move from week 5 (plan I2).
  'gym.today.bonus': 'Optional: incline walk · ~{min} min',
  // No treadmill at this gym (QA #78): the bonus is the finisher. New wording, for sign-off.
  'gym.today.bonus.finisher': 'Optional: easy finisher · 10 min',
  'cardio.tooShort': 'Under 5 minutes, so it wasn\'t saved.',
  // added (I2): a bonus walk or finisher in Recent sessions (it has no sets).
  'move.recent.walk': 'Bonus walk · {date} · {min} min',
  // added (I2 review): the no-treadmill fallback in Recent sessions.
  'move.recent.finisher': 'Bonus finisher · {date} · {min} min',
  // added (walk Resume, QA #78 follow-up): the bonus card while a walk is in progress (also
  // the Today card's walk line).
  'move.walk.resume': 'Resume walk · {min} min left',
  'move.walk.resume.paused': 'Resume walk · paused · {min} min left',
  'move.walk.rate': 'Rate your walk · {min} min',
  'move.walk.stale': 'Unfinished walk from {date} · Finish or discard',
  // App copy, PM-approved: (4c) the row under Today's gym card once a session is
  // saved today. {row} is History's row (historyRowText) after "Today's": "Today's gym session ·
  // 52 min · 15 sets", "Today's incline walk · 25 min". Spoken with the units in words:
  // "Today's gym session, 52 minutes, 15 sets".
  'today.done.row': "Today's {row}",
  'today.done.a11y': "Today's {title}, {detail}",
  'today.done.minutes.a11y': '{n} {minuteWord}',
  'today.done.sets.a11y': '{n} {setsWord}',

  // Quick wins (task QW): on the cover, the finished lifts fold into one row above the open card.
  // App copy, PM-approved: the row ({names}: "Leg press, Chest press, Seated row").
  'lift.fold': '{n} done · {names}',
  // App copy, PM-approved: its spoken label, folded and open ({liftWord}: lift/lifts).
  'lift.fold.a11y.show': '{n} {liftWord} done: {names}. Show them',
  'lift.fold.a11y.hide': '{n} {liftWord} done: {names}. Hide them',

  // One exercise at a time (task ONEPAGE): a device setting; on the cover, the gym day shows the
  // open card and one line for what's next.
  // App copy, PM-approved: the Settings › Gym switch and its one-line description.
  'settings.onePage': 'One exercise at a time',
  'settings.onePage.sub': 'On the folded screen, show just the current exercise',
  'settings.numberPad': 'Big number pad',
  'settings.numberPad.sub': 'On the folded screen, tap a weight or reps to type on large keys',
  // App copy, new for sign-off: the one gym-day layout row once preferences sync (preferences.md §4)
  'settings.dayLayout.sub': 'On the folded screen. Saved to your account, and you can switch in the middle of a workout',
  'settings.dayLayout.list': 'List',
  'settings.dayLayout.list.sub': 'Every lift in one list; tap one to open it.',
  'settings.dayLayout.oneAtATime': 'One at a time',
  'settings.dayLayout.oneAtATime.sub': 'Just the current lift, with the next one below.',
  'settings.dayLayout.swipe': 'Swipe',
  'settings.dayLayout.swipe.sub': 'One lift a screen. Swipe or tap › to move. The default.',
  // App copy, PM-approved: the line under the open card ({k}: the lifts after {name}),
  // and its form with nothing after {name}.
  'gym.upNext': 'Up next: {name} · {k} more',
  'gym.upNext.last': 'Up next: {name}',
  // App copy, PM-approved: its spoken label (one stop; a tap shows every exercise).
  'gym.upNext.a11y': 'Up next: {name}, then {k} more. Show all exercises',
  'gym.upNext.last.a11y': 'Up next: {name}. Show all exercises',

  // Workout layout (owner-approved swipe design, 2026-12-16): a device setting; Swipe shows one
  // lift a page on the folded screen. The Settings › Gym row and its two choices.
  'settings.layout': 'Workout layout',
  'settings.layout.sub': 'You can switch in the middle of a workout',
  'settings.layout.list': 'List',
  'settings.layout.list.sub': 'Every lift in one list; tap one to open it.',
  'settings.layout.swipe': 'Swipe',
  // App copy, new for sign-off: "The default." moved here from List (owner decision 2026-12-18)
  'settings.layout.swipe.sub': 'One lift a screen. Swipe or tap › to move, and tap the progress strip to jump back. The default.',
  // The strip's line ({i} of {n}), its skipped count, and what the screen reader says on each page
  'swipe.position': 'Lift {i} of {n}',
  'swipe.skipped': '{k} skipped · tap a bar to jump',
  'swipe.jump': 'Tap a bar to jump',
  'swipe.page.a11y': '{name}, lift {i} of {n}',
  // Each segment is a button: "Lift 2 of 7, Chest press, done"
  'swipe.segment.a11y': 'Lift {i} of {n}, {name}, {state}',
  'swipe.segment.wrap.a11y': 'Wrap up',
  'swipe.state.done': 'done',
  'swipe.state.partly': 'partly done',
  'swipe.state.skipped': 'skipped',
  'swipe.state.todo': 'not started',
  // ‹ › at the bottom (swiping is never the only way), and a done lift's big Next
  'swipe.prev.a11y': 'Previous: {name}',
  'swipe.next.a11y': 'Next: {name}',
  'swipe.nextLift': 'Next: {name}',
  'swipe.stays': 'The page stays here until you go on, so you can still add a set.',
  // A voice set on another lift: the page doesn't move; this line offers it
  'swipe.voice': 'Claude logged {name} set {n}',
  'swipe.voice.warmup': 'Claude logged a {name} warm-up',
  'swipe.voice.go': 'Go to it',
  'swipe.voice.go.a11y': 'Go to {name}',
  // The last page
  'swipe.wrap': 'Wrap up',
  'swipe.wrap.stats': '{done} {doneWord} done · {left} {leftWord} left',
  'swipe.wrap.skipped': ' · {k} skipped',
  'swipe.wrap.row.a11y': '{name}, {state}. Go back to it',
  // App copy, PM-approved: the same line with every exercise shown (visible and spoken).
  'gym.showOne': 'Show one exercise',

  // App copy, PM-approved: plate math on the gym day (plates spec §5, PM rulings 2026-12-01).
  // The "Plates" button beside the weight label, its sheet, and the spoken forms (units in
  // words). {plates} is "2×25" or "45 + 10"; {diff} is "2.5 under" or "10 over".
  'plates.button': 'Plates',
  'plates.button.a11y': 'Plates for {machine}',
  'plates.button.a11y.hint': 'Shows what to load on each side',
  'plates.title': 'Plates for {machine}',
  'plates.for': 'For {weight}',
  'plates.sled': 'Sled {base} + {plates} per side',
  'plates.only': 'Plates only: {plates} per side',
  'plates.justSled': 'Just the sled: {base}',
  'plates.none': 'No plates',
  'plates.sled.spoken': 'Sled {base}. Per side: {plates}.',
  'plates.only.spoken': 'Plates only. Per side: {plates}.',
  'plates.justSled.spoken': 'Just the sled: {base}.',
  'plates.plate.spoken': '{count} {size} {unit} plates',
  'plates.plate.spoken.one': '{count} {size} {unit} plate',
  'plates.and.spoken': 'and',
  'plates.closest': 'Closest you can load: {weight} ({diff})',
  'plates.closest.spoken': 'Closest you can load: {weight}, {diff}.',
  // Below the sled itself: the one case where what loads is above the target (PM).
  'plates.lightest': 'Lightest you can load: {weight} ({diff})',
  'plates.lightest.spoken': 'Lightest you can load: {weight}, {diff}.',
  'plates.diff.under': '{weight} under',
  'plates.diff.over': '{weight} over',
  'plates.unitMismatch': "Plate sizes are in {unit}; change them in your gym's equipment",
  'plates.use': 'Use {weight}',
  'plates.use.a11y': 'Use {weight} for {machine}',
  'plates.sizes': 'Plate sizes: {sizes} {unit}',
  'plates.sizes.spoken': 'Plate sizes: {sizes} {unit}',
  'plates.close': 'Close',
  // Resume
  'resume.welcomeBack': 'Welcome back. Same weights as last time is a good start.',

  // "Do this again" (P14 phase 1): a saved session's review, the gym day's header, Move's Resume.
  // App copy, PM-approved
  'repeat.button': 'Do this again',
  // App copy, PM-approved
  'repeat.button.a11y.hint': 'Starts a gym session with these exercises',
  // App copy, PM-approved: the one-line choice's title
  'repeat.sheet.title': 'Starting weights',
  // App copy, PM-approved: the default
  'repeat.fill.next': 'Suggest next',
  // App copy, PM-approved
  'repeat.fill.next.a11y.hint': 'Each lift starts at its usual suggestion',
  // App copy, PM-approved
  'repeat.fill.same': 'Same as last time',
  // App copy, PM-approved
  'repeat.fill.same.a11y.hint': "Each lift starts at this session's weight",
  // App copy, PM-approved
  'repeat.cancel': 'Cancel',
  // App copy, PM-approved: instead of the button while another gym session is open
  'repeat.blocked': 'Finish or discard your current session first.',
  // App copy, PM-approved: the gym day's header for a repeat ({date} as "Dec 1")
  'gym.header.repeat': 'Repeat of {date}',
  // App copy, PM-approved: the same above 1.3× text, without the date (one line on the cover)
  'gym.header.repeat.short': 'Repeat',
  // New (P14 phase 2), for sign-off: a saved repeat whose session isn't on this phone (gym-repeats.md §3)
  'gym.saved.repeat.unknown': 'Repeat',

  // Warm-up (ramp) sets (warmup.ts). Plain words, no claims about injury (PM).
  // App copy, PM-approved: one warm-up's weight and reps on its target, "45 × 8".
  'warmups.value': '{weight} × {reps}',
  // App copy, PM-approved: a warm-up with no weight (a bodyweight pick, or none typed yet).
  'warmups.value.reps': '{reps} reps',
  // App copy, PM-approved: the same for one rep.
  'warmups.value.rep': '{reps} rep',
  // App copy, PM-approved: the numbers spoken, "Warm-up 1, 45 pounds, 8 reps".
  'warmups.spoken': 'Warm-up {n}, {weight}, {reps}',
  // App copy, PM-approved: the same with no weight.
  'warmups.spoken.reps': 'Warm-up {n}, {reps}',
  // App copy, PM-approved: a warm-up's tick when there are two ("Leg press Warm-up 2").
  'warmups.tick': 'Warm-up {n}',
  // App copy, PM-approved: the hint on the numbers.
  'warmups.adjust.hint': 'Opens a sheet to change this warm-up',
  // App copy, PM-approved: the adjust sheet.
  'warmups.sheet.title': '{machine} · Warm-up {n}',
  // App copy, PM-approved
  'warmups.sheet.note': 'Changes this warm-up only. Your working weight stays {weight}.',
  // App copy, PM-approved
  'warmups.sheet.weight': 'Weight · {unit}',
  // App copy, PM-approved
  'warmups.sheet.reps': 'Reps',
  // App copy, PM-approved
  'warmups.sheet.done': 'Done',
  // App copy, PM-approved: Settings › Gym, the device preference (warmupSetting.ts).
  'settings.warmups': 'Warm-up sets',
  // App copy, PM-approved: the switch on (Auto) or off.
  'settings.warmups.sub': 'Auto: a light set before the first lift and the lifts that use one, and a second when the weight allows. Off: none.',
  // App copy, new for sign-off: the typed weight in the warm-up sheet, spoken.
  'warmups.sheet.field.a11y': 'Warm-up {n} weight in {unit}',
  // App copy, new for sign-off: the warm-up row's label opens its menu (one tap, no long-press).
  'warmups.more.a11y': '{machine} warm-up, more options',
  // App copy, new for sign-off: the warm-up menu's title.
  'warmups.more.title': '{machine} · Warm-up',
  // App copy, new for sign-off: one warm-up on the row.
  'warmups.more.working': 'Make it a working set',
  // App copy, new for sign-off: two warm-ups on the row, one item each.
  'warmups.more.working.n': 'Make warm-up {n} a working set',
  // App copy, new for sign-off
  'warmups.more.working.hint': 'It then counts as a set, for progress and records',
  // App copy, new for sign-off: one warm-up on the row.
  'warmups.more.remove': 'Remove this warm-up',
  // App copy, new for sign-off: two warm-ups on the row, one item each.
  'warmups.more.remove.n': 'Remove warm-up {n}',
  // App copy, new for sign-off
  'warmups.more.remove.hint': "It won't be saved with the session",
  // App copy, new for sign-off (UI/UX deep dive #2): the warm-up menu's way to switch them off.
  // App copy, new for sign-off: saved warm-ups per lift (#976, warmup-templates.md). Lift names are
  // library names.
  'warmups.template.save': 'Save as my warm-up for {lift}',
  'warmups.template.update': 'Update my warm-up for {lift}',
  'warmups.template.save.hint': 'These warm-ups, as a share of your working weight, each time you start this lift',
  'warmups.template.saved': 'Saved. {lift} starts with this warm-up from now on.',
  'warmups.template.standard': 'Use the standard warm-up',
  'warmups.template.standard.hint': 'Forget the warm-up saved for {lift}',
  'warmups.template.removed': '{lift} is back to the standard warm-up.',
  'warmups.template.full': 'You have 200 saved warm-ups, the most there can be.',
  'warmups.template.failed': 'The warm-up couldn’t be saved · try again',
  'warmups.more.off': 'Turn off warm-up sets',
  // App copy, new for sign-off
  'warmups.more.off.hint': 'For this workout, or always',
  // App copy, new for sign-off: the two choices, in the same sheet.
  'warmups.off.session': 'Just this session',
  // App copy, new for sign-off
  'warmups.off.session.hint': 'No more warm-up sets in this workout',
  // App copy, new for sign-off
  'warmups.off.always': 'Always',
  // App copy, new for sign-off
  'warmups.off.always.hint': 'Also turns off Settings › Gym › Warm-up sets',

  // Add a lift (lift library), docs/reference/lift-library.md §4
  'lift.add.row': 'Add a lift',
  'picker.title': 'Add a lift',
  'picker.search': 'Search lifts',
  'picker.area.all': 'All',
  'picker.area.legs': 'Legs',
  'picker.area.glutes-hips': 'Glutes and hips',
  'picker.area.chest': 'Chest',
  'picker.area.back': 'Back',
  'picker.area.shoulders': 'Shoulders',
  'picker.area.arms': 'Arms',
  'picker.area.core': 'Core',
  'picker.equip': 'Equipment',
  'picker.equip.any': 'Any equipment',
  'picker.group.here': 'At {gym}',
  'picker.group.notSetUp': 'Not set up at {gym}',
  'picker.group.notSetUp.sub': 'You can still pick these.',
  'picker.addEquip.ask': "{gym} doesn't have {equipment} in its list. Add it?",
  'picker.addEquip.yes': 'Add to {gym}',
  'picker.addEquip.no': 'Just pick the lift',
  'picker.empty': 'No lift matches "{query}".',
  'picker.empty.sub': 'Try another word, or clear the filters.',
  'picker.empty.clear': 'Clear filters',
  'picker.a11y.lift': '{lift}, {area}, {equipment}',
  'keep.ask': 'Keep {lift} in your next sessions?',
  'keep.today': 'Just today',
  'keep.keep': 'Keep it',
  'keep.kept': '{lift} will be in your next sessions.',
  'keep.kept.where': 'Change this in Settings › Gym › Added lifts.',
  // App copy, new for sign-off: Keep it at the 20-lift cap
  'keep.full': "You're keeping 20 lifts, the most there can be. Remove one in Settings › Gym › Added lifts.",
  'lift.menu.stopAdding': 'Stop adding this',
  'lift.menu.stopAdding.done': "{lift} won't be added to your next sessions.",
  // App copy, new for sign-off: the spoken hint
  'lift.menu.stopAdding.hint': 'Your next sessions won’t include it. Today’s session doesn’t change.',
  'lift.notSetUp': 'Not set up at {gym}',
  'lift.notSetUp.sub': 'Skipped today unless you add the equipment or do it anyway.',
  // App copy, new for sign-off: the same row for a lift behind the safeties question, which has no "Do it anyway" (QA 1 on #787).
  'lift.notSetUp.sub.gated': 'Skipped today unless you add the equipment.',
  'lift.notSetUp.addEquip': 'Add equipment',
  'lift.notSetUp.anyway': 'Do it anyway',
  'lift.firstTime.start': 'First time? Start with the empty bar.',
  'tierNote.barbell.title': 'Before your first {lift}',
  'tierNote.barbell.body': 'Start with the empty bar and add weight slowly. Skip it if it hurts. Machines build strength just as well.',
  'tierNote.barbell.refer': 'Heavy barbell lifts raise blood pressure more than most machine lifts. Check with your doctor or exercise professional first.',
  'tierNote.barbell.breath': 'Breathe out as you push or pull.',
  'tierNote.barbell.add': 'Add it',
  'tierNote.barbell.other': 'Pick another',
  // App copy, new for sign-off: the same note on a kept or repeated barbell lift's card, the first time it opens on a caution or refer day (the PM).
  'tierNote.kept.title': 'Before your {lift} today',
  // App copy, new for sign-off: its buttons. Keep it today does the lift; Skip it today skips it for today only.
  'tierNote.kept.keep': 'Keep it today',
  'tierNote.kept.skip': 'Skip it today',
  // App copy (the PM, after QA 1 on #790): the toast after Skip it today, with Undo.
  'tierNote.kept.skipped': 'Skipped for today',
  'lift.added.badge': 'Added',
  'lift.added.kept.badge': 'Kept',
  'lift.menu.removeToday': 'Remove from today',
  // App copy, new for sign-off (the PM signed it off on #773): the spoken hint
  'lift.menu.removeToday.hint': 'Takes this lift out of today’s session. Your next sessions don’t change.',
  // App copy, new for sign-off (the PM signed it off on #773): an added lift with a set ticked stays in the session
  'lift.menu.removeToday.logged': 'A set is logged, so this lift stays in today’s session.',
  // App copy, new for sign-off: the group names with no gym chosen ("At this gym")
  'picker.gym.none': 'this gym',
  // App copy, new for sign-off: from "Add it?" back to the list, the search kept (QA 1 on #773)
  'picker.back': 'Back to the list',
  // App copy, new for sign-off: a "Not set up" row's spoken label ends with this (QA 1 on #773)
  'picker.a11y.notSetUp': '{label}, not set up at {gym}',
  // App copy, new for sign-off: the safeties gate (Security and the PM on #773); the question itself
  // and its answers are the equipment editor's (equip.rack.label, Yes / No / Not sure)
  'picker.safeties.ask': '{lift} needs a rack whose safeties catch the bar.',
  // The PM's words (#773)
  'picker.safeties.why': 'Needs a rack with safeties for training alone.',
  // App copy, new for sign-off
  'picker.safeties.instead': 'Instead, for the same movement:',
  // App copy, new for sign-off (the PM signed it off on #773): two or more families as a list, joined with ", "
  'picker.addEquip.ask.many': "Not in {gym}'s list: {equipment}. Add them?",

  // Weight per set (spec 2026-12-02-per-set-weight-and-edit-design.md).
  // App copy, new for sign-off: a set's weight on its row, "90 lb".
  'setWeight.value': '{weight} {unit}',
  // App copy, new for sign-off: the row's weight spoken, "Set 2, 90 pounds, change weight".
  'setWeight.a11y': 'Set {n}, {weight}, change weight',
  // An assisted lift's number is the help (#1125): its row and steppers say so
  'setWeight.a11y.assist': 'Set {n}, {weight}, change help',
  // App copy, new for sign-off
  'setWeight.a11y.hint': "Opens a sheet to change this set's weight",
  'setWeight.a11y.hint.assist': "Opens a sheet to change this set's help",
  // App copy, new for sign-off: the set's weight sheet.
  'setWeight.sheet.title': '{machine} · Set {n}',
  // App copy, new for sign-off: the typed weight, spoken.
  'setWeight.sheet.field.a11y': 'Set {n} weight in {unit}',
  'setWeight.sheet.field.assist.a11y': 'Set {n} help in {unit}',
  // App copy, new for sign-off
  'setWeight.sheet.note': "Changes this set only. The lift's weight stays {weight}.",
  'setWeight.sheet.note.assist': "Changes this set only. The lift's help stays {weight}.",
  // App copy, new for sign-off (PM ruling 1: in the sheet, one tap).
  'setWeight.useAfter': 'Use for the sets after this',
  // App copy, new for sign-off
  'setWeight.useAfter.hint': "The sets after this one that aren't done take this weight",

  // Live gym logging by voice (docs/contracts/mcp-live-gym.md §4).
  // App copy, new for sign-off: the toast after voice commands were applied, "2 sets added by voice".
  'live.added': '{n} {setsWord} added by voice',
  // App copy, new for sign-off: the toast's action.
  'live.undo': 'Undo',
  // App copy, new for sign-off: once, when a later session holds voice logging (contract §2).
  'live.held': 'Voice logging is on your other session',
  // App copy, new for sign-off: appended to a voice-logged set's spoken label.
  'live.byVoice.a11y': ', logged by voice',
  // Voice control part 2 (docs/contracts/mcp-voice-control.md).
  // App copy, new for sign-off: the toast after a voice skip_lift (§5), with Undo, "Leg press skipped by voice".
  'live.skipped': '{name} skipped by voice',
  // App copy, new for sign-off: the same toast when one poll skipped more than one lift.
  'live.skipped.many': '{n} lifts skipped by voice',
  // App copy, new for sign-off: next to a lift's weight after a voice set_weight, until its next set is ticked (§6).
  'live.changedWeight': 'Changed by Claude',
  // App copy (the PM on #792): a plan lift skipped by voice, its row with Undo, matching "Skip it today".
  'lift.skip.today': '{machine} · Skipped today',
  // App copy, new for sign-off: the Move tab's card after "start my workout" by voice (§3). Nothing starts without its button.
  'live.start.ask': 'Claude asked to start your workout. Start?',
  // App copy, new for sign-off: the same card when the ask was to repeat the last workout.
  'live.start.askRepeat': 'Claude asked to repeat your last workout. Start?',
  // App copy, new for sign-off: the card's button (then the normal Start, readiness check included).
  'live.start.go': 'Start',
  // App copy, new for sign-off: the card's dismiss link (the request is deleted).
  'live.start.dismiss': 'Not now',

  // "Log as planned" on the "Rest done" notification (gym-extras.md §3, B).
  // App copy, new for sign-off: the notification's action button.
  'rest.action.logPlanned': 'Log as planned',
  // App copy, new for sign-off: the gym day's toast after sets were logged from the notification, "1 set logged from the notification".
  'rest.action.logged': '{n} {setsWord} logged from the notification',
  // App copy, new for sign-off: the toast's action.
  'rest.action.undo': 'Undo',

  // Fixing a saved session (spec 2026-12-02-per-set-weight-and-edit-design.md §4).
  // App copy, new for sign-off: the session review's button (finished sessions only).
  'edit.open': 'Edit sets',
  // App copy, new for sign-off
  'edit.open.hint': 'Change the weights, reps and sets you logged',
  // App copy, new for sign-off: the session review's card when a save was refused because the
  // sets changed since Edit sets opened (gym.md workout-sessions setsRev): Claude or another phone
  'edit.stale.title': 'Your edit wasn’t saved',
  // App copy, new for sign-off
  'edit.stale.body': 'This workout’s sets changed after you opened Edit sets, so your changes from {time} weren’t saved. It now shows the newer sets.',
  // App copy, new for sign-off
  'edit.stale.review.hint': 'Opens Edit sets on the newer sets, to make your changes again',
  // App copy, new for sign-off
  'edit.stale.keep': 'Keep mine',
  // App copy, new for sign-off
  'edit.stale.keep.hint': 'Replaces the newer sets with the ones you saved',
  // App copy, new for sign-off
  'edit.stale.dismiss': 'Dismiss',
  // App copy, new for sign-off
  'edit.stale.dismiss.hint': 'Keeps the newer sets and forgets your changes',
  // App copy, new for sign-off
  'edit.stale.failed': 'That didn’t go through. Try again.',
  // App copy, new for sign-off: the edit's header.
  'edit.title': 'Edit sets',
  // App copy, new for sign-off: pinned at the bottom.
  'edit.save': 'Save',
  // App copy, new for sign-off
  'edit.cancel': 'Cancel',
  // App copy, new for sign-off: Cancel (or Back) with unsaved changes, asked once.
  'edit.discard.title': 'Discard changes?',
  // App copy, new for sign-off
  'edit.discard.yes': 'Discard',
  // App copy, new for sign-off
  'edit.discard.no': 'Keep editing',
  // App copy, new for sign-off: under each lift.
  'edit.addSet': 'Add a set',
  // App copy, new for sign-off
  'edit.addSet.a11y': 'Add a set to {machine}',
  // App copy, new for sign-off
  'edit.addSet.hint': 'It takes the weight of the set above',
  // App copy, new for sign-off: a warm-up's weight on its row, spoken.
  'edit.warmupWeight.a11y': 'Warm-up {n}, {weight}, change weight',
  // App copy, new for sign-off: each set's ⋯, spoken ("Bench press, Set 2, more options").
  'edit.more.a11y': '{machine}, {set}, more options',
  // App copy, new for sign-off: a weighted set's weight target also opens its ⋯ actions (#544
  // follow-up), said after its label ("Set 2, 90 pounds, change weight, more options").
  'edit.weightMore.a11y': ', more options',
  // App copy, new for sign-off
  'edit.weightMore.hint': "Opens a sheet to change this set's weight, with its other options",
  // App copy, new for sign-off: the set's menu title.
  'edit.more.title': '{machine} · {set}',
  // App copy, new for sign-off
  'edit.toWarmup': 'Make it a warm-up',
  // App copy, new for sign-off
  'edit.toWarmup.hint': "It then doesn't count for progress or records",
  // App copy, new for sign-off
  'edit.remove': 'Remove this set',
  // App copy, new for sign-off: Save refused (should not happen; the edit stays open).
  'edit.failed': "Couldn't save that. Your changes are still here.",
  // App copy, new for sign-off: Change lift and Add a lift on a past session (mcp-past-sets.md §7,
  // the last 30 days), the app's side of Claude's change_past_lift and add_past_lift.
  'edit.changeLift': 'Change lift',
  'edit.changeLift.a11y': 'Change {machine} to another lift',
  'edit.changeLift.hint': 'Every set of it moves to the lift you pick',
  'edit.changeLift.title': 'Change {from} to {to}?',
  'edit.changeLift.loads': '{from} and {to} count weight differently, so check each set’s weight after.',
  'edit.changeLift.keep': 'Keep the weights',
  'edit.changeLift.double': 'Double the weights (both dumbbells)',
  'edit.changeLift.double.hint': '{from} is logged per dumbbell; {to} is logged as the total',
  'edit.changeLift.halve': 'Halve the weights (each dumbbell)',
  'edit.changeLift.halve.hint': '{from} is logged as the total; {to} is logged per dumbbell',
  'edit.changeLift.cancel': 'Cancel',
  'edit.addLift': 'Add a lift',
  'edit.addLift.hint': 'A lift you did but didn’t log. It starts with one set to fill in',
  'edit.addLift.groupTitle': 'Superset {machine} with another lift?',
  'edit.addLift.groupWith': 'With {machine}',
  'edit.addLift.alone': 'On its own',

  // P5, the muscle map in the session review (muscle-map.md §3). The group names are Progress ›
  // This week's sets' own (progress/MuscleSets.tsx), so the two screens say the same thing.
  // App copy, new for sign-off: the card's heading, over the figure and the list.
  'muscles.title': 'Muscles worked',
  // App copy, new for sign-off: spoken, the groups drawn solid ("mainly Back, Chest").
  'muscles.a11y.primary': 'mainly {list}',
  // App copy, new for sign-off: spoken, the groups drawn light ("also Biceps, Rear shoulders").
  'muscles.a11y.secondary': 'also {list}',
  'muscle.back': 'Back',
  'muscle.lower_back': 'Lower back',
  'muscle.chest': 'Chest',
  'muscle.front_shoulders': 'Front shoulders',
  'muscle.side_shoulders': 'Side shoulders',
  'muscle.rear_shoulders': 'Rear shoulders',
  'muscle.biceps': 'Biceps',
  'muscle.triceps': 'Triceps',
  'muscle.forearms': 'Forearms',
  'muscle.quads': 'Quads',
  'muscle.glutes': 'Glutes',
  'muscle.hamstrings': 'Hamstrings',
  'muscle.inner_thighs': 'Inner thighs',
  'muscle.calves': 'Calves',
  // App copy, new for sign-off: Settings › Gym, the figure's body (a display preference, bodyFigureSetting.ts).
  'settings.bodyFigure': 'Body figure',
  // App copy, new for sign-off: under it.
  'settings.bodyFigure.sub': 'The outline in your session review',
  // App copy, new for sign-off: the two choices.
  'settings.bodyFigure.male': 'Male',
  'settings.bodyFigure.female': 'Female',

  // The recovery hint's line on the gym day and Today's gym card (P11; the line, "Go lighter today",
  // "Why?" and "Not today" are App 2's recoveryCopy). Words only: no numbers, scores or diagnosis.
  'recovery.lighter.on': 'Going lighter today: a set fewer on each lift. The plan stays as it is.',
  'recovery.lighter.undo': 'Undo',
  'recovery.lighter.undo.a11y': 'Back to the full session',
  'recovery.lighter.a11y.hint': 'Takes a set off each lift today only. The plan stays as it is.',
  'recovery.why.a11y.hint': 'Opens what this hint compares',
  'recovery.notToday.a11y.hint': 'Hides this until tomorrow',

  // Music buttons (media controls level 1): a device setting, off by default; three icon-only
  // buttons in the rest bar, a running warm-up or finisher, and the incline walk.
  // App copy, new for sign-off: the Settings › Gym switch and its one-line description.
  'settings.music': 'Music buttons on gym screens',
  'settings.music.sub': "Play, pause and skip for the music app you're using",
  // App copy, new for sign-off: the buttons' spoken labels (they show only an icon).
  'music.previous': 'Previous track',
  'music.playPause': 'Play or pause',
  'music.next': 'Next track',

  // Vibrate when you tick a set: a device setting, on by default; one light pulse when a working
  // set is ticked by tap on the gym day (gym/haptics.ts).
  // App copy, new for sign-off: the Settings › Gym switch and its one-line description.
  'settings.tickVibrate': 'Vibrate when you tick a set',
  'settings.tickVibrate.sub': 'A short buzz when a set is done',

  // The optional core and stretch extra (gym-extras.md §1, option A): a guide, never logged. It says
  // what it is (extra core work, feeling looser, optional), never what it fixes (health-copy §10).
  // App copy, new for sign-off: the gym day's row after the finisher ({min} is EXTRA_MINUTES).
  'extra.row': 'Extra: core and stretch · about {min} min',
  // App copy, new for sign-off: the row's sub-line (PM wording).
  'extra.row.sub': "Optional. Doesn't count as a session.",
  // App copy, new for sign-off: the row's spoken label, both lines.
  'extra.row.a11y': "Extra: core and stretch, about {min} minutes. Optional. Doesn't count as a session.",
  // App copy, new for sign-off: the flow's top bar and its place in the moves.
  'extra.title': 'Core and stretch',
  'extra.progress': '{n} of {total}',
  // App copy, new for sign-off: under the first move only, what this is.
  'extra.about': 'Optional extra core work, and a few stretches to feel looser.',
  // App copy, new for sign-off: the dose's spoken label ("2 sets of 20 to 30 seconds").
  'extra.dose.sets.a11y': '{n} sets of {dose}',
  'extra.seconds.a11y': 'seconds',
  // App copy, new for sign-off: a set's label, and a side of a per-side hold.
  'extra.set': 'Set {n} of {sets}',
  'extra.side.left': 'Left side',
  'extra.side.right': 'Right side',
  // App copy, new for sign-off: a one-set hold with no sides (the doorway chest stretch).
  'extra.hold': 'Hold',
  // App copy, new for sign-off: a hold's big button ({s} is the dose's lower bound) and its spoken label.
  'extra.start': 'Start {s} s',
  'extra.start.a11y': 'Start {step}, {s} seconds',
  // App copy, new for sign-off: a running hold's button (ends it early, not counted as done).
  'extra.hold.stop': 'Stop',
  'extra.hold.stop.a11y': 'Stop this hold',
  // App copy, new for sign-off: the countdown's spoken label.
  'extra.left.a11y': '{m:ss} left',
  // App copy, new for sign-off: the polite announcements when a hold starts and ends (not every second).
  'extra.holding': '{step} · holding',
  // App copy, new for sign-off: a step or move done (always with a check icon, never colour alone).
  'extra.stepDone': '{step} · done',
  'extra.moveDone': 'Done',
  // App copy, new for sign-off: a rep move's button per set, and its spoken label.
  'extra.repDone': 'Done',
  'extra.repDone.a11y': 'Done, {step}',
  // App copy, new for sign-off: every screen's buttons.
  'extra.next': 'Next',
  'extra.skip': 'Skip this one',
  'extra.stop': 'Stop here',
  // App copy, new for sign-off: the library's stop rule, word for word (a test pins it), as a link to the stop signs.
  'extra.hurt': 'Stop if it hurts (pain, not just effort)',
  'extra.hurt.a11y.hint': 'Opens the stop signs',
  // App copy, new for sign-off: the end screen.
  'extra.end.title': "That's the extra done",
  'extra.end.moveDone': '{name} · done',
  'extra.end.moveSkipped': '{name} · skipped',
  'extra.end.back.day': 'Back to the gym day',
  'extra.end.back.move': 'Back to Move',

  // App copy, new for sign-off: custom training plans on the phone (training-plans.md §7). Plan and
  // day names are the user's own text: always their own Text, never put into these strings.
  'plans.title': 'Your plan',
  'plans.builtIn': 'Built-in plan',
  'plans.builtIn.sub': "Nokaru's 12-week machine plan",
  'plans.inUse': 'In use',
  'plans.cantRun': 'Update Nokaru to use this plan',
  'plans.view': 'View plan',
  'plans.note': 'A switch applies from your next workout. A workout already open keeps its sets.',
  'plans.web': 'You can also build and edit plans on the web.',
  'plans.switched': 'Plan switched. It applies from your next workout.',
  'plans.gone': "This plan isn't on this phone any more.",
  'plans.off': 'Training plans are not available yet.',
  'plans.week': 'Week {week} of {weeks}',
  'plans.week.prev': 'Previous week',
  'plans.week.next': 'Next week',
  'plans.lighter': 'Lighter week: one set fewer on each lift, no optional sets',
  'plans.next': 'Next workout, week {week}',
  'plans.beyond': 'Past the last week: the plan stays on week {week}.',
  'plans.day': 'Day {n}',
  'plans.sets': '{n} {setsWord}',
  'plans.optional': '+ {n} optional',
  'plans.reps': '{min}–{max} reps',
  'plans.repsOne': '{n} reps',
  'plans.rest': '{rest} rest',
  'plans.syncing': 'Added on this phone · waiting to sync',

  // App copy, new for sign-off: the plan library (training-plans.md §7, plan-tree.md). A template's
  // name, summary and equipment line are bundled text, shown as written.
  'library.title': 'Plan library',
  'library.open': 'Browse plans',
  'library.open.sub': 'Start a ready-made plan',
  'library.level.beginner': 'Beginner',
  'library.level.intermediate': 'Intermediate',
  'library.level.advanced': 'Advanced',
  'library.level.any': 'Any level',
  'library.meta': '{days} days a week · {weeks} weeks',
  'library.use': 'Use this plan',
  'library.add': 'Add to my plans',
  'library.inPlans': 'In your plans',
  'library.inUse': 'In your plans · in use',
  'library.used': 'Plan added. It applies from your next workout.',
  'library.added': 'Plan added to your plans.',
  'library.switched': 'Plan switched. It applies from your next workout.',
  'library.full': 'You have 20 plans, the most there can be. Delete one on the web to add another.',
  'library.failed': "Couldn't add that plan · try again",
  'library.missing': "That plan isn't in this version of Nokaru.",
  'library.next': 'Leads on to',
  'library.note': 'Plans from the library start as they are. To change one, open it in Your plan and choose Edit.',

  // App copy, new for sign-off: the plan editor (training-plans.md §7a, #1002). Plan, day and lift
  // names never go into these strings: they're shown in their own Text, or as a screen reader's
  // name for a row ("Move {name} up" is spoken only).
  'planEdit.title.new': 'New plan',
  'planEdit.new': 'New plan',
  'planEdit.new.sub': 'Build your own, or start from a plan in the library',
  'planEdit.new.blank': 'Start from nothing',
  'planEdit.new.blank.sub': 'One day, no lifts yet',
  'planEdit.new.from': 'Start from a library plan',
  'planEdit.new.dayName': 'Day 1',
  'planEdit.open': 'Edit plan',
  'planEdit.wait': 'You can edit this plan once it has synced.',
  'planEdit.cantEdit': 'Update Nokaru to edit this plan.',
  'planEdit.title.edit': 'Edit plan',
  'planEdit.none': 'There is no plan open to edit.',
  'planEdit.name': 'Plan name',
  'planEdit.weeks': 'Weeks',
  'planEdit.weeks.value': '{n} {weeksWord}',
  'planEdit.weeks.less': 'Fewer weeks',
  'planEdit.weeks.more': 'More weeks',
  'planEdit.weeks.floor': 'Week-by-week reps run to week {week}, so the plan keeps at least {week} weeks. Change them on the web.',
  'planEdit.lighter': 'Lighter weeks',
  'planEdit.lighter.hint': 'One set fewer on each lift that week, and no optional sets.',
  'planEdit.lighter.week': 'Week {n}',
  'planEdit.lighter.weekOn': 'Week {n}, lighter',
  'planEdit.load': 'Lighter-week weight',
  'planEdit.load.off': 'Same weight',
  'planEdit.load.value': '{pct}% of the working weight',
  'planEdit.load.less': 'Lighter',
  'planEdit.load.more': 'Heavier',
  'planEdit.days': 'Days',
  'planEdit.day.lifts': '{n} {liftWord} · up to {sets} sets',
  'planEdit.day.noLifts': 'No lifts yet',
  'planEdit.edit': 'Edit',
  'planEdit.up': 'Up',
  'planEdit.down': 'Down',
  'planEdit.remove': 'Remove',
  'planEdit.a11y.edit': 'Edit {name}',
  'planEdit.a11y.up': 'Move {name} up',
  'planEdit.a11y.down': 'Move {name} down',
  'planEdit.a11y.remove': 'Remove {name}',
  'planEdit.day.add': 'Add a day',
  'planEdit.day.newName': 'Day {n}',
  'planEdit.own': 'Editing makes this your own plan',
  'planEdit.save': 'Save plan',
  'planEdit.cancel': 'Cancel',
  'planEdit.saved': 'Plan saved. Changes apply from your next workout.',
  'planEdit.issue.name': 'Give the plan a name to save it',
  'planEdit.issue.dayName': 'Give day {n} a name to save it',
  'planEdit.issue.noLifts': 'Day {n} needs a lift to save it',
  'planEdit.issue.cap': 'Day {n} has {sets} sets in week {week}; the most is 60',
  'planEdit.issue.day': 'Something in day {n} can’t be saved yet',
  'planEdit.issue.plan': 'Something in the plan can’t be saved yet',
  'planEdit.tooMany': 'You have 20 plans, the most there can be. Delete one to save a new one.',
  'planEdit.changed': 'This plan changed on another device. Reload it to see the latest.',
  'planEdit.reload': 'Reload',
  'planEdit.failed': 'The plan couldn’t be saved · try again',
  'planDay.title': 'Edit day',
  'planDay.gone': 'This day isn’t in the plan any more.',
  'planDay.name': 'Day name',
  'planDay.warmup': 'Warm-up',
  'planDay.finisher': 'Finisher',
  'planDay.minutes': '{n} min',
  'planDay.warmup.less': 'Shorter warm-up',
  'planDay.warmup.more': 'Longer warm-up',
  'planDay.finisher.less': 'Shorter finisher',
  'planDay.finisher.more': 'Longer finisher',
  'planDay.lifts': 'Lifts',
  'planDay.super': 'In a superset',
  'planDay.superHint': 'Moves that would split a superset are made on the web.',
  'planDay.weekly': 'Changes week by week · on the web',
  'planDay.add': 'Add a lift',
  'planDay.full': '14 lifts is the most for one day.',
  'planDay.cap': 'Up to {sets} of 60 sets a workout, warm-ups included',
  'planLift.done': 'Done',
  'planLift.weekly': 'This lift changes week by week (set on the web), so these may not apply every week.',
  'planLift.sets': 'Sets',
  'planLift.sets.less': 'Fewer sets',
  'planLift.sets.more': 'More sets',
  'planLift.optional': 'Optional sets',
  'planLift.optional.none': 'None',
  'planLift.optional.less': 'Fewer optional sets',
  'planLift.optional.more': 'More optional sets',
  'planLift.reps': 'Reps',
  'planLift.reps.low': 'Fewest',
  'planLift.reps.high': 'Most',
  'planLift.repMin.less': 'Fewer reps at the low end',
  'planLift.repMin.more': 'More reps at the low end',
  'planLift.repMax.less': 'Fewer reps at the high end',
  'planLift.repMax.more': 'More reps at the high end',
  'planLift.rest': 'Rest',
  'planLift.rest.less': 'Shorter rest',
  'planLift.rest.more': 'Longer rest',
  'planLift.warmup': 'Warm-up sets',
  'planLift.warmup.sub': 'Two lighter sets before the first working set',
  'planLift.progression': 'How it goes up',
  'planLift.progression.double': 'Reps, then weight',
  'planLift.progression.reps': 'Reps only',
  'planLift.progression.none': 'Stays the same',
  'planLift.start': 'Start weight',
  'planLift.start.none': 'Set a start weight',
  'planLift.start.set': 'Set a start weight',
  'planLift.start.a11y': 'Start weight, {weight}. Change it',
  'planLift.start.clear': 'No start weight',
  'planLift.start.title': 'Start weight',
  'planLift.unit': 'In {unit}',
  'planLift.note': 'Note',

  // The desk break (gym-extras.md §2, option A without the ladder or a count): a short walk, then
  // optional extras. Never logged. It's about moving and feeling looser, never what it fixes
  // (health-copy §10). Its move screens reuse the extra's words (set, side, hold, Skip this one,
  // Stop here, the hurt link).
  // App copy, new for sign-off: Move's entry, and its spoken label.
  'break.row': 'Desk break · 2–5 min',
  'break.row.a11y': 'Desk break, 2 to 5 minutes. A short walk, then extras if you like.',
  // App copy, new for sign-off: the flow's top bar.
  'break.title': 'Desk break',
  // App copy, new for sign-off: step 1, the walk ({min} is BREAK_WALK_MINUTES).
  'break.walk.title': 'Walk for a few minutes',
  'break.walk.why': 'Long sitting adds up. Short walks help.',
  'break.walk.start': 'Start {min} min',
  'break.walk.start.a11y': 'Start a {min} minute walk',
  // App copy, new for sign-off: ends the walk early (no vibration).
  'break.walk.back': "I'm back",
  'break.walk.back.a11y': "I'm back, end the walk",
  // App copy, new for sign-off: the polite announcements when the walk starts and ends (not every second).
  'break.walk.started': 'Walk started',
  'break.walk.ended': 'Walk done',
  // App copy, new for sign-off: the walk's end notification on a locked screen (gym-timer channel, no values).
  'break.walk.notif.title': 'Walk done',
  'break.walk.notif.body': 'Back to your desk, or try an extra.',
  // App copy, new for sign-off: step 2, the optional extras.
  'break.extras.title': 'Extras, if you like',
  'break.extras.about': 'Pick any, or none. Each one opens on its own.',
  // App copy, new for sign-off: an extra's row, spoken ("Incline push-up, 1 to 2 sets, stop with a few left").
  'break.extras.row.a11y': '{name}, {dose}',
  // App copy, new for sign-off: the extras step's way out, and its spoken label.
  'break.extras.done': 'Done',
  'break.extras.done.a11y': 'Done, finish the break',
  // App copy, new for sign-off: a move screen's way back to the extras.
  'break.move.back': 'Back to extras',
  // App copy, new for sign-off: the incline push-up's dose (the ladder's target: up to 12, 2–3 left), per set, spoken.
  'break.pushup.dose': '1–2 sets of up to 12, stop with 2–3 left',
  'break.pushup.set': 'up to 12, stop with 2–3 left',
  'break.pushup.dose.a11y': '1 to 2 sets of up to 12, stop with 2 to 3 left',
  // App copy, new for sign-off: the extras step while the readiness check is held or unanswered (no push-up row).
  'break.pushup.held': 'Push-ups come back once the readiness check clears you.',
  // App copy, new for sign-off: the push-up ladder's six surfaces (gym-extras §2): name, where, and "Next time: try …".
  'break.ladder.wall.name': 'Wall push-up',
  'break.ladder.wall.where': 'Hands on a wall at shoulder height, feet back, body in one straight line.',
  'break.ladder.wall.next': 'the wall',
  'break.ladder.counter.name': 'Counter push-up',
  'break.ladder.counter.where': 'Hands on a kitchen counter, just wider than your shoulders, body in one straight line.',
  'break.ladder.counter.next': 'the counter',
  'break.ladder.desk.name': 'Desk push-up',
  'break.ladder.desk.where': "Hands on the edge of a desk that won't move, body in one straight line.",
  'break.ladder.desk.next': 'the desk',
  'break.ladder.bench.name': 'Bench push-up',
  'break.ladder.bench.where': 'Hands on a sturdy bench braced against a wall. Never a chair on wheels.',
  'break.ladder.bench.next': 'the braced bench',
  'break.ladder.knees.name': 'Knee push-up',
  'break.ladder.knees.where': 'Knees and hands on the floor, a straight line from knees to head.',
  'break.ladder.knees.next': 'the floor, on your knees',
  'break.ladder.floor.name': 'Floor push-up',
  'break.ladder.floor.where': 'Hands and toes on the floor, body in one straight line.',
  'break.ladder.floor.next': 'the floor',
  // App copy, new for sign-off: the cue's second half, the same on every surface.
  'break.ladder.cue': 'Lower your chest and push back up.',
  // App copy, new for sign-off: the surface line on the push-up screen, and its link to change it (text, never colour only).
  'break.ladder.step': 'Step {n} of {total}',
  'break.ladder.change': 'Change surface',
  'break.ladder.change.a11y': 'Change surface, now {name}',
  'break.ladder.pick.title': 'Pick a surface',
  'break.ladder.pick.now': '{name} · now',
  // App copy, new for sign-off: under the surface line when Claude set the rung (profile.md `pushupRung`, #694).
  'break.ladder.byClaude': 'Changed by Claude',
  // App copy, new for sign-off: after the sets, the plan's rule as a question with three answers.
  'break.ladder.ask': 'How did the sets go?',
  'break.ladder.up': '12 on every set, 2–3 left',
  'break.ladder.same': 'Not yet',
  'break.ladder.down': 'Under 8 on a set',
  // App copy, new for sign-off: the answer's line for next time.
  'break.ladder.next.up': 'Next time: try {next}',
  'break.ladder.next.top': "Next time: the floor again. That's the last step.",
  'break.ladder.next.same': 'Next time: {next} again',
  'break.ladder.next.down': 'Next time: back to {next}',
  // App copy, new for sign-off: the end.
  'break.end.title': 'Break done',
  'break.end.back': 'Back to Move',

} as const;

export type CopyKey = keyof typeof copy;

/** "1 set" / "2 sets". */
export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** `{liftWord}` for summary.skipped: "1 lift" / "2 lifts" (brief §4.4, same helper as `{setsWord}`). */
export function liftWord(n: number): string {
  return plural(n, 'lift', 'lifts');
}

/** `{warmupWord}` for count.warmups: "1 warm‑up" / "2 warm‑ups" (non-breaking hyphens). */
export function warmupWord(n: number): string {
  return plural(n, 'warm\u2011up', 'warm\u2011ups');
}

/** A sets line with the warm-ups done after it ("4 of 12 sets · 2 warm-ups"); the line alone with none. */
export function withWarmups(line: string, warmups: number): string {
  return warmups > 0 ? `${line} · ${fmt('count.warmups', { n: warmups, warmupWord: warmupWord(warmups) })}` : line;
}

/** Fill `{name}` placeholders. */
export function fmt(key: CopyKey, vars: Record<string, string | number> = {}): string {
  return copy[key].replace(/\{([^}]+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** The library's stop-sign ids (STOP_SIGN_IDS in library.ts) → copy deck keys, in display order. */
export const stopSignKeys: Record<string, CopyKey[]> = {
  'stop.cardiac': ['stop.cardiac', 'stop.emergency'],
  'care.rhabdo': ['stop.rhabdo'],
  'see.joint': ['stop.joint'],
  'note.statin': ['stop.statin'],
};
