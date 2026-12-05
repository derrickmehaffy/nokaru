/**
 * The equipment editor's plate controls (1.5; plates spec §5, contract gym.md "Plates"), through the
 * real tap path: Detail → Equipment → the "Plate-loaded" switch, the sled stepper, "Plates you have"
 * and its checklist → Save, which writes `plates` on the gym row and its outbox op.
 *
 * Shown and written only with app-config `gymPlates: true`.
 */
import { Stack } from 'expo-router';
import { DeviceEventEmitter, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import { GymPlates, PLATE_FAMILIES, PRESETS } from '@nokaru/shared';

import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymEquipmentRoute from '@/app/settings/gyms/[clientId]/equipment';
import GymsLayout from '@/app/settings/gyms/_layout';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { KEYBOARD_GAP } from '@/ui/useKeyboardAwareScroll';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { BANDS_TIP_KEY } from '@/features/gyms/bandsTip';
import { createGym, updateGym } from '@/features/gyms/data';
import { FAMILY_LABELS, removeFamily } from '@/features/gyms/equipment';
import {
  CHECK_SLED_KEY,
  DEFAULT_PLATES,
  MAX_PLATE_SIZES,
  newPlates,
  platesToSave,
  setBase,
  setMachine,
  setPlateUnit,
  snapBase,
  toggleSize,
} from '@/features/gyms/plates';
import { gyms, type GymRow } from '@/features/gyms/schema';
import { useEquipmentDraft } from '@/state/equipmentDraft';
import { useProfile } from '@/state/profile';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));

jest.mock('expo-localization', () => ({
  getLocales: () => [{ currencyCode: 'USD' }],
  getCalendars: () => [{ firstWeekday: 1, uses24hourClock: false }],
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
  'settings/gyms/[clientId]/equipment': GymEquipmentRoute,
  'settings/index': () => <Text>Settings</Text>,
};

const profileBefore = useProfile.getState().profile;

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = Date.parse('2026-12-01T12:00:00.000Z');
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-12-01T11:00:00.000Z' }).run();
  Storage.removeItemSync(BANDS_TIP_KEY);
  Storage.removeItemSync(CHECK_SLED_KEY);
  useEquipmentDraft.getState().reset();
  resetAppConfig();
  useAppConfig.setState({ gymPlates: true });
  useProfile.setState({ profile: { ...(profileBefore ?? {}), units: 'imperial' } as never });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  resetAppConfig();
  useProfile.setState({ profile: profileBefore });
  jest.restoreAllMocks();
});

/** A big-box gym, synced, so later edits are update ops of their own. */
function addGym(plates?: GymPlates | null): GymRow {
  clockMs += 1000;
  const g = createGym(db, { name: 'Downtown', preset: 'big-box' });
  db.update(gyms)
    .set({ documentId: `doc-${g.clientId}`, ...(plates !== undefined ? { plates: plates as never } : {}) })
    .where(eq(gyms.clientId, g.clientId))
    .run();
  db.delete(outbox).where(eq(outbox.clientId, g.clientId)).run();
  return g;
}
const row = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
const opsFor = (clientId: string) => listOps(db).filter((o) => o.clientId === clientId);

async function openEditor(g: GymRow) {
  await renderRouter(routes, { initialUrl: '/settings/gyms' });
  await fireEvent.press(await screen.findByTestId(`gym-row-${g.clientId}`));
  expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: /^Equipment, / }));
  expect(await screen.findByTestId(`gym-equipment-${g.clientId}`)).toBeOnTheScreen();
}
const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save' }));
const legPressSwitch = () => screen.getByRole('switch', { name: 'Leg press machine, plate-loaded' });
const sled = () => screen.getByTestId('plates-base-leg-press');
const openSizes = async () => {
  await fireEvent.press(screen.getByTestId('plates-have-row'));
  expect(await screen.findByTestId('plates-sizes-sheet-panel')).toBeOnTheScreen();
};
const sizeBox = (label: string) => screen.getByRole('checkbox', { name: label });
const tickedSizes = () =>
  screen
    .getAllByTestId(/^plates-size-/)
    .filter((b) => b.props.accessibilityState?.checked)
    .map((b) => Number(String(b.props.testID).replace('plates-size-', '')));

const BIG_BOX_PLATE_FAMILIES = PLATE_FAMILIES.filter((f) => (PRESETS['big-box'] as Record<string, unknown>)[f] !== undefined);
const LEG_PRESS_90: GymPlates = { unit: 'lb', available: [45, 35, 25, 10, 5, 2.5], machines: { 'leg-press': { base: 90 } } };

