/**
 * The hours editor, the time stepper, holiday hours and the hours chip on the detail and
 * the list (task F2; phase 2 brief §1.2, §1.4, §1.6, §4.2, §5).
 */
import { Stack } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import { WeeklyHours } from '@nokaru/shared';

import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymHoursRoute from '@/app/settings/gyms/[clientId]/hours';
import GymsLayout from '@/app/settings/gyms/_layout';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { createGym } from '@/features/gyms/data';
import { weekSummary } from '@/features/gyms/HoursEditor';
import { gyms, type GymRow } from '@/features/gyms/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));

const mockLocale = { currencyCode: 'USD' as string | null, firstWeekday: 2 as number | null, uses24hourClock: false as boolean | null };
jest.mock('expo-localization', () => ({
  getLocales: () => [{ currencyCode: mockLocale.currencyCode }],
  getCalendars: () => [{ firstWeekday: mockLocale.firstWeekday, uses24hourClock: mockLocale.uses24hourClock }],
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

let db: Db;
let clockMs: number;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/[clientId]': GymDetailRoute,
  'settings/gyms/[clientId]/hours': GymHoursRoute,
  'settings/gyms/add': () => <Text>Add screen</Text>,
};

/** Monday 2026-11-30 at a local time (the device's zone, whatever the test machine's is). */
const monday = (h: number, m = 0) => new Date(2026, 10, 30, h, m).getTime();

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  Object.assign(mockLocale, { currencyCode: 'USD', firstWeekday: 2, uses24hourClock: false });
  clockMs = monday(12);
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

const iv = (open: string, close: string) => ({ open, close });
/** A gym as stored; hours and holiday notes are set on the row (as a pull would), not through an edit. */
const addGym = (
  name: string,
  { hours, holidayNotes, ...over }: Partial<Parameters<typeof createGym>[1]> & { hours?: WeeklyHours; holidayNotes?: string } = {},
) => {
  clockMs += 1000;
  const g = createGym(db, { name, preset: 'big-box', ...over });
  if (hours === undefined && holidayNotes === undefined) return g;
  db.update(gyms).set({ hours: hours ?? null, holidayNotes: holidayNotes ?? null }).where(eq(gyms.clientId, g.clientId)).run();
  return row(g.clientId);
};
/** As if the gym's create had reached the server: later edits are update ops of their own. */
const synced = (g: GymRow) => {
  db.update(gyms).set({ documentId: `doc-${g.clientId}` }).where(eq(gyms.clientId, g.clientId)).run();
  db.delete(outbox).where(eq(outbox.clientId, g.clientId)).run();
  return g;
};
const row = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
const opsFor = (clientId: string) => listOps(db).filter((o) => o.clientId === clientId);

async function openDetail(g: GymRow) {
  await renderRouter(routes, { initialUrl: '/settings/gyms' });
  if (mockDims.value.width < 600) await fireEvent.press(await screen.findByTestId(`gym-row-${g.clientId}`));
  else await fireEvent.press(within(await screen.findByTestId('gyms-list-pane')).getByTestId(`gym-row-${g.clientId}`));
  expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
}
/** Detail → the Hours row → the editor. */
async function openHours(g: GymRow) {
  await openDetail(g);
  await fireEvent.press(screen.getByTestId('hours-row'));
  expect(await screen.findByTestId(`gym-hours-${g.clientId}`)).toBeOnTheScreen();
}
const day = (d: string) => screen.getByTestId(`hours-day-${d}`);
const saveButton = () => screen.getByRole('button', { name: 'Save' });
const disabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => el.props.accessibilityState?.disabled === true;

describe('Hours editor', () => {
  it('7 day rows, each with Hours, Closed and Not sure', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')], sat: [] } });
    await openHours(g);
    const days = screen.getAllByTestId(/^hours-day-/);
    // The locale starts the week on Monday (expo firstWeekday 2).
    expect(days.map((d) => d.props.testID)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => `hours-day-${d}`));
    for (const d of days) {
      for (const name of ['Hours', 'Closed', 'Not sure']) expect(within(d).getByRole('radio', { name })).toBeOnTheScreen();
    }
    const checked = (d: string, name: string) => within(day(d)).getByRole('radio', { name }).props.accessibilityState?.checked;
    expect(checked('mon', 'Hours')).toBe(true);
    expect(checked('sat', 'Closed')).toBe(true);
    expect(checked('wed', 'Not sure')).toBe(true);
    expect(within(day('mon')).getByRole('button', { name: '6:00 am – 10:00 pm' })).toBeOnTheScreen();
    // Closed is a word, never only a colour: the unknown day has no intervals and no hours text.
    expect(within(day('wed')).queryByRole('button', { name: /am|pm/ })).toBeNull();
  });

  it('the week starts on Sunday when the locale says so', async () => {
    mockLocale.firstWeekday = 1;
    const g = addGym('Downtown');
    await openHours(g);
    expect(screen.getAllByTestId(/^hours-day-/)[0].props.testID).toBe('hours-day-sun');
    // No hours yet: the brief's empty line.
    expect(screen.getByText('Add hours to see "open until" on gym days.')).toBeOnTheScreen();
  });

  it('+ Add hours hides at 3 intervals', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '10:00')] } });
    await openHours(g);
    const add = () => within(day('mon')).queryByRole('button', { name: 'Add hours' });
    expect(within(day('mon')).getByText('+ Add hours')).toBeOnTheScreen();
    await fireEvent.press(add()!);
    expect(within(day('mon')).getByRole('button', { name: '11:00 am – 3:00 pm' })).toBeOnTheScreen();
    await fireEvent.press(add()!);
    expect(within(day('mon')).getByRole('button', { name: '4:00 pm – 8:00 pm' })).toBeOnTheScreen();
    expect(add()).toBeNull();
    // Hours on a "Not sure" day start from 6 am – 10 pm.
    await fireEvent.press(within(day('tue')).getByRole('radio', { name: 'Hours' }));
    expect(within(day('tue')).getByRole('button', { name: '6:00 am – 10:00 pm' })).toBeOnTheScreen();
  });

  it('time steppers move in 15 minutes and offer Midnight (end of day) as 24:00', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('06:00', '23:30')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: '6:00 am – 11:30 pm' }));
    const open = screen.getByTestId('time-open');
    const close = screen.getByTestId('time-close');
    expect(within(open).getByLabelText('Opens, 6:00 am')).toBeOnTheScreen();
    await fireEvent.press(within(open).getByRole('button', { name: 'Later opening' }));
    expect(within(open).getByLabelText('Opens, 6:15 am')).toBeOnTheScreen();
    await fireEvent.press(within(open).getByRole('button', { name: 'Earlier opening' }));
    await fireEvent.press(within(open).getByRole('button', { name: 'Earlier opening' }));
    expect(within(open).getByLabelText('Opens, 5:45 am')).toBeOnTheScreen();
    const later = within(close).getByRole('button', { name: 'Later closing' });
    await fireEvent.press(later);
    expect(within(close).getByLabelText('Closes, 11:45 pm')).toBeOnTheScreen();
    await fireEvent.press(later);
    expect(within(close).getByText('Midnight (end of day)')).toBeOnTheScreen();
    // Nothing after midnight in this stepper; past midnight is its own toggle.
    expect(disabled(within(close).getByRole('button', { name: 'Later closing' }))).toBe(true);
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toEqual({ mon: [iv('05:45', '24:00')] });
  });

  it('the opening stepper stops at 11:45 pm and the closing one at 12:15 am', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('23:30', '24:00')], tue: [iv('00:00', '00:30')] } });
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: '11:30 pm – Midnight' }));
    const open = screen.getByTestId('time-open');
    await fireEvent.press(within(open).getByRole('button', { name: 'Later opening' }));
    expect(within(open).getByLabelText('Opens, 11:45 pm')).toBeOnTheScreen();
    expect(disabled(within(open).getByRole('button', { name: 'Later opening' }))).toBe(true);
    await fireEvent.press(within(day('tue')).getByRole('button', { name: '12:00 am – 12:30 am' }));
    const close = screen.getByTestId('time-close');
    await fireEvent.press(within(close).getByRole('button', { name: 'Earlier closing' }));
    expect(within(close).getByLabelText('Closes, 12:15 am')).toBeOnTheScreen();
    expect(disabled(within(close).getByRole('button', { name: 'Earlier closing' }))).toBe(true);
  });

  it('a 24-hour clock shows 24-hour times', async () => {
    mockLocale.uses24hourClock = true;
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } });
    await openHours(g);
    expect(within(day('mon')).getByRole('button', { name: '06:00 – 22:00' })).toBeOnTheScreen();
  });

  it('an error shows inline and disables Save until fixed', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '12:00')] } });
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: 'Add hours' }));
    // 1 pm – 5 pm; pull its opening back under noon.
    const open = screen.getByTestId('time-open');
    for (let i = 0; i < 5; i++) await fireEvent.press(within(open).getByRole('button', { name: 'Earlier opening' }));
    expect(within(day('mon')).getByText('These hours overlap. Adjust one of them.')).toBeOnTheScreen();
    expect(disabled(saveButton())).toBe(true);
    // No warning glyph and no red: the words in the text colour.
    expect(within(day('mon')).getByText('These hours overlap. Adjust one of them.')).toHaveStyle({ color: tokens.dark.text });
    for (let i = 0; i < 4; i++) await fireEvent.press(within(open).getByRole('button', { name: 'Later opening' }));
    expect(within(day('mon')).queryByText('These hours overlap. Adjust one of them.')).toBeNull();
    expect(disabled(saveButton())).toBe(false);
    // Closing before opening.
    const close = screen.getByTestId('time-close');
    // 5:00 pm back to 12:30 pm, before the 12:45 pm opening.
    for (let i = 0; i < 18; i++) await fireEvent.press(within(close).getByRole('button', { name: 'Earlier closing' }));
    expect(within(day('mon')).getByText('Closing time needs to be after opening.')).toBeOnTheScreen();
    expect(disabled(saveButton())).toBe(true);
  });

  it('open past midnight splits the hours into tomorrow, and says so when tomorrow is full', async () => {
    // Friday starts at 3–4 am so the close reaches 2 am in 8 steps (the stepper doesn't wrap past
    // midnight; from a 6 pm opening it took 84, which crossed Jest's 5 s timeout under load).
    const g = synced(addGym('Downtown', { hours: { fri: [iv('03:00', '04:00')], sat: [iv('08:00', '20:00')], sun: [iv('06:00', '07:00'), iv('08:00', '09:00'), iv('10:00', '11:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('fri')).getByRole('button', { name: '3:00 am – 4:00 am' }));
    // Bring the close round to 2 am: the order error first, then the toggle fixes it.
    const close = screen.getByTestId('time-close');
    const earlier = within(close).getByRole('button', { name: 'Earlier closing' });
    for (let i = 0; i < 8; i++) await fireEvent.press(earlier);
    expect(within(close).getByLabelText('Closes, 2:00 am')).toBeOnTheScreen();
    expect(within(day('fri')).getByText('Closing time needs to be after opening.')).toBeOnTheScreen();
    await fireEvent.press(within(day('fri')).getByRole('switch', { name: 'Open past midnight' }));
    expect(within(day('fri')).getByRole('switch', { name: 'Open past midnight' }).props.accessibilityState.checked).toBe(true);
    expect(within(day('sat')).getByRole('button', { name: '12:00 am – 2:00 am' })).toBeOnTheScreen();
    expect(disabled(saveButton())).toBe(false);
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toMatchObject({ fri: [iv('03:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] });

    // Saturday into a full Sunday is refused, in words.
    await openHours(g);
    await fireEvent.press(within(day('sat')).getByRole('button', { name: '8:00 am – 8:00 pm' }));
    await fireEvent.press(within(day('sat')).getByRole('switch', { name: 'Open past midnight' }));
    expect(within(day('sat')).getByText('Up to 3 sets of hours a day.')).toBeOnTheScreen();
    expect(within(day('sun')).getAllByRole('button', { name: /am|pm/ })).toHaveLength(3);
  });

  it('open past midnight on an ordinary interval adds 12:00 am – 2:00 am tomorrow, or says why not by the toggle', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('18:00', '23:00')], wed: [iv('18:00', '23:00')], thu: [iv('01:00', '05:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: '6:00 pm – 11:00 pm' }));
    await fireEvent.press(within(day('mon')).getByRole('switch', { name: 'Open past midnight' }));
    expect(within(day('mon')).getByRole('button', { name: '6:00 pm – Midnight' })).toBeOnTheScreen();
    expect(within(day('tue')).getByRole('button', { name: '12:00 am – 2:00 am' })).toBeOnTheScreen();
    expect(within(day('tue')).queryByRole('button', { name: '12:00 am – 11:00 pm' })).toBeNull();
    // Wednesday into a Thursday that opens at 1 am: refused, with the error by Wednesday's toggle.
    await fireEvent.press(within(day('wed')).getByRole('button', { name: '6:00 pm – 11:00 pm' }));
    await fireEvent.press(within(day('wed')).getByRole('switch', { name: 'Open past midnight' }));
    expect(within(day('wed')).getByText('These hours overlap. Adjust one of them.')).toBeOnTheScreen();
    expect(within(day('thu')).queryByText('These hours overlap. Adjust one of them.')).toBeNull();
    expect(within(day('wed')).getByRole('switch', { name: 'Open past midnight' }).props.accessibilityState.checked).toBe(false);
    expect(within(day('thu')).getAllByRole('button', { name: /am|pm/ })).toHaveLength(1);
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toEqual({
      mon: [iv('18:00', '24:00')],
      tue: [iv('00:00', '02:00')],
      wed: [iv('18:00', '23:00')],
      thu: [iv('01:00', '05:00')],
    });
  });

  it('moving a past-midnight close off midnight takes tomorrow\'s early part back', async () => {
    const g = synced(addGym('Downtown', { hours: { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('fri')).getByRole('button', { name: '6:00 pm – Midnight' }));
    await fireEvent.press(within(screen.getByTestId('time-close')).getByRole('button', { name: 'Earlier closing' }));
    expect(within(day('fri')).getByRole('button', { name: '6:00 pm – 11:45 pm' })).toBeOnTheScreen();
    expect(within(day('sat')).queryByRole('button', { name: '12:00 am – 2:00 am' })).toBeNull();
    expect(within(day('sat')).getAllByRole('button', { name: /am|pm/ })).toHaveLength(1);
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toEqual({ fri: [iv('18:00', '23:45')], sat: [iv('08:00', '20:00')] });
  });

  it('24 hours stores 00:00–24:00 for the day', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: 'Open 24 hours' }));
    expect(within(day('mon')).getByText('Open 24 hours')).toBeOnTheScreen();
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toEqual({ mon: [iv('00:00', '24:00')] });
  });

  it('Copy to weekdays and Copy to every day sit under the first filled day', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [], wed: [iv('07:00', '21:00')], sat: [iv('08:00', '18:00')] } }));
    await openHours(g);
    // Monday is closed, not filled: the buttons are under Wednesday only.
    expect(within(day('mon')).queryByRole('button', { name: 'Copy to weekdays' })).toBeNull();
    expect(within(day('sat')).queryByRole('button', { name: 'Copy to weekdays' })).toBeNull();
    expect(within(day('wed')).getByRole('button', { name: 'Copy to every day' })).toBeOnTheScreen();
    await fireEvent.press(within(day('wed')).getByRole('button', { name: 'Copy to weekdays' }));
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri']) expect(within(day(d)).getByRole('button', { name: '7:00 am – 9:00 pm' })).toBeOnTheScreen();
    expect(within(day('sat')).getByRole('button', { name: '8:00 am – 6:00 pm' })).toBeOnTheScreen();
    // The buttons follow the first filled day, now Monday.
    expect(within(day('mon')).getByRole('button', { name: 'Copy to every day' })).toBeOnTheScreen();
    await fireEvent.press(within(day('mon')).getByRole('button', { name: 'Copy to every day' }));
    expect(within(day('sun')).getByRole('button', { name: '7:00 am – 9:00 pm' })).toBeOnTheScreen();
  });

  it('on a day that runs to midnight, + Add hours goes before its first hours and the toggle stays put', async () => {
    const g = synced(addGym('Downtown', { hours: { fri: [iv('18:00', '24:00')], sat: [iv('00:00', '02:00'), iv('08:00', '20:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('fri')).getByRole('button', { name: 'Add hours' }));
    // The new one, open for editing, ends where the evening hours start.
    expect(within(day('fri')).getByRole('button', { name: '2:00 pm – 6:00 pm' })).toBeOnTheScreen();
    expect(within(day('fri')).queryByRole('button', { name: '11:45 pm – Midnight' })).toBeNull();
    expect(within(day('fri')).queryByRole('switch', { name: 'Open past midnight' })).toBeNull();
    // The evening interval keeps its toggle, still on.
    await fireEvent.press(within(day('fri')).getByRole('button', { name: '6:00 pm – Midnight' }));
    expect(within(day('fri')).getByRole('switch', { name: 'Open past midnight' }).props.accessibilityState.checked).toBe(true);
    expect(within(day('fri')).queryByText('These hours overlap. Adjust one of them.')).toBeNull();
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toEqual({
      fri: [iv('14:00', '18:00'), iv('18:00', '24:00')],
      sat: [iv('00:00', '02:00'), iv('08:00', '20:00')],
    });
  });

  it('a day with no free time hides + Add hours', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('00:00', '24:00')], tue: [iv('00:00', '05:00'), iv('05:00', '24:00')], wed: [iv('06:00', '22:00')] } });
    await openHours(g);
    expect(within(day('mon')).queryByRole('button', { name: 'Add hours' })).toBeNull();
    expect(within(day('tue')).queryByRole('button', { name: 'Add hours' })).toBeNull();
    expect(within(day('wed')).getByRole('button', { name: 'Add hours' })).toBeOnTheScreen();
  });

  it('Copy to every day copies hours past midnight whole, Saturday into Sunday and Sunday into Monday', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('18:00', '24:00')], tue: [iv('00:00', '02:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: 'Copy to every day' }));
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) {
      expect(within(day(d)).getByRole('button', { name: '12:00 am – 2:00 am' })).toBeOnTheScreen();
      expect(within(day(d)).getByRole('button', { name: '6:00 pm – Midnight' })).toBeOnTheScreen();
    }
    await fireEvent.press(saveButton());
    const saved = row(g.clientId).hours!;
    expect(saved.sun).toEqual([iv('00:00', '02:00'), iv('18:00', '24:00')]);
    expect(saved.mon).toEqual([iv('00:00', '02:00'), iv('18:00', '24:00')]);
    expect(WeeklyHours.safeParse(saved).success).toBe(true);
  });

  it('a copy that would overlap changes nothing and shows the overlap error', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('06:00', '24:00')], tue: [iv('00:00', '07:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: 'Copy to weekdays' }));
    expect(within(day('mon')).getByText('These hours overlap. Adjust one of them.')).toBeOnTheScreen();
    expect(within(day('mon')).getByText('These hours overlap. Adjust one of them.')).toHaveStyle({ color: tokens.dark.text });
    // Nothing applied.
    expect(within(day('wed')).getByRole('radio', { name: 'Not sure' }).props.accessibilityState.checked).toBe(true);
    expect(within(day('tue')).getAllByRole('button', { name: /am|pm/ })).toHaveLength(1);
    // The next edit clears it.
    await fireEvent.press(within(day('sun')).getByRole('radio', { name: 'Closed' }));
    expect(within(day('mon')).queryByText('These hours overlap. Adjust one of them.')).toBeNull();
  });

  it('the Copy buttons are tonal buttons that stand out from the card, 48 dp or more', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } });
    for (const width of [360, 752]) {
      setDims({ width, height: width === 360 ? 840 : 835 });
      await openHours(g);
      for (const name of ['Copy to weekdays', 'Copy to every day']) {
        const b = within(day('mon')).getByRole('button', { name });
        const style = StyleSheet.flatten(typeof b.props.style === 'function' ? b.props.style({ pressed: false }) : b.props.style);
        expect(style.minHeight).toBeGreaterThanOrEqual(48);
        expect(style.borderWidth).toBeGreaterThanOrEqual(1);
        expect(style.backgroundColor).toBe(tokens.dark.surfaceHi);
        expect(style.backgroundColor).not.toBe(tokens.dark.surface);
        expect(within(b).getByText('content_copy', { includeHiddenElements: true })).toBeTruthy();
      }
    }
  });

  it('Save enqueues one update with the whole hours object', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')], tue: [] } }));
    await openHours(g);
    await fireEvent.press(within(day('wed')).getByRole('radio', { name: 'Hours' }));
    await fireEvent.press(within(day('tue')).getByRole('radio', { name: 'Not sure' }));
    await fireEvent.press(within(day('sun')).getByRole('radio', { name: 'Closed' }));
    // Nothing is written until Save.
    expect(opsFor(g.clientId)).toHaveLength(0);
    await fireEvent.press(saveButton());
    const expected = { mon: [iv('06:00', '22:00')], wed: [iv('06:00', '22:00')], sun: [] };
    expect(row(g.clientId).hours).toEqual(expected);
    const ops = opsFor(g.clientId);
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe('update');
    const payload = ops[0].payload as { hours: unknown };
    expect(payload.hours).toEqual(expected);
    expect(WeeklyHours.safeParse(payload.hours).success).toBe(true);
    // Back on the detail.
    expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
  });

  it('every day back to Not sure saves null', async () => {
    const g = synced(addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } }));
    await openHours(g);
    await fireEvent.press(within(day('mon')).getByRole('radio', { name: 'Not sure' }));
    await fireEvent.press(saveButton());
    expect(row(g.clientId).hours).toBeNull();
    expect(opsFor(g.clientId)).toHaveLength(1);
  });

  it('holiday notes cap at 500 with the brief\'s placeholder', async () => {
    const g = synced(addGym('Downtown'));
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add holiday hours' }));
    const field = screen.getByLabelText('Holiday hours');
    expect(field.props.maxLength).toBe(500);
    expect(field.props.placeholder).toBe('e.g. "Closed Thanksgiving, short hours Dec 24"');
    await fireEvent.changeText(field, '  Closed Dec 25  ');
    await fireEvent.press(within(screen.getByTestId('gym-editor-panel')).getByRole('button', { name: 'Save' }));
    expect(row(g.clientId).holidayNotes).toBe('Closed Dec 25');
    expect(opsFor(g.clientId)).toHaveLength(1);
    expect(await screen.findByRole('button', { name: /^Holiday hours, Closed Dec 25/ })).toBeOnTheScreen();
  });
});

