/**
 * A gym's detail and its editors (task D4; phase 2 brief §1.4, §1.7, §1.8, §5, §6.1):
 * name and default, membership, check-in, location, notes, delete.
 */
import { Stack } from 'expo-router';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';

import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymsLayout from '@/app/settings/gyms/_layout';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { createDraft, DRAFT_KEY, saveDraft } from '@/features/gym/draft';
import { lastUsedBySlot } from '@/features/gym/lastUsed';
import { createGym, listGyms, updateGym } from '@/features/gyms/data';
import { deviceCurrency, firstWeekday, uses24hClock } from '@/features/gyms/locale';
import { UNDO_TOAST_MS } from '@/features/gyms/notice';
import { gyms, type GymRow } from '@/features/gyms/schema';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { tokens } from '@/theme/tokens';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));

const mockLocale = { currencyCode: 'EUR' as string | null, firstWeekday: 1 as number | null, uses24hourClock: true as boolean | null };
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
  'settings/gyms/add': () => <Text>Add screen</Text>,
};

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  Object.assign(mockLocale, { currencyCode: 'EUR', firstWeekday: 1, uses24hourClock: true });
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  Storage.removeItemSync(DRAFT_KEY);
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  Storage.removeItemSync(DRAFT_KEY);
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', ...over });
};
/** An open session at the gym: a real v2 draft, as the gym day saves it. */
const openSessionAt = (g: GymRow) =>
  saveDraft(
    createDraft({
      clientId: 'c0000000-0000-4000-8000-000000000009',
      sequenceNo: 1,
      localDate: '2026-11-29',
      now: clockMs,
      gym: g,
      lastUsed: lastUsedBySlot(db, g),
      last: {},
    }),
  );
const row = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
const opsFor = (clientId: string) => listOps(db).filter((o) => o.clientId === clientId);
/** Opens My gyms, then the gym's detail from its row (so Back and "return to the list" are real). */
async function openDetail(g: GymRow) {
  await renderRouter(routes, { initialUrl: '/settings/gyms' });
  await fireEvent.press(await screen.findByTestId(`gym-row-${g.clientId}`));
  expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
}
const editor = () => screen.getByTestId('gym-editor-panel');
const save = () => fireEvent.press(within(editor()).getByRole('button', { name: 'Save' }));

describe('device locale', () => {
  it('deviceCurrency, firstWeekday and uses24hClock read the device, with fallbacks', () => {
    expect(deviceCurrency()).toBe('EUR');
    expect(firstWeekday()).toBe(7); // Sunday (expo: 1) is ISO 7
    mockLocale.firstWeekday = 2;
    expect(firstWeekday()).toBe(1);
    expect(uses24hClock()).toBe(true);
    Object.assign(mockLocale, { currencyCode: null, firstWeekday: null, uses24hourClock: null });
    expect(deviceCurrency()).toBe('USD');
    expect(firstWeekday()).toBe(1);
    expect(uses24hClock()).toBe(false);
  });
});