describe('only with app-config gymPlates', () => {
  it('flag off: no plate control shows, and Save writes no plates', async () => {
    useAppConfig.setState({ gymPlates: false });
    const g = addGym();
    await openEditor(g);
    expect(screen.queryByTestId('plates-have')).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Elliptical' }));
    await save();
    const ops = opsFor(g.clientId);
    expect(ops).toHaveLength(1);
    expect(ops[0].payload).not.toHaveProperty('plates');
    expect(row(g.clientId).plates).toBeNull();
  });

  it('flag off: updateGym refuses plates outright', () => {
    useAppConfig.setState({ gymPlates: false });
    const g = addGym();
    expect(() => updateGym(db, g.clientId, { plates: LEG_PRESS_90 })).toThrow();
    expect(opsFor(g.clientId)).toHaveLength(0);
  });

  it('flag on: one switch per plate-loadable family the gym has, and one "Plates you have" row', async () => {
    const g = addGym();
    await openEditor(g);
    expect(BIG_BOX_PLATE_FAMILIES.length).toBeGreaterThan(0);
    for (const f of BIG_BOX_PLATE_FAMILIES) expect(screen.getByTestId(`plates-switch-${f}`)).toBeOnTheScreen();
    expect(screen.getAllByRole('switch')).toHaveLength(BIG_BOX_PLATE_FAMILIES.length);
    expect(screen.getAllByTestId('plates-have-row')).toHaveLength(1);
    // A family the gym doesn't have gets no switch; ticking it brings one.
    await fireEvent.press(screen.getByRole('checkbox', { name: FAMILY_LABELS['leg-press'] }));
    expect(screen.queryByTestId('plates-switch-leg-press')).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: FAMILY_LABELS['leg-press'] }));
    expect(screen.getByTestId('plates-switch-leg-press')).toBeOnTheScreen();
  });
});