describe('The week summary', () => {
  it('hours past midnight show joined on the opening day; the next day lists only its own hours (PM, QA)', () => {
    const h = {
      sat: [iv('08:00', '20:00')],
      sun: [iv('06:00', '24:00')],
      mon: [iv('00:00', '02:00'), iv('06:00', '22:00')],
      tue: [iv('06:00', '22:00')],
    };
    expect(weekSummary(h, 1, false)).toEqual(['Mon–Tue 6:00 am – 10:00 pm', 'Sat 8:00 am – 8:00 pm', 'Sun 6:00 am – 2:00 am']);
  });

  it("a day holding only yesterday's early part isn't listed as a day of its own", () => {
    expect(weekSummary({ sun: [iv('18:00', '24:00')], mon: [iv('00:00', '02:00')] }, 1, false)).toEqual(['Sun 6:00 pm – 2:00 am']);
  });

  it('a midnight close with nothing after it still reads Midnight', () => {
    expect(weekSummary({ fri: [iv('18:00', '24:00')], sat: [] }, 1, false)).toEqual(['Fri 6:00 pm – Midnight', 'Sat Closed']);
  });
});

describe('The hours chip', () => {
  it('the detail shows today\'s chip and the week; empty hours offer the brief\'s line', async () => {
    const empty = addGym('Annex');
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')], tue: [iv('06:00', '22:00')], sat: [], sun: [iv('08:00', '18:00')] } });
    await openDetail(g);
    expect(screen.getByTestId('hours-chip-text')).toHaveTextContent('Open until 10 pm');
    expect(screen.getByTestId('hours-row')).toHaveTextContent(/Mon–Tue 6:00 am – 10:00 pm/);
    expect(screen.getByTestId('hours-row')).toHaveTextContent(/Sat Closed/);
    expect(screen.getByTestId('hours-row')).toHaveTextContent(/Sun 8:00 am – 6:00 pm/);
    await renderRouter(routes, { initialUrl: `/settings/gyms/${empty.clientId}` });
    expect(await screen.findByRole('button', { name: 'Add hours to see "open until" on gym days.' })).toBeOnTheScreen();
    expect(screen.queryByTestId('hours-chip')).toBeNull();
  });

  it('the chip is plain text in the text colour, even when closing soon', async () => {
    clockMs = monday(21, 30);
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } });
    await openDetail(g);
    const chip = screen.getByTestId('hours-chip-text');
    expect(chip).toHaveTextContent('Closes in 30 min');
    expect(StyleSheet.flatten(chip.props.style).color).toBe(tokens.dark.text);
    // No warning glyph anywhere near it.
    expect(within(screen.getByTestId('hours-chip')).queryByText(/warning|error/)).toBeNull();
  });

  it('the chip follows the clock as minutes pass', async () => {
    jest.useFakeTimers();
    try {
      clockMs = monday(20, 59);
      const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } });
      await openDetail(g);
      expect(screen.getByTestId('hours-chip-text')).toHaveTextContent('Open until 10 pm');
      clockMs = monday(21, 0);
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(screen.getByTestId('hours-chip-text')).toHaveTextContent('Closes in 60 min');
    } finally {
      jest.useRealTimers();
    }
  });

  it('the chip shows ⓘ when holidayNotes is set, and it opens the notes', async () => {
    const plain = addGym('Annex', { hours: { mon: [iv('06:00', '22:00')] } });
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] }, holidayNotes: 'Closed Dec 25' });
    await openDetail(g);
    const info = within(screen.getByTestId('hours-chip')).getByRole('button', { name: 'Holiday hours' });
    const style = StyleSheet.flatten(info.props.style);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    // ⓘ opens the notes read-only, the same sheet as the list's; the Holiday hours row edits them.
    await fireEvent.press(info);
    expect(within(screen.getByTestId('gym-holiday-panel')).getByText('Closed Dec 25')).toBeOnTheScreen();
    expect(screen.queryByTestId('gym-editor-panel')).toBeNull();
    expect(screen.queryAllByLabelText('Holiday hours').filter((n) => n.props.onChangeText)).toHaveLength(0);
    // The Holiday hours row still opens the editor.
    await renderRouter(routes, { initialUrl: `/settings/gyms/${g.clientId}` });
    await fireEvent.press(await screen.findByRole('button', { name: /^Holiday hours, Closed Dec 25/ }));
    expect(within(screen.getByTestId('gym-editor-panel')).getByLabelText('Holiday hours').props.value).toBe('Closed Dec 25');
    await renderRouter(routes, { initialUrl: `/settings/gyms/${plain.clientId}` });
    expect(await screen.findByTestId('hours-chip')).toBeOnTheScreen();
    expect(within(screen.getByTestId('hours-chip')).queryByRole('button', { name: 'Holiday hours' })).toBeNull();
  });

  it('the notes sheet from ⓘ hides the gym detail from screen readers until it closes (no screen wiring)', async () => {
    const hidden = { includeHiddenElements: true };
    const app = () => screen.getByTestId('sheet-root-content', hidden);
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] }, holidayNotes: 'Closed Dec 25' });
    await openDetail(g);
    expect(app().props.importantForAccessibility).toBe('auto');
    await fireEvent.press(within(screen.getByTestId('hours-chip')).getByRole('button', { name: 'Holiday hours' }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(app().props.accessibilityElementsHidden).toBe(true);
    expect(within(screen.getByTestId('gym-holiday-panel')).getByText('Closed Dec 25')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
    await fireEvent.press(screen.getByTestId('gym-holiday-scrim', hidden));
    expect(screen.queryByTestId('gym-holiday-panel', hidden)).toBeNull();
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Delete gym' })).toBeOnTheScreen();
  });

  it('gym list rows show today\'s chip', async () => {
    clockMs = monday(5);
    const a = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] }, holidayNotes: 'Closed Dec 25' });
    const b = addGym('Hotel', { preset: 'hotel', hours: { mon: [] } });
    const c = addGym('Home', { preset: 'bodyweight' });
    await renderRouter(routes, { initialUrl: '/settings/gyms' });
    const rowA = await screen.findByTestId(`gym-row-${a.clientId}`);
    expect(within(rowA).getByText('Big-box gym · Opens at 6 am')).toBeOnTheScreen();
    expect(within(screen.getByTestId(`gym-row-${b.clientId}`)).getByText('Hotel gym · Closed today')).toBeOnTheScreen();
    // No hours known: no chip.
    expect(within(screen.getByTestId(`gym-row-${c.clientId}`)).getByText('Bodyweight only')).toBeOnTheScreen();
    // ⓘ opens the notes from the list as well.
    await fireEvent.press(screen.getByRole('button', { name: 'Holiday hours, Downtown' }));
    expect(within(screen.getByTestId('gym-holiday-panel')).getByText('Closed Dec 25')).toBeOnTheScreen();
  });
});

