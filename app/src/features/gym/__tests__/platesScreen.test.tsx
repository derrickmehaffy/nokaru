/**
 * Plate math on the gym day (plates spec §5, PM rulings 2026-12-01), through the real tap path:
 * "Plates" beside the weight label → the sheet → "Use 95" sets the lift's weight.
 *
 * The gym row's stored `plates` column (migration 0018) is written directly, as a pull stores it.
 * Shown only with app-config `gymPlates: true`, valid plate data on the gym, and a plate-loaded
 * machine listed in it.
 *
 * Jest has no layout engine: "no height above Set 1" is checked through styles and the tree, as in
 * coverLayout.test.tsx.
 */
import { AppState, PixelRatio, StyleSheet, Vibration, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Storage from 'expo-sqlite/kv-store';
import { eq } from 'drizzle-orm';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { createGym } from '@/features/gyms/data';
import { resetShowBothCache, SHOW_BOTH_KEY } from '@/features/preferences/prefs';
import { gyms } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DRAFT_KEY, loadDraft, saveDraft } from '../draft';
import { setRateSets } from '../rateSets';
import { GymDayScreen, PLATES_HIT_SLOP } from '../GymDayScreen';
import { TRIP_KEY } from '../gymToday';
import type { GymPlates } from '../plates';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '../readiness';

/** What the gym row's `plates` column holds when the day opens (undefined: nothing, as today's rows). */
const mockPlates: { value: unknown } = { value: undefined };
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('../restCountdown', () => ({ showRestCountdown: jest.fn(), clearRestCountdown: jest.fn() }));

const mockDims = {
  value: { width: 360, height: 840, scale: 3, fontScale: 1 },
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

// Sunday, Nov 29 2026, local noon: "today" is the 29th in every zone.
const T0 = new Date(2026, 10, 29, 12).getTime();
const SLED_90: GymPlates = { unit: 'lb', available: [45, 25], machines: { 'leg-press': { base: 90 } } };

let db: Db;
let gymId: string;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  setClock(() => Date.now());
  db = createDb('memory');
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(
    (_t, _h: (s: AppStateStatus) => void) => ({ remove: jest.fn() }) as unknown as ReturnType<typeof AppState.addEventListener>,
  );
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  setDims({ width: 360, height: 840, fontScale: 1 });
  jest.spyOn(PixelRatio, 'getFontScale').mockImplementation(() => mockDims.value.fontScale);
  resetAppConfig();
  useAppConfig.setState({ gymPlates: true });
  mockPlates.value = SLED_90;
  gymId = createGym(db, { name: 'Downtown', preset: 'big-box', isDefault: true }).clientId;
});

afterEach(() => {
  setClock(null);
  jest.useRealTimers();
  jest.restoreAllMocks();
  resetAppConfig();
  Storage.removeItemSync(DRAFT_KEY);
});

async function openGymDay(onOpenGymEquipment?: (gymClientId: string) => void) {
  // Stored as a pull stores it: straight into the column, never checked on the way in.
  db.update(gyms).set({ plates: (mockPlates.value ?? null) as never }).where(eq(gyms.clientId, gymId)).run();
  const m = mockDims.value;
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: m.width, height: m.height }, insets: { top: 24, left: 0, right: 0, bottom: 48 } }}>
      <ThemeProvider>
        <GymDayScreen db={db} keepAwake={false} onOpenGymEquipment={onOpenGymEquipment} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
}

async function setWeight(text: string) {
  await fireEvent.changeText(screen.getByTestId('weight-leg-press'), text);
}

type El = ReturnType<typeof screen.getByTestId>;
const flat = (el: El) => (StyleSheet.flatten(el.props.style as never) ?? {}) as Record<string, unknown>;
const textOf = (el: El): string =>
  ((el.children ?? []) as (El | string)[]).map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

