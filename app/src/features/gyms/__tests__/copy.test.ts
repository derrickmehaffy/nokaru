/**
 * The phase 2 copy (task D1), verbatim from the phase 2 UX brief §4
 * (docs/research/library/22-phase2-app-ux.md). Where the brief lists button labels in
 * parentheses or as "a / .b" pairs, each label is its own key.
 */
import { copy, fmt, liftWord } from '@/features/gym/copy';
import { gfmt, gymsCopy } from '@/features/gyms/copy';

// Brief §4.1 My gyms.
const GYMS: Record<string, string> = {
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
  'gyms.firstRun.body': 'Pick what\'s there. You can change it any time.',
  'gyms.firstRun.skip': 'Skip for now',
  'gyms.summary.custom': 'Custom (from {preset})',
  'gyms.preview.title': "What you'll do here",
  'gyms.preview.lifts': '{n} of 6 lifts on their usual machine',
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
};

// Brief §4.2 Hours.
const HOURS: Record<string, string> = {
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
};

// Brief §4.3 Equipment.
const EQUIP: Record<string, string> = {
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
  'equip.bandsTip': 'A cheap band set covers the 3 skipped lifts.',
  'equip.notHere.confirm': 'Remove {family} from {gym}?',
  'equip.notHere.confirm.yes': 'Remove',
  'equip.notHere.confirm.no': 'Keep',
  'equip.notHere.done': 'Updated {gym}.',
  'equip.notHere.addGym': 'Set up your gym so Nokaru remembers this.',
};

// Brief §4.4 Session.
const SESSION: Record<string, string> = {
  'session.gym.chip': 'At {gym}',
  'session.gym.none': 'Add your gym',
  'session.gym.pick': 'Where are you training today?',
  'session.gym.useFor': 'Use {gym} for:',
  'session.gym.thisSession': 'This session',
  'session.gym.until': 'Until {date}',
  'session.gym.trip': 'Using {gym} until {date} · End trip',
  'session.gym.locked': "The gym is set once you've logged a set.",
  'lift.swap': 'Busy or not here? Swap',
  'lift.swap.instead': 'Instead of {machine}',
  'lift.swap.reason.busy': 'Busy right now',
  'lift.swap.reason.missing': 'Not at this gym',
  'lift.swap.needs': 'Needs: {equipment}',
  'lift.swap.later': 'Do later',
  'lift.swap.none': 'Nothing else free here right now. Skip this one for today.',
  'lift.swap.skip': 'Skip',
  'lift.swap.wait': 'Wait',
  'lift.skip.row': '{machine} · not possible here',
  'lift.skip.change': 'Change equipment',
  'lift.last.otherGym': 'Last time: {weight} × {reps} at {gym}',
  'summary.skipped': '{n} {liftWord} not possible here',
  'cardio.incline.unavailable': 'No treadmill here. Do the finisher instead; your walk picks up next time.',
  'cardio.incline.capped': 'This treadmill tops out at {n} %. Same time, {n} % today.',
};

describe('phase 2 copy', () => {
  it('gyms copy has every key from brief §4.1–§4.3 verbatim', () => {
    for (const [k, v] of Object.entries({ ...GYMS, ...HOURS, ...EQUIP })) {
      expect([k, gymsCopy[k as keyof typeof gymsCopy]]).toEqual([k, v]);
    }
  });

  it('gym copy has every key from brief §4.4 verbatim', () => {
    for (const [k, v] of Object.entries(SESSION)) {
      expect([k, copy[k as keyof typeof copy]]).toEqual([k, v]);
    }
  });

  it('lift.swap reads "Busy or not here? Swap"', () => {
    expect(copy['lift.swap']).toBe('Busy or not here? Swap');
  });

  it('liftWord: 1 lift, 2 lifts', () => {
    expect(liftWord(1)).toBe('lift');
    expect(liftWord(2)).toBe('lifts');
    expect(liftWord(0)).toBe('lifts');
    expect(fmt('summary.skipped', { n: 1, liftWord: liftWord(1) })).toBe('1 lift not possible here');
    expect(fmt('summary.skipped', { n: 3, liftWord: liftWord(3) })).toBe('3 lifts not possible here');
  });

  it('gfmt fills placeholders and leaves unknown ones', () => {
    expect(gfmt('gyms.default.set', { gym: 'Downtown' })).toBe('Downtown is your default.');
    expect(gfmt('gyms.summary.custom')).toBe('Custom (from {preset})');
  });

  it('copy is calm: no exclamation marks in the phase 2 copy', () => {
    const all = [...Object.values(gymsCopy), ...Object.keys(SESSION).map((k) => copy[k as keyof typeof copy])];
    for (const s of all) expect(s).not.toMatch(/!/);
  });
});
