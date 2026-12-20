/**
 * Every user-facing "My gyms", hours and equipment string: the phase 2 UX brief §4.1–§4.3
 * (docs/research/library/22-phase2-app-ux.md; the keys are in copy-deck-gym.md),
 * verbatim. `{name}` marks a variable; fill it with gfmt().
 *
 * Where the brief puts a dialog's buttons in parentheses ("(Switch / Keep mine)") or
 * lists sibling keys as "a / .b", each label is its own key here (`….yes` / `….no`).
 * Keys marked "added" are not in the brief.
 */
export const gymsCopy = {
  // §4.1 My gyms
  'gyms.title': 'My gyms',
  'gyms.empty': 'No gyms yet. The plan uses standard gym machines until you add one.',
  'gyms.empty.cta': 'Add your gym',
  'gyms.add.title': 'Add a gym',
  'gyms.name.label': 'Name',
  'gyms.name.placeholder': 'e.g. "Downtown" or "Hotel"',
  'gyms.name.error': 'Give it a name so you can tell it apart.',
  'gyms.preset.label': "What's there",
  'gyms.makeDefault': 'Make this my default',
  'gyms.save': 'Save',
  'gyms.checkEquipment': 'Check equipment',
  'gyms.default.set': '{gym} is your default.',
  'gyms.default.moved': '{gym} is now your default · Change',
  'gyms.limit': "You've reached 20 gyms. Delete one to add another.",
  'gyms.firstRun.title': 'Where do you train?',
  'gyms.firstRun.body': "Pick what's there. You can change it any time.",
  'gyms.firstRun.skip': 'Skip for now',
  'gyms.summary.custom': 'Custom (from {preset})',
  'gyms.preview.title': "What you'll do here",
  'gyms.preview.lifts': '{n} of 6 lifts on their usual machine',
  // At 0 (PM, 2026-11-29): "0 of 6" read harshly on hotel and bodyweight gyms.
  'gyms.preview.lifts.none': 'No lifts on their usual machine here',
  'gyms.location.placeholder': 'e.g. Downtown, next to the grocery store',
  'gyms.notes.help': "Don't store door codes or membership numbers here.",
  'gyms.checkIn.label': 'How you check in',
  'gyms.checkIn.help': 'Nokaru saves how you check in, never the code or card number.',
  'gyms.checkIn.reminder': 'Check in: {method}',
  'gyms.membership.title': 'Membership',
  'gyms.membership.plan': 'Plan or tier',
  'gyms.membership.cost': 'Cost per month',
  'gyms.membership.renews': 'Renews {date}',
  'gyms.delete.confirm': 'Delete {gym}? Past sessions stay in your history.',
  'gyms.delete.yes': 'Delete',
  'gyms.delete.inUse': "You're in a session at {gym}. It'll still save. Delete anyway?",
  'gyms.deleted.label': 'A gym you removed',
  'gyms.none.label': 'No gym set',
  'gyms.saveFailed': "Couldn't save that. Check the highlighted field and try again.",
  // added (D2): a gym with no preset; the Add row and FAB; the row menu and its words for
  // screen readers; the delete dialog's other button; the picker behind "· Change"
  // (gyms.default.moved is split at " · " into the toast and its action).
  'gyms.summary.customNoPreset': 'Custom',
  'gyms.add.row': 'Add a gym',
  'gyms.row.default': 'default',
  'gyms.row.more': 'More options for {gym}',
  'gyms.delete.no': 'Cancel',
  'gyms.default.pick': 'Choose your default gym',
  // added (D4): the detail screen's section labels, its one-line "Add …" prompts, the
  // delete row, the membership editor's extra labels, the check-in methods (brief §1.8)
  // and the date stepper.
  'gyms.location.label': 'Location',
  'gyms.notes.label': 'Notes',
  'gyms.membership.add': 'Add membership',
  'gyms.checkIn.add': 'Add how you check in',
  'gyms.location.add': 'Add a location',
  'gyms.notes.add': 'Add notes',
  'gyms.delete.row': 'Delete gym',
  'gyms.membership.costValue': '{cost} a month',
  'gyms.membership.currency': 'Currency',
  'gyms.membership.renewal': 'Renewal date',
  'gyms.checkIn.app': 'App',
  'gyms.checkIn.card': 'Card',
  'gyms.checkIn.keyFob': 'Key fob',
  'gyms.checkIn.code': 'Code',
  'gyms.checkIn.frontDesk': 'Front desk',
  'gyms.checkIn.other': 'Other',
  'gyms.checkIn.notSet': 'Not set',
  'date.set': 'Set a date',
  'date.clear': 'Clear date',
  'date.month': 'Month',
  'date.day': 'Day',
  'date.year': 'Year',
  'date.earlier': 'Earlier {part}',
  'date.later': 'Later {part}',

  // §4.2 Hours
  'hours.title': 'Hours',
  'hours.empty': 'Add hours to see "open until" on gym days.',
  'hours.state.hours': 'Hours',
  'hours.state.closed': 'Closed',
  'hours.state.unknown': 'Not sure',
  'hours.add': '+ Add hours',
  'hours.copy.weekdays': 'Copy to weekdays',
  'hours.copy.all': 'Copy to every day',
  'hours.24h': 'Open 24 hours',
  'hours.pastMidnight': 'Open past midnight',
  'hours.midnight': 'Midnight (end of day)',
  'hours.error.order': 'Closing time needs to be after opening.',
  'hours.error.overlap': 'These hours overlap. Adjust one of them.',
  'hours.error.tooMany': 'Up to 3 sets of hours a day.',
  'hours.chip.openUntil': 'Open until {time}',
  'hours.chip.closingSoon': 'Closes in {n} min',
  'hours.chip.opensAt': 'Opens at {time}',
  'hours.chip.closedToday': 'Closed today',
  'hours.chip.24h': 'Open 24 hours',
  'hours.holiday.label': 'Holiday hours',
  'hours.holiday.placeholder': 'e.g. "Closed Thanksgiving, short hours Dec 24"',
  // added (F2): the time steppers' labels and buttons; "+ Add hours" said without the
  // plus; removing an interval; the Holiday hours prompt on the detail; the list row's ⓘ.
  'hours.open.label': 'Opens',
  'hours.close.label': 'Closes',
  'hours.open.earlier': 'Earlier opening',
  'hours.open.later': 'Later opening',
  'hours.close.earlier': 'Earlier closing',
  'hours.close.later': 'Later closing',
  'hours.add.spoken': 'Add hours',
  'hours.remove': 'Remove these hours',
  'hours.holiday.add': 'Add holiday hours',
  'hours.holiday.for': 'Holiday hours, {gym}',
  // added (F2 review): a 24:00 close in interval labels and the week summary.
  'hours.midnight.short': 'Midnight',
  // added (PM, QA): the chip for a 24:00 close with nothing carrying on past midnight.
  'hours.chip.untilMidnight': 'Open until midnight',

  // §4.3 Equipment
  'equip.title': 'Equipment',
  'equip.preset.replace': 'Switch to {preset}? Your equipment changes will be replaced.',
  'equip.preset.replace.yes': 'Switch',
  'equip.preset.replace.no': 'Keep mine',
  'equip.group.machines': 'Machines',
  'equip.group.free': 'Free weights and stations',
  'equip.group.cardio': 'Cardio',
  'equip.notSure': "I'm not sure what's here",
  'equip.notSure.body': 'That\'s fine. Tap "Not here" in a session and Nokaru will update this.',
  'equip.attr.notSure': 'Not sure',
  'equip.legCurl.label': 'Seated, lying or both?',
  'equip.dumbbells.label': 'Heaviest pair',
  'equip.bench.label': 'Adjusts to upright?',
  'equip.treadmill.label': 'Highest incline',
  // App copy, new for sign-off (lift library, 1.9): the new families' attribute rows.
  'equip.rack.label': 'Safety arms or pins that catch the bar?',
  'equip.kettlebells.label': 'Heaviest kettlebell',
  'equip.calfRaise.label': 'Standing, seated or both?',
  'equip.bandsTip': 'A cheap band set covers the 3 skipped lifts.',
  'equip.notHere.confirm': 'Remove {family} from {gym}?',
  'equip.notHere.confirm.yes': 'Remove',
  'equip.notHere.confirm.no': 'Keep',
  'equip.notHere.done': 'Updated {gym}.',
  'equip.notHere.addGym': 'Set up your gym so Nokaru remembers this.',
  // added (D3, plan open question 11): the plan line under each preset card. The first
  // three and `some` are the brief §2.1 table's lines; `mixed` is new (a custom profile).
  'equip.plan.allMain': 'All 6 lifts on their usual machines',
  'equip.plan.dumbbells': 'All 6 lifts, using dumbbell versions',
  'equip.plan.bodyweightBands': 'All 6 lifts, using bodyweight and bands',
  'equip.plan.mixed': 'All 6 lifts, some using other equipment',
  'equip.plan.some': '{n} of 6 lifts; the rest are skipped',
  // added (E2): no lift possible (unreachable with today's data, since three slots have a
  // floor exercise, but never "0 of 6 lifts; the rest are skipped"); the checklist's
  // attribute choices and stepper words; a family this app doesn't know (brief §6.5); the
  // bands tip's dismiss; the preview's incline row and a slot's options (the warm-up,
  // "Instead of", "not possible here", "Needs:" and no-treadmill lines reuse the gym copy).
  'equip.plan.none': 'None of the 6 lifts are possible here',
  'equip.legCurl.seated': 'Seated',
  'equip.legCurl.lying': 'Lying',
  'equip.legCurl.both': 'Both',
  'equip.bench.yes': 'Yes',
  'equip.bench.no': 'No',
  'equip.dumbbells.less': 'Lighter',
  'equip.dumbbells.more': 'Heavier',
  'equip.treadmill.less': 'Lower',
  'equip.treadmill.more': 'Higher',
  'equip.rack.yes': 'Yes',
  'equip.rack.no': 'No',
  'equip.kettlebells.less': 'Lighter',
  'equip.kettlebells.more': 'Heavier',
  'equip.calfRaise.standing': 'Standing',
  'equip.calfRaise.seated': 'Seated',
  'equip.calfRaise.both': 'Both',
  'equip.other': 'Other equipment',
  'equip.other.kept': 'Kept as it is when you save',
  'equip.bandsTip.dismiss': 'Dismiss tip',
  'equip.needs.adjustableBench': 'Adjustable weight bench',
  'equip.needs.legCurl': 'Leg curl machine ({variant})',
  'gyms.preview.picked': 'Picked for this gym',
  'gyms.preview.possible': 'Possible here',
  'gyms.preview.incline': 'Incline walk',
  'gyms.preview.incline.cap': 'Treadmill, up to {n}%',
  // added (J2): the Settings › Gym switch for gyms.checkIn.reminder (brief §1.8, D12)
  // Renamed (settings audit 2026-12-17, K): it never notifies, so it isn't looked for under Notifications
  'gyms.checkIn.reminder.setting': 'Show how I check in',
  'gyms.checkIn.reminder.sub': 'Shows how you check in on gym days',
  // added (J review): the plan preview's name for an exercise this app doesn't know (never its id)
  'gyms.preview.otherExercise': 'Another exercise',
  // App copy, PM-approved (2026-12-01)
  // added (1.5 plate editor, plates spec §5): the Plate-loaded switch and the sled stepper under a
  // plate-loadable family, the "Plates you have" row and its checklist sheet, and the gym day plate
  // sheet's link to this gym's equipment (unit mismatch).
  'plates.machine': 'Plate-loaded',
  'plates.machine.a11y': '{family}, plate-loaded',
  'plates.base.label': 'Empty weight (sled)',
  'plates.base.hint': "Leave at 0 if you don't know",
  'plates.base.a11y': 'Empty weight, {weight}',
  'plates.base.input.a11y': 'Empty weight in {unit}',
  'plates.base.less': 'Lighter',
  'plates.base.more': 'Heavier',
  'plates.have.title': 'Plates you have',
  'plates.have.none': 'None ticked',
  'plates.have.value': '{sizes} {unit}',
  'plates.have.a11y': 'Plates you have: {sizes}',
  'plates.have.noneSpoken': 'none ticked',
  'plates.unit.label': 'Unit',
  'plates.unit.lb': 'lb',
  'plates.unit.kg': 'kg',
  'plates.unit.lb.a11y': 'Pounds',
  'plates.unit.kg.a11y': 'Kilograms',
  'plates.sizes.max': 'Up to 12 sizes. Untick one to add another.',
  'plates.sizes.help': 'Tick each size you have a pair of.',
  'plates.size': '{size} {unit}',
  'plates.done': 'Done',
  'plates.editLink': 'Change plate sizes',
  'plates.editLink.a11y': "Change plate sizes in your gym's equipment",
  // the equipment screen's one-time note after the plates' unit was switched (sleds were converted)
  'plates.checkSled': 'Check your sled weights',
} as const;

export type GymsCopyKey = keyof typeof gymsCopy;

/** Fill `{name}` placeholders; an unknown one is left as is. */
export function gfmt(key: GymsCopyKey, vars: Record<string, string | number> = {}): string {
  return gymsCopy[key].replace(/\{([^}]+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}