describe('the real tap path', () => {
  it('Plates → the sheet splits the sled from the plates → "Use 190" sets the weight', async () => {
    await openGymDay();
    await setWeight('192.5');
    const button = screen.getByTestId('plates-leg-press');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Plates for Leg press');
    expect(button.props.accessibilityHint).toBe('Shows what to load on each side');
    expect(screen.getByText('Plates')).toBeOnTheScreen();
    await fireEvent.press(button);

    expect(screen.getByTestId('plates-sheet')).toBeOnTheScreen();
    expect(screen.getByText('Plates for Leg press')).toBeOnTheScreen();
    expect(textOf(screen.getByTestId('plates-for'))).toBe('For 192.5 lb');
    const load = screen.getByTestId('plates-load');
    expect(textOf(load)).toBe('Sled 90 + 2×25 per side');
    expect(load.props.accessibilityLabel).toBe('Sled 90 pounds. Per side: two 25 pound plates.');
    const closest = screen.getByTestId('plates-closest');
    expect(textOf(closest)).toBe('Closest you can load: 190 (2.5 under)');
    expect(closest.props.accessibilityLabel).toBe('Closest you can load: 190 pounds, 2.5 pounds under.');
    expect(textOf(screen.getByTestId('plates-sizes'))).toBe('Plate sizes: 25 lb');
    expect(screen.getByTestId('plates-sizes').props.accessibilityLabel).toBe('Plate sizes: 25 pounds');
    const use = screen.getByTestId('plates-use');
    expect(use.props.accessibilityLabel).toBe('Use 190 pounds for Leg press');
    expect(screen.getByText('Use 190')).toBeOnTheScreen();

    // Never snapped silently: the weight is still what was typed until Use is tapped.
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('192.5');
    await fireEvent.press(use);
    expect(screen.queryByTestId('plates-sheet')).toBeNull();
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('190');

    // Now exact: no "Closest" and no Use.
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(textOf(screen.getByTestId('plates-load'))).toBe('Sled 90 + 2×25 per side');
    expect(screen.queryByTestId('plates-closest')).toBeNull();
    expect(screen.queryByTestId('plates-use')).toBeNull();
    await fireEvent.press(screen.getByTestId('plates-close'));
    expect(screen.queryByTestId('plates-sheet')).toBeNull();
  });

  it('an unknown sled (0): "Plates only", and the PM\'s "Use 95"', async () => {
    mockPlates.value = { unit: 'lb', available: [45, 2.5], machines: { 'leg-press': { base: 0 } } };
    await openGymDay();
    await setWeight('97.5');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(textOf(screen.getByTestId('plates-load'))).toBe('Plates only: 45 + 2.5 per side');
    expect(screen.getByTestId('plates-load').props.accessibilityLabel).toBe(
      'Plates only. Per side: one 45 pound plate and one 2.5 pound plate.',
    );
    expect(textOf(screen.getByTestId('plates-closest'))).toBe('Closest you can load: 95 (2.5 under)');
    expect(textOf(screen.getByTestId('plates-sizes'))).toBe('Plate sizes: 45, 2.5 lb');
    await fireEvent.press(screen.getByText('Use 95'));
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('95');
  });

  it('below the sled: "Lightest you can load" is the sled, and Use sets it (PM)', async () => {
    await openGymDay();
    await setWeight('80');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(textOf(screen.getByTestId('plates-load'))).toBe('Just the sled: 90');
    expect(textOf(screen.getByTestId('plates-closest'))).toBe('Lightest you can load: 90 (10 over)');
    expect(screen.getByTestId('plates-closest').props.accessibilityLabel).toBe('Lightest you can load: 90 pounds, 10 pounds over.');
    expect(screen.queryByTestId('plates-sizes')).toBeNull();
    await fireEvent.press(screen.getByText('Use 90'));
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('90');
  });

  it('above the sled but short of a pair: "Closest", at or below, never "Lightest"', async () => {
    await openGymDay();
    await setWeight('95');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(textOf(screen.getByTestId('plates-closest'))).toBe('Closest you can load: 90 (5 under)');
    expect(screen.queryByText(/Lightest/)).toBeNull();
    await fireEvent.press(screen.getByText('Use 90'));
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('90');
  });

  it('Show both: "For" gives the other unit after the plates\' own, in words for TalkBack (preferences.md §3)', async () => {
    Storage.setItemSync(SHOW_BOTH_KEY, '1');
    resetShowBothCache();
    try {
      await openGymDay();
      await setWeight('61.5');
      await fireEvent.press(screen.getByTestId('plates-leg-press'));
      expect(textOf(screen.getByTestId('plates-for'))).toBe('For 61.5 lb (27.9 kg)');
      expect(screen.getByTestId('plates-for').props.accessibilityLabel).toBe('For 61.5 pounds, 27.9 kilograms');
    } finally {
      Storage.removeItemSync(SHOW_BOTH_KEY);
      resetShowBothCache();
    }
  });
});