describe('Plate-loaded and the sled', () => {
  it('switching a machine on shows the sled stepper at 0 with the hint; off hides it', async () => {
    const g = addGym();
    await openEditor(g);
    expect(legPressSwitch().props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.queryByTestId('plates-base-leg-press')).toBeNull();
    await fireEvent.press(legPressSwitch());
    expect(legPressSwitch().props.accessibilityState).toMatchObject({ checked: true });
    expect(sled().props.value).toBe('0');
    const machine = screen.getByTestId('plates-machine-leg-press');
    expect(within(machine).getByText('Empty weight (sled)')).toBeOnTheScreen();
    expect(within(machine).getByText("Leave at 0 if you don't know")).toBeOnTheScreen();
    await fireEvent.press(legPressSwitch());
    expect(screen.queryByTestId('plates-base-leg-press')).toBeNull();
  });

  it('the stepper: 0.5 steps, 0–500, typed values snap and clamp', async () => {
    const g = addGym();
    await openEditor(g);
    await fireEvent.press(legPressSwitch());
    const less = () => screen.getByRole('button', { name: 'Lighter, Empty weight (sled)' });
    const more = () => screen.getByRole('button', { name: 'Heavier, Empty weight (sled)' });
    expect(less().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(more());
    expect(sled().props.value).toBe('0.5');
    await fireEvent.press(more());
    expect(sled().props.value).toBe('1');
    await fireEvent.press(less());
    expect(sled().props.value).toBe('0.5');
    // Typed: 90.3 snaps to 90.5 once the field is left
    await fireEvent(sled(), 'focus');
    await fireEvent.changeText(sled(), '90.3');
    await fireEvent(sled(), 'blur');
    expect(sled().props.value).toBe('90.5');
    await fireEvent(sled(), 'focus');
    await fireEvent.changeText(sled(), '600');
    await fireEvent(sled(), 'blur');
    expect(sled().props.value).toBe('500');
    expect(more().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(less());
    expect(sled().props.value).toBe('499.5');
    // Something unreadable keeps the last good value
    await fireEvent(sled(), 'focus');
    await fireEvent.changeText(sled(), 'abc');
    await fireEvent(sled(), 'blur');
    expect(sled().props.value).toBe('499.5');
  });

  it('snapBase and setBase: the grid and the bounds', () => {
    expect(snapBase(0.24)).toBe(0);
    expect(snapBase(0.25)).toBe(0.5);
    expect(snapBase(-3)).toBe(0);
    expect(snapBase(501)).toBe(500);
    expect(snapBase(Number.NaN)).toBe(0);
    const p = setMachine(null, 'leg-press', true, 'lb');
    expect(setBase(p, 'leg-press', 90.2)?.machines['leg-press']).toEqual({ base: 90 });
    // A machine that isn't on is left alone
    expect(setBase(p, 'chest-press', 90)).toBe(p);
  });
});

describe('a drag that starts on the sled field scrolls the page (QA on #402)', () => {
  /**
   * The page scrolling is native (the ScrollView intercepts the move) and jest has no native
   * touch, so this checks the two things that decide it: (1) nothing in JS between the field and
   * the page's ScrollView claims the move or captures the touch, and (2) the field isn't centred
   * or right-aligned. On Android, ReactEditText.onTouchEvent keeps the parent from intercepting
   * (requestDisallowInterceptTouchEvent) for as long as the EditText can scroll in any direction,
   * and a single-line EditText with centred gravity always can sideways (its text is laid out
   * VERY_WIDE: TextView.computeHorizontalScrollRange).
   */
  it.each([1, 2])('360 dp at %s× text: no JS responder claims the drag, the field is left-aligned, and a tap on its box focuses it', async (fontScale) => {
    setDims({ width: 360, fontScale });
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    const field = sled();
    const fieldStyle = StyleSheet.flatten(field.props.style);
    expect(['left', 'auto', undefined]).toContain(fieldStyle.textAlign);
    expect(field.props.scrollEnabled).not.toBe(true);

    // From the field up to the page's ScrollView: nothing captures the start or claims the move.
    let el: typeof field | null = field;
    let scroll: typeof field | null = null;
    while (el) {
      if (el.props.onScroll !== undefined || el.type === 'RCTScrollView') {
        scroll = el;
        break;
      }
      for (const k of ['onStartShouldSetResponderCapture', 'onMoveShouldSetResponderCapture', 'onMoveShouldSetResponder']) {
        const handler = el.props[k] as ((e: unknown) => boolean) | undefined;
        expect({ k, claims: handler ? handler({ nativeEvent: { touches: [{}] }, touchHistory: { numberActiveTouches: 1 } }) : false }).toEqual({ k, claims: false });
      }
      el = el.parent;
    }
    expect(scroll).not.toBeNull();
    expect(scroll!.props.scrollEnabled).not.toBe(false);

    // A tap on the box (not on the text itself) focuses the field; the steppers still step.
    // (jest's TextInput is a mock whose focus() is a shared jest.fn on its prototype)
    const focus = jest.spyOn(TextInput.prototype as { focus: () => void }, 'focus');
    focus.mockClear();
    await fireEvent.press(screen.getByTestId('plates-base-box-leg-press'));
    expect(focus).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Empty weight (sled)' }));
    expect(sled().props.value).toBe('90.5');
  });
});

describe('the keyboard: the sled field stays above it (edge to edge, #260)', () => {
  it('at 2× text on the cover, focusing the sled field pads the frame and scrolls the field clear', async () => {
    setDims({ width: 360, fontScale: 2 });
    const g = addGym();
    await openEditor(g);
    await fireEvent.press(legPressSwitch());
    const scroll = () => screen.getByTestId('gym-frame-scroll');
    const padding = () => StyleSheet.flatten(scroll().props.contentContainerStyle).paddingBottom as number;
    const base = padding();
    // The ScrollView mock's instance methods are one shared jest.fn each
    const scrollTo = (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
    scrollTo.mockClear();
    const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    // The focused sled field, its bottom at window y 700 + 56, under a keyboard whose top is at 500
    const focused = jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 700, 120, 56),
    } as never);
    try {
      await fireEvent(sled(), 'focus');
      await act(async () => {
        DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height: 340, screenY: 500, screenX: 0, width: 360 } });
      });
      expect(padding()).toBe(base + 340);
      expect(scrollTo).toHaveBeenCalledWith({ y: 256 + KEYBOARD_GAP, animated: true });
      await act(async () => {
        DeviceEventEmitter.emit('keyboardDidHide', { endCoordinates: { height: 0, screenY: 840, screenX: 0, width: 360 } });
      });
      expect(padding()).toBe(base);
    } finally {
      raf.mockRestore();
      focused.mockRestore();
    }
  });
});

