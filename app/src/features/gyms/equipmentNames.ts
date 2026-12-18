/**
 * One naming source for equipment families (PM carry-in, PR 11). The checklist, the plan
 * preview, the swap sheet and the gym day's cardio lines all name a family here, so a
 * machine reads the same everywhere:
 *  - the shared `EQUIPMENT_DATA.labels` first, where a choice has one (today only the
 *    brisk walk, `cardio.fallback`);
 *  - the cardio machines by the gym day's own word (`cardio.machine.*`, as in the deck's
 *    "5 min easy bike"), capitalised when it stands alone: "Bike", never "Exercise bike";
 *  - the other families by brief §2.2's shortened names;
 *  - anything else (a newer server's family) as "Other equipment" (`equip.other`), never
 *    its raw id.
 */
import { EQUIPMENT_DATA, EQUIPMENT_FAMILIES, type CardioSelection, type EquipmentFamily } from '@nokaru/shared';

import { copy, type CopyKey } from '@/features/gym/copy';
import { gymsCopy } from './copy';

/** The gym day's words for its cardio machines ({machine} in the warm-up and finisher lines). */
const CARDIO_KEYS: Partial<Record<EquipmentFamily, CopyKey>> = {
  bike: 'cardio.machine.bike',
  elliptical: 'cardio.machine.elliptical',
  treadmill: 'cardio.machine.treadmill',
};

/** Brief §2.2's shortened names for the rest. */
const NAMES: Partial<Record<EquipmentFamily, string>> = {
  'leg-press': 'Leg press machine',
  'chest-press': 'Chest press machine',
  'seated-row': 'Seated row machine',
  'lat-pulldown': 'Lat pulldown machine',
  'leg-curl': 'Leg curl machine',
  'shoulder-press': 'Shoulder press machine',
  'assisted-pullup': 'Assisted pull-up / dip machine',
  cable: 'Cable station',
  dumbbells: 'Dumbbells',
  bench: 'Weight bench',
  bands: 'Resistance bands',
  // The lift library's families (lift-library.md §2), shortened like the rest
  barbell: 'Barbell',
  rack: 'Squat or power rack',
  smith: 'Smith machine',
  'ez-bar': 'EZ curl bar',
  kettlebells: 'Kettlebells',
  'pullup-bar': 'Pull-up bar',
  'dip-station': "Dip station / captain's chair",
  'hack-squat': 'Hack squat machine',
  'leg-extension': 'Leg extension machine',
  'calf-raise': 'Calf raise machine',
  'hip-abductor': 'Hip abductor machine',
  'hip-adductor': 'Hip adductor machine',
  'back-extension': 'Back extension bench',
  'pec-deck': 'Pec deck / rear-delt fly',
  'preacher-curl': 'Preacher curl bench',
  // The plan tree's (Research's names, #902)
  'trap-bar': 'Trap bar (hex bar)',
  landmine: 'Landmine holder',
  'incline-chest-press': 'Incline chest press machine',
  'chest-supported-row': 'Chest-supported row or T-bar row machine',
  'hip-thrust': 'Hip thrust or glute drive machine',
  'ab-wheel': 'Ab wheel',
};

const LABELS = EQUIPMENT_DATA.labels as Readonly<Record<string, { copyKey: string; text: string }>>;

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const has = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.prototype.hasOwnProperty.call(o, k);

/**
 * A family (or a shared choice such as `brisk-walk-or-march`) in words. Standalone it starts
 * with a capital ("Bike", "Leg press machine"); `inSentence` lower-cases the first letter for
 * use inside a line ("easy bike", "other equipment").
 */
export function equipmentName(id: string, opts: { inSentence?: boolean } = {}): string {
  let name: string;
  if (has(LABELS, id)) {
    const l = LABELS[id];
    name = has(copy, l.copyKey) ? copy[l.copyKey as CopyKey] : l.text;
  } else if (has(CARDIO_KEYS, id) && CARDIO_KEYS[id]) {
    name = upperFirst(copy[CARDIO_KEYS[id]!]);
  } else if (has(NAMES, id) && NAMES[id]) {
    name = NAMES[id]!;
  } else {
    name = gymsCopy['equip.other'];
  }
  return opts.inSentence ? lowerFirst(name) : name;
}

/** Every shared family's name, for screens that list them all (the checklist, the swap sheet). */
export const FAMILY_LABELS: Record<EquipmentFamily, string> = Object.fromEntries(
  EQUIPMENT_FAMILIES.map((f) => [f, equipmentName(f)]),
) as Record<EquipmentFamily, string>;

/** A cardio pick's words: "—" for none, else equipmentName (the brisk walk, a machine, or generic). */
export function cardioName(c: CardioSelection): string {
  return c.equipment === null ? '—' : equipmentName(c.equipment);
}

/** Whether a cardio pick is one of the gym day's machines (it then fills {machine}). */
export function isCardioMachine(id: string | null): boolean {
  return id !== null && has(CARDIO_KEYS, id) && CARDIO_KEYS[id] !== undefined;
}