describe('Gym detail', () => {
  it('empty sections show a one-line "Add …" prompt, never a blank form', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    expect(screen.getByRole('button', { name: 'Add membership' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add how you check in' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add a location' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add notes' })).toBeOnTheScreen();
    // No form is open until a section is tapped.
    expect(screen.queryByTestId('gym-editor-panel')).toBeNull();
    expect(screen.queryAllByLabelText(/./).filter((n) => n.props.onChangeText)).toHaveLength(0);
    // The equipment summary is there too.
    expect(screen.getByText('Big-box gym')).toBeOnTheScreen();
  });

  it('rename saves trimmed text and refuses empty', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: /^Name, Downtown/ }));
    const field = within(editor()).getByLabelText('Name');
    expect(field.props.value).toBe('Downtown');
    expect(field.props.maxLength).toBe(80);
    await fireEvent.changeText(field, '   ');
    await save();
    expect(within(editor()).getByText('Give it a name so you can tell it apart.')).toBeOnTheScreen();
    expect(row(g.clientId).name).toBe('Downtown');
    await fireEvent.changeText(within(editor()).getByLabelText('Name'), '  Northside  ');
    await save();
    expect(row(g.clientId).name).toBe('Northside');
    expect(opsFor(g.clientId).at(-1)?.payload).toMatchObject({ name: 'Northside' });
    expect(screen.queryByTestId('gym-editor-panel')).toBeNull();
    expect(await screen.findByRole('header', { name: 'Northside' })).toBeOnTheScreen();
  });

  it("location shows the brief's placeholder and caps at 200", async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add a location' }));
    const field = within(editor()).getByLabelText('Location');
    expect(field.props.placeholder).toBe('e.g. Downtown, next to the grocery store');
    expect(field.props.maxLength).toBe(200);
    await fireEvent.changeText(field, ' Next to the library ');
    await save();
    expect(row(g.clientId).location).toBe('Next to the library');
    expect(await screen.findByRole('button', { name: /^Location, Next to the library/ })).toBeOnTheScreen();
    // Clearing it stores null.
    await fireEvent.press(screen.getByRole('button', { name: /^Location, Next to the library/ }));
    await fireEvent.changeText(within(editor()).getByLabelText('Location'), '  ');
    await save();
    expect(row(g.clientId).location).toBeNull();
  });

  it('notes show gyms.notes.help and cap at 500', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add notes' }));
    const field = within(editor()).getByLabelText('Notes');
    expect(field.props.maxLength).toBe(500);
    expect(field.props.multiline).toBe(true);
    expect(within(editor()).getByText("Don't store door codes or membership numbers here.")).toBeOnTheScreen();
    await fireEvent.changeText(field, 'Busy after 5.');
    expect(within(editor()).getByText('13 / 500')).toBeOnTheScreen();
    await save();
    expect(row(g.clientId).notes).toBe('Busy after 5.');
  });

  it('the currency is prefilled from the device locale when the editor opens, and saved only with a cost (QA)', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add membership' }));
    const currency = () => within(editor()).getByLabelText('Currency');
    expect(currency().props.value).toBe('EUR');
    // The cost field opens a numeric keyboard.
    expect(within(editor()).getByLabelText('Cost per month').props.keyboardType).toBe('decimal-pad');
    // A plan alone: the prefilled currency is not saved.
    await fireEvent.changeText(within(editor()).getByLabelText('Plan or tier'), 'Off-peak');
    await save();
    expect(row(g.clientId)).toMatchObject({ planName: 'Off-peak', monthlyCost: null, currency: null });
    expect(opsFor(g.clientId).at(-1)?.payload).not.toHaveProperty('currency', 'EUR');

    await fireEvent.press(await screen.findByRole('button', { name: /^Membership, Off-peak/ }));
    await fireEvent.changeText(within(editor()).getByLabelText('Cost per month'), '29.5');
    expect(currency().props.value).toBe('EUR');
    await save();
    expect(row(g.clientId)).toMatchObject({ planName: 'Off-peak', monthlyCost: 29.5, currency: 'EUR' });
    expect(opsFor(g.clientId).at(-1)?.payload).toMatchObject({ monthlyCost: 29.5, currency: 'EUR' });

    // Clearing the cost keeps the stored currency.
    await fireEvent.press(await screen.findByRole('button', { name: /^Membership, Off-peak/ }));
    await fireEvent.changeText(within(editor()).getByLabelText('Cost per month'), '');
    expect(currency().props.value).toBe('EUR');
    await save();
    expect(row(g.clientId)).toMatchObject({ monthlyCost: null, currency: 'EUR' });
  });

  it('a stored currency wins over the device one when the editor opens', async () => {
    const g = addGym('Downtown');
    updateGym(db, g.clientId, { monthlyCost: 20, currency: 'GBP' });
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: /^Membership, / }));
    expect(within(editor()).getByLabelText('Currency').props.value).toBe('GBP');
  });

  it('at fontScale 2 the currency column is wide enough for its label, so it wraps under the cost instead of splitting the word (QA)', async () => {
    setDims({ width: 360, fontScale: 2 });
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add membership' }));
    const col = StyleSheet.flatten(within(editor()).getByTestId('membership-currency').props.style);
    expect(col.minWidth).toBeGreaterThanOrEqual(192);
    // 140 (cost) + 12 (gap) + the currency column don't fit in 328 dp: the row wraps.
    expect(140 + 12 + col.minWidth).toBeGreaterThan(360 - 32);
    expect(within(editor()).getByText('Currency').props.numberOfLines).toBeUndefined();
  });

  it('renewal date saves as YYYY-MM-DD and shows "Renews {date}"', async () => {
    // "Today" is the device's local date: local noon, so it's 2026-11-29 in any zone.
    clockMs = new Date(2026, 10, 29, 12).getTime();
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add membership' }));
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Set a date' }));
    // It starts on today (2026-11-29): step to 2027-01-31.
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Later month' }));
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Later month' }));
    for (let i = 0; i < 2; i++) await fireEvent.press(within(editor()).getByRole('button', { name: 'Later day' }));
    expect(within(editor()).getByLabelText('Month, January')).toBeOnTheScreen();
    expect(within(editor()).getByLabelText('Day, 31')).toBeOnTheScreen();
    expect(within(editor()).getByLabelText('Year, 2027')).toBeOnTheScreen();
    // February has 28 days in 2027: the day is clamped, never an invalid date.
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Later month' }));
    expect(within(editor()).getByLabelText('Day, 28')).toBeOnTheScreen();
    await save();
    expect(row(g.clientId).renewalDate).toBe('2027-02-28');
    expect(await screen.findByText(/Renews Feb 28, 2027/)).toBeOnTheScreen();
    // Clear date removes it.
    await fireEvent.press(screen.getByRole('button', { name: /^Membership, Renews/ }));
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Clear date' }));
    await save();
    expect(row(g.clientId).renewalDate).toBeNull();
  });

  it('check-in chips are App, Card, Key fob, Code, Front desk, Other and Not set, with gyms.checkIn.help', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add how you check in' }));
    const chips = within(editor()).getAllByRole('radio');
    expect(chips.map((c) => c.props.accessibilityLabel)).toEqual(['App', 'Card', 'Key fob', 'Code', 'Front desk', 'Other', 'Not set']);
    expect(chips[6].props.accessibilityState).toMatchObject({ checked: true });
    expect(within(editor()).getByText('Nokaru saves how you check in, never the code or card number.')).toBeOnTheScreen();
    await fireEvent.press(within(editor()).getByRole('radio', { name: 'Key fob' }));
    expect(row(g.clientId).checkIn).toBe('key-fob');
    expect(await screen.findByRole('button', { name: /^How you check in, Key fob/ })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /^How you check in, Key fob/ }));
    await fireEvent.press(within(editor()).getByRole('radio', { name: 'Not set' }));
    expect(row(g.clientId).checkIn).toBeNull();
  });

  it('Make this my default on the detail applies at once', async () => {
    addGym('Downtown');
    const b = addGym('Hotel', { preset: 'hotel' });
    await openDetail(b);
    await fireEvent.press(screen.getByRole('button', { name: 'Make this my default' }));
    expect(row(b.clientId).isDefault).toBe(true);
    expect(await screen.findByText('Hotel is your default.')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: /^Name, Hotel, default/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Make this my default' })).toBeNull();
  });

  it('Delete asks gyms.delete.confirm; confirming tombstones and returns to the list', async () => {
    addGym('Downtown');
    const b = addGym('Hotel', { preset: 'hotel' });
    // Synced, so the delete is an op of its own (an unsynced gym's create and delete cancel out).
    db.update(gyms).set({ documentId: 'doc-b' }).where(eq(gyms.clientId, b.clientId)).run();
    db.delete(outbox).run();
    await openDetail(b);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    const confirm = screen.getByTestId('gym-delete-panel');
    expect(within(confirm).getByText('Delete Hotel? Past sessions stay in your history.')).toBeOnTheScreen();
    // The confirm is a clear primary button (the accent token), not a red or warning one.
    const del = within(confirm).getByRole('button', { name: 'Delete' });
    expect(StyleSheet.flatten(del.props.style).backgroundColor).toBe(tokens.dark.accent);
    expect(within(del).queryByText('warning')).toBeNull();
    expect(within(del).queryByText('error')).toBeNull();
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(row(b.clientId).deletedAt).not.toBeNull();
    expect(opsFor(b.clientId).at(-1)).toMatchObject({ op: 'delete' });
    expect(await screen.findByRole('header', { name: 'My gyms' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/settings/gyms');
    expect(listGyms(db).map((g) => g.name)).toEqual(['Downtown']);
  });

  it('Delete during an open session at this gym asks gyms.delete.inUse', async () => {
    const a = addGym('Downtown');
    db.update(gyms).set({ documentId: 'doc-a' }).where(eq(gyms.clientId, a.clientId)).run();
    db.delete(outbox).run();
    // The open session is at the gym (the draft names it by clientId; it is synced here).
    openSessionAt(a);
    await openDetail(a);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    const confirm = screen.getByTestId('gym-delete-panel');
    expect(within(confirm).getByText("You're in a session at Downtown. It'll still save. Delete anyway?")).toBeOnTheScreen();
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(row(a.clientId).deletedAt).not.toBeNull();
    // The open session keeps its gymId (brief §6.1).
    expect(JSON.parse(Storage.getItemSync(DRAFT_KEY)!).gymClientId).toBe(a.clientId);
  });

  it('the list Delete also asks gyms.delete.inUse for the gym of the open session', async () => {
    const a = addGym('Downtown');
    openSessionAt(a);
    await renderRouter(routes, { initialUrl: '/settings/gyms' });
    await fireEvent.press(await screen.findByRole('button', { name: 'More options for Downtown' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(
      within(screen.getByTestId('gym-delete-panel')).getByText("You're in a session at Downtown. It'll still save. Delete anyway?"),
    ).toBeOnTheScreen();
  });

  it('deleting the default shows "{gym} is now your default · Change"', async () => {
    const a = addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    await openDetail(a);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Hotel is now your default')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByTestId('gym-pick-default-panel')).toBeOnTheScreen();
  });

  it('a promoted gym whose name has " · " in it keeps its whole name in the toast', async () => {
    const a = addGym('Downtown');
    addGym('Gym · North');
    await openDetail(a);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Gym · North is now your default')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Change' })).toBeOnTheScreen();
  });

  it('with no screen reader, the toast with Change is still up at 9.9 s and goes after 10 s (UNDO_TOAST_MS)', async () => {
    expect(UNDO_TOAST_MS).toBe(10_000);
    const a = addGym('Downtown');
    addGym('Hotel', { preset: 'hotel' });
    await openDetail(a);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Hotel is now your default')).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(9_900);
    });
    expect(screen.getByText('Hotel is now your default')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Change' })).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(screen.queryByText('Hotel is now your default')).toBeNull();
  });

  it('with a screen reader on, the toast with Change does not dismiss itself', async () => {
    const original = AccessibilityInfo.isScreenReaderEnabled;
    AccessibilityInfo.isScreenReaderEnabled = jest.fn(async () => true);
    try {
      const a = addGym('Downtown');
      addGym('Hotel', { preset: 'hotel' });
      await openDetail(a);
      await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
      await fireEvent.press(within(screen.getByTestId('gym-delete-panel')).getByRole('button', { name: 'Delete' }));
      expect(await screen.findByText('Hotel is now your default')).toBeOnTheScreen();
      // Well past the 10 s a toast with an action normally stays for (renderRouter's fake timers).
      await act(async () => {
        jest.advanceTimersByTime(UNDO_TOAST_MS * 3);
      });
      expect(screen.getByText('Hotel is now your default')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Change' })).toBeOnTheScreen();
    } finally {
      AccessibilityInfo.isScreenReaderEnabled = original;
    }
  });

  it('on the cover editors open as bottom sheets; at 752 they open in the right pane with Back', async () => {
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add a location' }));
    let panel = StyleSheet.flatten(editor().props.style);
    expect(panel).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
    expect(panel.top).toBeUndefined();
    expect(within(editor()).queryByRole('button', { name: 'Back' })).toBeNull();
    await fireEvent.changeText(within(editor()).getByLabelText('Location'), 'By the river');

    // Unfolding mid-edit: the editor moves to the right pane and keeps what was typed.
    await act(async () => setDims({ width: 752, height: 835 }));
    const pane = await screen.findByTestId('gyms-list-pane');
    expect(pane).toBeOnTheScreen();
    panel = StyleSheet.flatten(editor().props.style);
    expect(panel).toMatchObject({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 });
    expect(within(pane).queryByTestId('gym-editor-panel')).toBeNull();
    expect(within(editor()).getByLabelText('Location').props.value).toBe('By the river');
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Back' }));
    expect(screen.queryByTestId('gym-editor-panel')).toBeNull();
    expect(row(g.clientId).location).toBeNull();
  });

  it('renders without clipping at 360 dp and fontScale 2', async () => {
    setDims({ width: 360, fontScale: 2 });
    const long = 'The community recreation centre on the far side of town';
    const g = addGym(long);
    updateGym(db, g.clientId, {
      location: 'Across from the old train station, behind the big supermarket car park',
      planName: 'Off-peak with classes and the pool',
      monthlyCost: 29.5,
      currency: 'EUR',
      renewalDate: '2027-03-10',
      checkIn: 'front-desk',
      notes: 'Busy after 5. The leg press by the window is the newer one.',
    });
    await openDetail(g);
    const detail = screen.getByTestId(`gym-detail-${g.clientId}`);
    for (const t of within(detail).getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
    expect(within(detail).getAllByText(long).length).toBeGreaterThan(0);
    for (const b of within(detail).getAllByRole('button')) {
      const s = StyleSheet.flatten(b.props.style);
      expect(s.height).toBeUndefined();
      // A real touch target: a min height of at least 48 dp, never assumed.
      expect(typeof s.minHeight).toBe('number');
      expect(s.minHeight as number).toBeGreaterThanOrEqual(48);
    }
    expect(screen.getByText(/Renews Mar 10, 2027/)).toBeOnTheScreen();
  });
});

describe('sheets are modal for screen readers by default (no screen wiring)', () => {
  const hidden = { includeHiddenElements: true };
  const app = () => screen.getByTestId('sheet-root-content', hidden);

  it.each([
    ['a bottom sheet on the cover', 360, 840],
    ['a side sheet over the detail pane at 752', 752, 835],
  ])('the delete-gym sheet, %s, hides everything behind it until Cancel', async (_name, width, height) => {
    setDims({ width, height });
    const g = addGym('Downtown');
    await openDetail(g);
    expect(app().props.importantForAccessibility).toBe('auto');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(app().props.accessibilityElementsHidden).toBe(true);
    // A screen reader stays in the sheet: neither the detail nor (at 752) the list is reachable.
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
    expect(screen.queryByTestId(`gym-row-${g.clientId}`)).toBeNull();
    expect(screen.getByRole('header', { name: 'Downtown' })).toBeOnTheScreen();
    const sheet = screen.getByTestId('gym-delete-panel');
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('gym-delete-panel', hidden)).toBeNull();
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByRole('button', { name: 'Delete gym' })).toBeOnTheScreen();
    expect(row(g.clientId).deletedAt).toBeNull();
  });

  it('an editor in the right pane at 752 is not modal (the list beside it stays reachable); on the cover it is', async () => {
    setDims({ width: 752, height: 835 });
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add a location' }));
    expect(editor()).toBeOnTheScreen();
    expect(app().props.importantForAccessibility).toBe('auto');
    expect(screen.getByTestId(`gym-row-${g.clientId}`)).toBeOnTheScreen();
    // The detail rows under the pane editor (the pane it covers) are hidden; the list beside isn't.
    expect(screen.queryByTestId(`gym-detail-${g.clientId}`)).toBeNull();
    expect(screen.getByTestId(`gym-detail-${g.clientId}`, hidden)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
    expect(within(editor()).getByLabelText('Location')).toBeOnTheScreen();
    await fireEvent.changeText(within(editor()).getByLabelText('Location'), 'By the river');
    // Folded, the same editor is a bottom sheet over the detail: modal, with the text kept.
    await act(async () => setDims({ width: 360, height: 840 }));
    expect(app().props.importantForAccessibility).toBe('no-hide-descendants');
    expect(within(editor()).getByLabelText('Location').props.value).toBe('By the river');
  });

  it('the detail rows the pane editor covered are reachable again once it closes', async () => {
    setDims({ width: 752, height: 835 });
    const g = addGym('Downtown');
    await openDetail(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Add a location' }));
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
    await fireEvent.press(within(editor()).getByRole('button', { name: 'Back' }));
    expect(screen.queryByTestId('gym-editor-panel', hidden)).toBeNull();
    expect(screen.getByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete gym' })).toBeOnTheScreen();
  });
});