describe('Plates you have', () => {
  it('lb profile: the checklist opens with the lb defaults ticked', async () => {
    const g = addGym();
    await openEditor(g);
    // No plates yet: the defaults in the profile's unit, pre-ticked (nothing written until Save)
    expect(screen.getByTestId('plates-have-value')).toHaveTextContent('45, 35, 25, 10, 5, 2.5 lb');
    await openSizes();
    // The sheet sits in the screen's overlay, not inside the scrolling editor (it sizes itself from
    // where it's mounted: inside the editor it was a sliver on the device)
    expect(screen.getByTestId('plates-sizes-sheet-standin', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(within(screen.getByTestId('equipment-editor', { includeHiddenElements: true })).queryByTestId('plates-sizes-sheet-standin', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Pounds' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(tickedSizes()).toEqual([...DEFAULT_PLATES.lb]);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByTestId('plates-have-value')).toHaveTextContent('45, 35, 25, 10, 5, 2.5 lb');
    // Only looking writes nothing
    await save();
    expect(opsFor(g.clientId)).toHaveLength(0);
    expect(row(g.clientId).plates).toBeNull();
  });

  it('kg profile: the kg defaults; switching the unit starts over at that unit\'s defaults', async () => {
    useProfile.setState({ profile: { ...(profileBefore ?? {}), units: 'metric' } as never });
    const g = addGym();
    await openEditor(g);
    await openSizes();
    expect(screen.getByRole('radio', { name: 'Kilograms' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(tickedSizes()).toEqual([...DEFAULT_PLATES.kg]);
    await fireEvent.press(screen.getByRole('radio', { name: 'Pounds' }));
    expect(tickedSizes()).toEqual([...DEFAULT_PLATES.lb]);
  });

  it('ticking and unticking: each size once, sorted high to low', async () => {
    const g = addGym();
    await openEditor(g);
    await openSizes();
    await fireEvent.press(sizeBox('35 pounds'));
    expect(tickedSizes()).not.toContain(35);
    await fireEvent.press(sizeBox('100 pounds'));
    await fireEvent.press(sizeBox('35 pounds'));
    expect(tickedSizes()).toEqual([100, 45, 35, 25, 10, 5, 2.5]);
    expect(toggleSize(newPlates('lb'), 45, 'lb')?.available).toEqual([35, 25, 10, 5, 2.5]);
    // toggling twice can never duplicate
    const twice = toggleSize(toggleSize(newPlates('lb'), 45, 'lb'), 45, 'lb');
    expect(twice?.available).toEqual([45, 35, 25, 10, 5, 2.5]);
    expect(new Set(twice?.available).size).toBe(twice?.available.length);
  });

  it('at most 12: a 13th is refused, the other boxes are disabled and the note says so', async () => {
    const twelve = [45, 35, 25, 10, 5, 2.5, 1.25, 1, 0.75, 0.5, 0.25, 3];
    const g = addGym({ unit: 'lb', available: twelve, machines: {} });
    await openEditor(g);
    await openSizes();
    expect(tickedSizes()).toHaveLength(MAX_PLATE_SIZES);
    expect(screen.getByTestId('plates-sizes-note')).toHaveTextContent('Up to 12 sizes. Untick one to add another.');
    const hundred = sizeBox('100 pounds');
    expect(hundred.props.accessibilityState).toMatchObject({ checked: false, disabled: true });
    await fireEvent.press(hundred);
    expect(tickedSizes()).toHaveLength(MAX_PLATE_SIZES);
    // Pure: a 13th leaves it unchanged
    const full: GymPlates = { unit: 'lb', available: twelve, machines: {} };
    expect(toggleSize(full, 100, 'lb')).toBe(full);
    // Untick one, and another can go in
    await fireEvent.press(sizeBox('3 pounds'));
    expect(sizeBox('100 pounds').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('a unit switch converts each sled once, rounded to 0.5 in the new unit, and resets the sizes', () => {
    // lb → kg: 90 lb = 40.82 kg → 41; 100 lb = 45.36 → 45.5; 0 stays 0 (unknown)
    const kg = setPlateUnit({ ...LEG_PRESS_90, machines: { 'leg-press': { base: 90 }, 'chest-press': { base: 100 }, 'seated-row': { base: 0 } } }, 'kg');
    expect(kg).toEqual({
      unit: 'kg',
      available: [...DEFAULT_PLATES.kg],
      machines: { 'leg-press': { base: 41 }, 'chest-press': { base: 45.5 }, 'seated-row': { base: 0 } },
    });
    expect(GymPlates.safeParse(kg).success).toBe(true);
    // kg → lb: 41 kg = 90.39 lb → 90.5; 20 kg = 44.09 → 44
    const lb = setPlateUnit({ unit: 'kg', available: [25, 20], machines: { 'leg-press': { base: 41 }, 'chest-press': { base: 20 } } }, 'lb');
    expect(lb).toEqual({ unit: 'lb', available: [...DEFAULT_PLATES.lb], machines: { 'leg-press': { base: 90.5 }, 'chest-press': { base: 44 } } });
    // The same unit changes nothing
    expect(setPlateUnit(LEG_PRESS_90, 'lb')).toBe(LEG_PRESS_90);
  });
});

describe('"Check your sled weights" after a unit switch (PM ruling)', () => {
  const note = () => screen.queryByTestId('plates-check-sled');
  const switchToKg = async () => {
    await openSizes();
    await fireEvent.press(screen.getByRole('radio', { name: 'Kilograms' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  };
  /** Back on the detail after Save: the Equipment row opens the screen again. */
  const reopen = async (g: GymRow) => {
    expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /^Equipment, / }));
    expect(await screen.findByTestId(`gym-equipment-${g.clientId}`)).toBeOnTheScreen();
  };

  it('shows once on the next open, then never again; device-only (no outbox op for it)', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    expect(note()).toBeNull();
    await switchToKg();
    // Not on the screen where the switch happened
    expect(note()).toBeNull();
    await save();
    expect(GymPlates.parse(row(g.clientId).plates)).toEqual({ unit: 'kg', available: [...DEFAULT_PLATES.kg], machines: { 'leg-press': { base: 41 } } });
    expect(opsFor(g.clientId)).toHaveLength(1);
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBe(JSON.stringify([g.clientId]));
    await reopen(g);
    expect(within(note()!).getByText('Check your sled weights')).toBeOnTheScreen();
    expect(note()!.props.accessibilityLabel).toBe('Check your sled weights');
    // Dismissed on view
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
    await save();
    await reopen(g);
    expect(note()).toBeNull();
    expect(opsFor(g.clientId)).toHaveLength(1);
  });

  it('editing a sled weight hides it', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    await switchToKg();
    await save();
    await reopen(g);
    expect(note()).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Empty weight (sled)' }));
    expect(sled().props.value).toBe('41.5');
    expect(note()).toBeNull();
  });

  it('no note without a unit switch', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Empty weight (sled)' }));
    await openSizes();
    await fireEvent.press(sizeBox('35 pounds'));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await save();
    expect(opsFor(g.clientId)).toHaveLength(1);
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
    await reopen(g);
    expect(note()).toBeNull();
  });

  it('no note for a unit switch with no plate-loaded machine (no sled to check)', async () => {
    const g = addGym({ unit: 'lb', available: [45, 25], machines: {} });
    await openEditor(g);
    await switchToKg();
    await save();
    expect(Storage.getItemSync(CHECK_SLED_KEY)).toBeNull();
    await reopen(g);
    expect(note()).toBeNull();
  });

  it('flag off: never shown, even when owed', async () => {
    const g = addGym(LEG_PRESS_90);
    Storage.setItemSync(CHECK_SLED_KEY, JSON.stringify([g.clientId]));
    useAppConfig.setState({ gymPlates: false });
    await openEditor(g);
    expect(note()).toBeNull();
  });
});

describe('Saving', () => {
  it('writes a valid GymPlates on the gym row and its outbox op (offline: queued, no network)', async () => {
    const g = addGym();
    await openEditor(g);
    await fireEvent.press(legPressSwitch());
    await fireEvent(sled(), 'focus');
    await fireEvent.changeText(sled(), '90');
    await fireEvent(sled(), 'blur');
    await save();
    const expected = { unit: 'lb', available: [45, 35, 25, 10, 5, 2.5], machines: { 'leg-press': { base: 90 } } };
    expect(GymPlates.parse(row(g.clientId).plates)).toEqual(expected);
    const ops = opsFor(g.clientId);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'update', status: 'pending' });
    expect(GymPlates.parse(ops[0].payload!.plates)).toEqual(expected);
  });

  it('turning off every machine and every size writes null', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    expect(sled().props.value).toBe('90');
    await fireEvent.press(legPressSwitch());
    await openSizes();
    for (const s of LEG_PRESS_90.available) await fireEvent.press(sizeBox(`${s} pounds`));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await save();
    expect(row(g.clientId).plates).toBeNull();
    const ops = opsFor(g.clientId);
    expect(ops).toHaveLength(1);
    expect(ops[0].payload).toHaveProperty('plates', null);
  });

  it('nothing changed: Save writes nothing', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    await save();
    expect(opsFor(g.clientId)).toHaveLength(0);
  });

  it('removing a family from the equipment drops its machine entry', async () => {
    const g = addGym({ ...LEG_PRESS_90, machines: { 'leg-press': { base: 90 }, 'chest-press': { base: 20 } } });
    await openEditor(g);
    await fireEvent.press(screen.getByRole('checkbox', { name: FAMILY_LABELS['leg-press'] }));
    await save();
    const saved = GymPlates.parse(row(g.clientId).plates);
    expect(saved.machines).toEqual({ 'chest-press': { base: 20 } });
    expect(GymPlates.parse(opsFor(g.clientId)[0].payload!.plates).machines).toEqual({ 'chest-press': { base: 20 } });
  });

  it('removing a family elsewhere (the gym day\'s "Not here") drops it in the same update', () => {
    const g = addGym(LEG_PRESS_90);
    updateGym(db, g.clientId, { equipment: removeFamily(row(g.clientId).equipment, 'leg-press') });
    expect(GymPlates.parse(row(g.clientId).plates).machines).toEqual({});
    expect(opsFor(g.clientId)[0].payload).toHaveProperty('plates');
    // With no machine and no size left it clears
    const h = addGym({ unit: 'lb', available: [], machines: { 'leg-press': { base: 90 } } });
    updateGym(db, h.clientId, { equipment: removeFamily(row(h.clientId).equipment, 'leg-press') });
    expect(row(h.clientId).plates).toBeNull();
    // Flag off: never touched (the server drops it on its side)
    useAppConfig.setState({ gymPlates: false });
    const k = addGym(LEG_PRESS_90);
    updateGym(db, k.clientId, { equipment: removeFamily(row(k.clientId).equipment, 'leg-press') });
    expect(opsFor(k.clientId)[0].payload).not.toHaveProperty('plates');
    expect(row(k.clientId).plates).toEqual(LEG_PRESS_90);
  });

  it('platesToSave: sorted, deduped, unknown families dropped, null when empty', () => {
    const eq = PRESETS['big-box'];
    expect(platesToSave(null, eq)).toBeNull();
    expect(platesToSave({ unit: 'lb', available: [], machines: {} }, eq)).toBeNull();
    expect(platesToSave({ unit: 'lb', available: [5, 45, 5], machines: {} }, eq)).toEqual({ unit: 'lb', available: [45, 5], machines: {} });
  });
});

describe('spoken labels and the cover screen', () => {
  it('every plate control says what it is in words', async () => {
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    expect(legPressSwitch()).toBeOnTheScreen();
    expect(sled().props.accessibilityLabel).toBe('Empty weight, 90 pounds');
    expect(screen.getByRole('button', { name: 'Heavier, Empty weight (sled)' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Plates you have: 45, 35, 25, 10, 5, 2.5 pounds' })).toBeOnTheScreen();
    await openSizes();
    expect(sizeBox('2.5 pounds')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Kilograms' })).toBeOnTheScreen();
  });

  it.each([1, 2])('360 dp at %s× text: every plate control is at least 48 dp, nothing is cut', async (fontScale) => {
    setDims({ width: 360, fontScale });
    const g = addGym(LEG_PRESS_90);
    await openEditor(g);
    const atLeast48 = (el: ReturnType<typeof screen.getByTestId>) => {
      const style = StyleSheet.flatten(typeof el.props.style === 'function' ? el.props.style({ pressed: false }) : el.props.style);
      expect(style.height ?? style.minHeight).toBeGreaterThanOrEqual(48);
      if (style.width !== undefined) expect(style.width).toBeGreaterThanOrEqual(48);
    };
    for (const s of screen.getAllByRole('switch')) atLeast48(s);
    for (const b of screen.getAllByRole('button', { name: /Empty weight/ })) atLeast48(b);
    atLeast48(sled());
    atLeast48(screen.getByTestId('plates-have-row'));
    await openSizes();
    for (const b of screen.getAllByTestId(/^plates-size-|^plates-unit-/)) atLeast48(b);
    expect(screen.queryAllByText(/./).filter((t) => t.props.numberOfLines)).toHaveLength(0);
  });
});