describe('Layouts', () => {
  it('cover: a full-screen sheet; 752: a 7-row table with the Copy buttons on the right', async () => {
    const g = addGym('Downtown', { hours: { tue: [iv('06:00', '22:00')] } });
    await openHours(g);
    // Cover: its own screen (the detail and the list are behind it), one day per row.
    expect(screen.getByTestId('hours-layout-rows')).toBeOnTheScreen();
    expect(screen.queryByTestId(`gym-detail-${g.clientId}`)).toBeNull();
    expect(within(day('tue')).getByRole('button', { name: 'Copy to weekdays' })).toBeOnTheScreen();

    setDims({ width: 752, height: 835 });
    await openHours(g);
    expect(screen.getByTestId('hours-layout-table')).toBeOnTheScreen();
    // The list pane steps aside for the table.
    expect(screen.queryByTestId('gyms-list-pane')).toBeNull();
    expect(screen.getAllByTestId(/^hours-day-/)).toHaveLength(7);
    const copyCol = within(day('tue')).getByTestId('hours-copy-tue');
    expect(within(copyCol).getByRole('button', { name: 'Copy to weekdays' })).toBeOnTheScreen();
    expect(within(copyCol).getByRole('button', { name: 'Copy to every day' })).toBeOnTheScreen();
    // Days without the buttons keep an empty column, so the table's columns line up.
    expect(within(day('mon')).getByTestId('hours-copy-mon')).toBeOnTheScreen();
    expect(within(day('mon')).queryByRole('button', { name: 'Copy to weekdays' })).toBeNull();
  });

  it('the draft survives unfolding mid-edit', async () => {
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '22:00')] } });
    await openHours(g);
    await fireEvent.press(within(day('fri')).getByRole('radio', { name: 'Closed' }));
    await act(async () => setDims({ width: 752, height: 835 }));
    expect(within(day('fri')).getByRole('radio', { name: 'Closed' }).props.accessibilityState.checked).toBe(true);
  });

  it('renders without clipping at 360 dp and fontScale 2 with 3 intervals on a day', async () => {
    setDims({ width: 360, fontScale: 2 });
    const g = addGym('Downtown', { hours: { mon: [iv('06:00', '10:00'), iv('12:00', '14:00'), iv('17:00', '24:00')] } });
    await openHours(g);
    expect(within(day('mon')).getAllByRole('button', { name: /am|pm/ })).toHaveLength(3);
    await fireEvent.press(within(day('mon')).getByRole('button', { name: '5:00 pm – Midnight' }));
    expect(screen.queryAllByText(/./).filter((t) => t.props.numberOfLines)).toHaveLength(0);
    const editor = screen.getByTestId(`gym-hours-${g.clientId}`);
    const flat = (el: { props: { style?: unknown } }) =>
      StyleSheet.flatten(typeof el.props.style === 'function' ? el.props.style({ pressed: false }) : el.props.style);
    for (const r of within(editor).getAllByRole('radio')) {
      const style = flat(r);
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }
    for (const b of within(editor).getAllByRole('button')) {
      const style = flat(b);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style?.height).toBeUndefined();
    }
    // The stepper's value keeps its 1.6 cap; it can still wrap ("Midnight (end of day)").
    const value = within(screen.getByTestId('time-close')).getByText('Midnight (end of day)');
    expect(value.props.maxFontSizeMultiplier).toBe(1.6);
  });
});