describe('a unit mismatch: the button, then one line and no math (PM)', () => {
  it.each([
    ['kg plates, a lift in lb', 'kg', 'kilograms'],
  ])('%s', async (_name, unit, spoken) => {
    mockPlates.value = { ...SLED_90, unit };
    await openGymDay();
    await setWeight('192.5');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    const line = screen.getByTestId('plates-unit-mismatch');
    expect(textOf(line)).toBe(`Plate sizes are in ${unit}; change them in your gym's equipment`);
    expect(line.props.accessibilityLabel).toBe(`Plate sizes are in ${spoken}; change them in your gym's equipment`);
    for (const id of ['plates-for', 'plates-load', 'plates-closest', 'plates-use', 'plates-sizes']) expect(screen.queryByTestId(id)).toBeNull();
    await fireEvent.press(screen.getByTestId('plates-close'));
    expect(screen.queryByTestId('plates-sheet')).toBeNull();
    expect(screen.getByTestId('weight-leg-press').props.value).toBe('192.5');
  });
});

describe("the mismatch line links to this gym's equipment (QA 1 follow-up 1 on #391)", () => {
  it('"Change plate sizes" closes the sheet and opens the gym\'s equipment screen', async () => {
    mockPlates.value = { ...SLED_90, unit: 'kg' };
    const open = jest.fn();
    await openGymDay(open);
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    const link = screen.getByTestId('plates-edit');
    expect(link.props.accessibilityLabel).toBe("Change plate sizes in your gym's equipment");
    expect(textOf(link)).toBe('Change plate sizes');
    const style = StyleSheet.flatten(typeof link.props.style === 'function' ? link.props.style({ pressed: false }) : link.props.style);
    expect(style.height ?? style.minHeight).toBeGreaterThanOrEqual(48);
    await fireEvent.press(link);
    expect(open).toHaveBeenCalledWith(gymId);
    expect(screen.queryByTestId('plates-sheet')).toBeNull();
  });

  it('without a way to open the equipment screen, no link', async () => {
    mockPlates.value = { ...SLED_90, unit: 'kg' };
    await openGymDay();
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(screen.getByTestId('plates-unit-mismatch')).toBeOnTheScreen();
    expect(screen.queryByTestId('plates-edit')).toBeNull();
  });

  it('a matching unit has no link (the math is shown instead)', async () => {
    await openGymDay(jest.fn());
    await setWeight('190');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    expect(screen.queryByTestId('plates-edit')).toBeNull();
  });
});

describe('the reverse mismatch: a kg lift, lb plates', () => {
  it('says the plates are in lb, with no math', async () => {
    // The lift's own unit lives on the draft (the last session's unit for that exercise): log this
    // lift in kg as a saved draft would, then reopen the day.
    await openGymDay();
    const draft = loadDraft()!;
    saveDraft({ ...draft, exercises: { ...draft.exercises, 'leg-press': { ...draft.exercises['leg-press'], unit: 'kg', weightText: '80' } } });
    await screen.unmount();
    await openGymDay();
    expect(textOf(screen.getByTestId('weight-label-leg-press'))).toBe('Weight · kg');
    await fireEvent.press(screen.getByTestId('plates-leg-press'));
    const line = screen.getByTestId('plates-unit-mismatch');
    expect(textOf(line)).toBe("Plate sizes are in lb; change them in your gym's equipment");
    expect(line.props.accessibilityLabel).toBe("Plate sizes are in pounds; change them in your gym's equipment");
    for (const id of ['plates-for', 'plates-load', 'plates-closest', 'plates-use', 'plates-sizes']) expect(screen.queryByTestId(id)).toBeNull();
  });
});

describe('hidden unless everything says yes', () => {
  it('the flag off (an older or self-hosted server)', async () => {
    useAppConfig.setState({ gymPlates: false });
    await openGymDay();
    expect(screen.getByTestId('weight-leg-press')).toBeOnTheScreen();
    expect(screen.queryByTestId('plates-leg-press')).toBeNull();
  });

  it('the gym has no plate data (today\'s rows), or it is invalid', async () => {
    for (const v of [undefined, null, { unit: 'lb', available: [45, 45], machines: {} }]) {
      mockPlates.value = v;
      await openGymDay();
      expect(screen.getByTestId('weight-leg-press')).toBeOnTheScreen();
      expect(screen.queryByTestId('plates-leg-press')).toBeNull();
      await screen.unmount();
    }
  });

  it('the lift is not plate-loaded here: the machine is not listed', async () => {
    mockPlates.value = { unit: 'lb', available: [45], machines: { 'chest-press': { base: 0 } } };
    await openGymDay();
    expect(screen.getByTestId('weight-leg-press')).toBeOnTheScreen();
    expect(screen.queryByTestId('plates-leg-press')).toBeNull();
  });


  it('a swap to a dumbbell exercise: the exercise shown decides, so no Plates', async () => {
    await openGymDay();
    expect(screen.getByTestId('plates-leg-press')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('more-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-open-leg-press'));
    await fireEvent.press(screen.getByTestId('swap-leg-press-goblet-squat'));
    expect(screen.getByTestId('weight-leg-press')).toBeOnTheScreen();
    expect(screen.queryByTestId('plates-leg-press')).toBeNull();
  });
});

