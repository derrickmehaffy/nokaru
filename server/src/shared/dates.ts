export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

/**
 * The wall-clock parts of `d` in the IANA zone `tz`, from Intl (available in Hermes and Node).
 * `hourCycle: 'h23'` keeps midnight as 0, not 24.
 */
const partsIn = (d: Date, tz: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
  };
};

/** The calendar date (`YYYY-MM-DD`) that the instant `d` falls on in `tz`. */
export const localDateOf = (d: Date, tz: string): string => {
  const { year, month, day } = partsIn(d, tz);
  return `${year}-${month}-${day}`;
};

/**
 * The Monday (`YYYY-MM-DD`) of the ISO week a calendar date falls in: the week a check-in's `weekOf`
 * names. Pure calendar arithmetic, no time zone: pass a local date.
 */
export const mondayOf = (localDate: string): string => {
  const [y, m, d] = localDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - sinceMonday * 86_400_000).toISOString().slice(0, 10);
};

/** Minutes after local midnight at which each slot ends: before 10:30, 15:00, 21:00. */
const CUT_OFFS: Array<[number, Slot]> = [
  [10 * 60 + 30, 'breakfast'],
  [15 * 60, 'lunch'],
  [21 * 60, 'dinner'],
];

/** The meal slot a meal eaten at `d` defaults to, by the local time in `tz`. */
export const defaultSlot = (d: Date, tz: string): Slot => {
  const { hour, minute } = partsIn(d, tz);
  const minutes = hour * 60 + minute;
  for (const [end, slot] of CUT_OFFS) if (minutes < end) return slot;
  return 'snack';
};