describe('the cover: no height above Set 1', () => {
  it.each([
    ['1×', 1],
    ['1.3×', 1.3],
    ['2×', 2],
  ])('at %s the weight row keeps its height and Set 1 follows it', async (_name, fontScale) => {
    setDims({ fontScale });
    await openGymDay();
    const row = screen.getByTestId('weight-row-leg-press');
    const slot = screen.getByTestId('weight-label-slot-leg-press');
    const labelEl = screen.getByTestId('weight-label-leg-press');
    const button = screen.getByTestId('plates-leg-press');
    const field = screen.getByTestId('weight-leg-press');
    // The button lives in the label's place in the same row: no new row in the card.
    expect(slot.parent).toBe(row);
    expect(labelEl.parent).toBe(slot);
    const siblings = (row.parent!.children as El[]).filter((c) => typeof c === 'object');
    expect(siblings[siblings.indexOf(row) + 1].props.testID).toBe('set-leg-press-0');
    expect(flat(row)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });

    // No padding, margin or min height: the 48 dp target is the hit slop alone.
    const style = flat(button);
    for (const k of ['padding', 'paddingVertical', 'paddingTop', 'paddingBottom', 'margin', 'marginTop', 'marginBottom', 'minHeight', 'height']) {
      expect(style[k]).toBeUndefined();
    }
    const words = screen.getByText('Plates');
    const lineHeight = flat(words).lineHeight as number;
    expect(flat(labelEl).lineHeight).toBe(lineHeight);
    expect(words.props.numberOfLines).toBe(1);
    expect(button.props.hitSlop).toBe(PLATES_HIT_SLOP);
    expect(lineHeight + PLATES_HIT_SLOP.top + PLATES_HIT_SLOP.bottom).toBeGreaterThanOrEqual(48);
    // "Plates" is wider than 24 dp at any text size.
    expect(24 + PLATES_HIT_SLOP.left + PLATES_HIT_SLOP.right).toBeGreaterThanOrEqual(48);

    const fieldHeight = flat(field).minHeight as number;
    if (fontScale > 1.3) {
      // Large text: the label already has its own line; Plates sits after it on that line.
      expect(flat(slot)).toMatchObject({ width: '100%', flexDirection: 'row' });
    } else {
      // Beside the stepper: the label and Plates stack in the label's place, and two lines stay
      // shorter than the 56 dp field, which sets the row's height as before.
      expect(flat(slot)).toMatchObject({ flex: 1, minWidth: 48 });
      expect(flat(slot).flexDirection ?? 'column').toBe('column');
      // Label, Plates and what the number means (1.9.1): at 1× three lines, inside the 56 dp field.
      // Above 1× the meaning can wrap (QA 2 on #816), so it takes its own line under the row and the
      // label's place keeps its two lines beside the field.
      if (fontScale === 1) {
        expect(3 * lineHeight).toBeLessThanOrEqual(fieldHeight);
        expect(screen.getByTestId('weight-basis-leg-press').parent).toBe(slot);
      } else {
        expect(2 * lineHeight * fontScale).toBeLessThanOrEqual(fieldHeight);
        expect(screen.getByTestId('weight-basis-leg-press').parent).not.toBe(slot);
      }
    }
    // Above 1× (and at large text) the meaning is a full-width line, the row's last
    if (fontScale > 1) {
      const own = screen.getByTestId('weight-basis-line-leg-press');
      expect(own.parent).toBe(row);
      expect(flat(own)).toMatchObject({ width: '100%' });
      expect(textOf(own)).toBe('with the sled');
    }
  });

  it('without plates the weight row is exactly as before', async () => {
    mockPlates.value = undefined;
    await openGymDay();
    expect(screen.queryByTestId('weight-label-slot-leg-press')).toBeNull();
    const labelEl = screen.getByTestId('weight-label-leg-press');
    expect(labelEl.parent).toBe(screen.getByTestId('weight-row-leg-press'));
    expect(flat(labelEl)).toMatchObject({ flex: 1, minWidth: 48 });
  });
});

// What the weight number means (1.9.1, owner decision 2026-12-16), under the label and spoken with it.
describe('the weight basis', () => {
  it('a plate-loaded machine with no known sled: "plates only, not the sled"', async () => {
    mockPlates.value = { unit: 'lb', available: [45, 2.5], machines: { 'leg-press': { base: 0 } } };
    await openGymDay();
    // Short on the card (PM, QA 2 on #816); the spoken label keeps the full words
    expect(textOf(screen.getByTestId('weight-basis-leg-press'))).toBe('plates only');
    expect(screen.getByTestId('weight-label-leg-press').props.accessibilityLabel).toBe('Weight · pounds, plates only, not the sled');
  });

  it('a known sled keeps its math and says "with the sled"', async () => {
    await openGymDay();
    expect(textOf(screen.getByTestId('weight-basis-leg-press'))).toBe('with the sled');
  });

  it('a machine the gym does not list as plate-loaded is a stack', async () => {
    mockPlates.value = undefined;
    await openGymDay();
    expect(textOf(screen.getByTestId('weight-basis-leg-press'))).toBe('stack');
    expect(screen.getByTestId('weight-label-leg-press').props.accessibilityLabel).toBe('Weight · pounds, stack');
  });
});

describe('#950: rate each set, while the server stores it (app-config setEffort)', () => {
  afterEach(() => setRateSets(false));

  it('Easy · OK · Hard under the last ticked working set, optional; a tap rates it, again clears it', async () => {
    useAppConfig.setState({ setEffort: true });
    setRateSets(true);
    await openGymDay();
    expect(screen.queryByTestId(/^effort-leg-press-/)).toBeNull();
    const firstWorking = loadDraft()!.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${firstWorking}`));
    const group = screen.getByTestId(`effort-leg-press-${firstWorking}`);
    expect(group.props.accessibilityLabel).toMatch(/^How Leg press Set 1 felt$/);
    await fireEvent.press(screen.getByTestId(`effort-leg-press-${firstWorking}-hard`));
    expect(loadDraft()!.exercises['leg-press'].sets[firstWorking]!.effort).toBe('hard');
    expect(screen.getByTestId(`effort-leg-press-${firstWorking}-hard`).props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByTestId(`effort-leg-press-${firstWorking}-hard`));
    expect(loadDraft()!.exercises['leg-press'].sets[firstWorking]).not.toHaveProperty('effort');
  });

  it('no chips while the server does not store them, or with "Rate each set" off', async () => {
    useAppConfig.setState({ setEffort: true });
    setRateSets(false);
    await openGymDay();
    const row = loadDraft()!.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${row}`));
    expect(screen.queryByTestId(`effort-leg-press-${row}`)).toBeNull();
  });

  it('no chips while the server does not store them', async () => {
    useAppConfig.setState({ setEffort: false });
    setRateSets(true);
    await openGymDay();
    const firstWorking = loadDraft()!.exercises['leg-press'].sets.findIndex((s) => !s.warmup);
    await fireEvent.press(screen.getByTestId(`toggle-leg-press-${firstWorking}`));
    expect(screen.queryByTestId(`effort-leg-press-${firstWorking}`)).toBeNull();
  });
});

describe('a lift\'s setup note at this gym (gym.md "Setup notes", Research 38 item 3)', () => {
  it('"Add setup note" under the lift → the sheet → the note shows, said as "Setup at this gym", and is kept on the gym', async () => {
    useAppConfig.setState({ setupNotes: true });
    await openGymDay();
    const add = screen.getByTestId('setup-note-leg-press');
    expect(add.props.accessibilityLabel).toBe('Add a setup note for Leg press at this gym');
    await fireEvent.press(add);
    expect(screen.getByTestId('setup-note-field')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('setup-note-field'), '  Seat 4 · pin 7 ');
    await fireEvent.press(screen.getByTestId('setup-note-save'));
    expect(screen.queryByTestId('setup-note-field')).toBeNull();
    const line = screen.getByTestId('setup-note-leg-press');
    expect(textOf(line)).toBe('Seat 4 · pin 7');
    expect(line.props.accessibilityLabel).toBe('Setup at this gym: Seat 4 · pin 7. Tap to change.');
    expect(db.select().from(gyms).where(eq(gyms.clientId, gymId)).get()?.setupNotes).toEqual({ 'leg-press': 'Seat 4 · pin 7' });

    // Clear: back to the link, and the gym keeps none
    await fireEvent.press(line);
    await fireEvent.press(screen.getByTestId('setup-note-clear'));
    expect(textOf(screen.getByTestId('setup-note-leg-press'))).toBe('Add setup note');
    expect(db.select().from(gyms).where(eq(gyms.clientId, gymId)).get()?.setupNotes ?? null).toBeNull();
  });

  it('no line while the server does not store them', async () => {
    useAppConfig.setState({ setupNotes: false });
    await openGymDay();
    expect(screen.queryByTestId('setup-note-leg-press')).toBeNull();
  });
});
