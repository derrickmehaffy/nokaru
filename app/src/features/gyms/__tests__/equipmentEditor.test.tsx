/**
 * The equipment editor, the live plan preview and the bands tip (task E2; phase 2 brief
 * §1.3, §1.4, §2, §3.4, §5, §6.5).
 */
import { Stack } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import { PRESETS } from '@nokaru/shared';

import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymEquipmentRoute from '@/app/settings/gyms/[clientId]/equipment';
import GymsLayout from '@/app/settings/gyms/_layout';
import AddGymRoute from '@/app/settings/gyms/add';
import AddEquipmentRoute from '@/app/settings/gyms/add-equipment';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { listOps } from '@/data/outbox';
import { outbox, syncState } from '@/data/schema';
import { BANDS_TIP_KEY, isBandsTipDismissed } from '@/features/gyms/bandsTip';
import { createGym, listGyms } from '@/features/gyms/data';
import * as preview from '@/features/gyms/preview';
import { gyms, type EquipmentProfileValue, type GymRow } from '@/features/gyms/schema';
import { useAddGymDraft } from '@/state/addGymDraft';
import { useEquipmentDraft } from '@/state/equipmentDraft';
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
  'settings/gyms/add': AddGymRoute,
  'settings/gyms/add-equipment': AddEquipmentRoute,
  'settings/gyms/[clientId]': GymDetailRoute,
  'settings/gyms/[clientId]/equipment': GymEquipmentRoute,
  'settings/index': () => <Text>Settings</Text>,
};

beforeEach(() => {
  setDims({ width: 360, height: 840, fontScale: 1 });
  clockMs = Date.parse('2026-11-29T12:00:00.000Z');
  setClock(() => clockMs);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  Storage.removeItemSync(BANDS_TIP_KEY);
  useAddGymDraft.getState().reset();
  useEquipmentDraft.getState().reset();
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  jest.restoreAllMocks();
});

const addGym = (name: string, over: Partial<Parameters<typeof createGym>[1]> = {}) => {
  clockMs += 1000;
  return createGym(db, { name, preset: 'big-box', ...over });
};
/** As if the gym's create had reached the server: later edits are update ops of their own. */
const synced = (g: GymRow) => {
  db.update(gyms).set({ documentId: `doc-${g.clientId}` }).where(eq(gyms.clientId, g.clientId)).run();
  db.delete(outbox).where(eq(outbox.clientId, g.clientId)).run();
  return g;
};
const row = (clientId: string) => db.select().from(gyms).where(eq(gyms.clientId, clientId)).get()!;
const opsFor = (clientId: string) => listOps(db).filter((o) => o.clientId === clientId);
const box = (label: string) => screen.getByRole('checkbox', { name: label });
const ticked = (label: string) => box(label).props.accessibilityState?.checked === true;
const card = (label: string) => screen.getByRole('radio', { name: new RegExp(`^${label.replace('+', '\\+')},`) });

async function openDetail(g: GymRow) {
  await renderRouter(routes, { initialUrl: '/settings/gyms' });
  if (mockDims.value.width < 600) await fireEvent.press(await screen.findByTestId(`gym-row-${g.clientId}`));
  else await fireEvent.press(within(await screen.findByTestId('gyms-list-pane')).getByTestId(`gym-row-${g.clientId}`));
  expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
}
/** Detail → the Equipment row → the editor. */
async function openEditor(g: GymRow) {
  await openDetail(g);
  await fireEvent.press(screen.getByRole('button', { name: /^Equipment, / }));
  expect(await screen.findByTestId(`gym-equipment-${g.clientId}`)).toBeOnTheScreen();
}
const saveButton = () => screen.getByRole('button', { name: 'Save' });

describe('Equipment editor', () => {
  it('preset cards sit above the checklist on the cover; the ticks match the preset', async () => {
    const g = addGym('Hotel', { preset: 'hotel' });
    await openEditor(g);
    const editor = screen.getByTestId('equipment-editor');
    const kids = editor.children as unknown[];
    const order = ['equipment-presets', 'equipment-checklist'].map((id) => kids.indexOf(within(editor).getByTestId(id)));
    expect(order[0]).toBeGreaterThanOrEqual(0);
    expect(order[0]).toBeLessThan(order[1]);
    expect(card('Hotel gym').props.accessibilityState).toMatchObject({ checked: true });
    for (const l of ['Dumbbells', 'Weight bench', 'Bike', 'Treadmill']) expect(ticked(l)).toBe(true);
    for (const l of ['Leg press machine', 'Cable station', 'Elliptical', 'Resistance bands']) expect(ticked(l)).toBe(false);
    expect(screen.getAllByRole('checkbox')).toHaveLength(35);
    // The cover screen has no side preview.
    expect(screen.queryByTestId('plan-preview')).toBeNull();
  });

  it('choosing a preset after customising asks equip.preset.replace; Keep mine changes nothing', async () => {
    const g = addGym('Hotel', { preset: 'hotel' });
    await openEditor(g);
    // Not customised: a card applies at once.
    await fireEvent.press(card('Big-box gym'));
    expect(ticked('Leg press machine')).toBe(true);
    expect(screen.queryByTestId('preset-replace-panel')).toBeNull();
    await fireEvent.press(box('Leg press machine'));
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Custom (from Big-box gym)');
    await fireEvent.press(card('Hotel gym'));
    const sheet = await screen.findByTestId('preset-replace-panel');
    expect(within(sheet).getByText('Switch to Hotel gym? Your equipment changes will be replaced.')).toBeOnTheScreen();
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Keep mine' }));
    expect(screen.queryByTestId('preset-replace-panel')).toBeNull();
    expect(ticked('Leg press machine')).toBe(false);
    expect(ticked('Chest press machine')).toBe(true);
    await fireEvent.press(card('Hotel gym'));
    await fireEvent.press(within(screen.getByTestId('preset-replace-panel')).getByRole('button', { name: 'Switch' }));
    expect(ticked('Chest press machine')).toBe(false);
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Hotel gym');
    // Nothing is written until Save.
    expect(opsFor(g.clientId).filter((o) => o.op === 'update')).toHaveLength(0);
  });

  it('attribute rows appear only under ticked leg curl, dumbbells, bench and treadmill', async () => {
    const g = addGym('Home', { preset: 'bodyweight', equipment: {} });
    await openEditor(g);
    for (const f of ['leg-curl', 'dumbbells', 'bench', 'treadmill']) expect(screen.queryByTestId(`attr-${f}`)).toBeNull();
    for (const l of ['Leg curl machine', 'Dumbbells', 'Weight bench', 'Treadmill', 'Bike', 'Cable station']) {
      await fireEvent.press(box(l));
    }
    expect(screen.getAllByTestId(/^attr-/).map((n) => n.props.testID)).toEqual(['attr-leg-curl', 'attr-dumbbells', 'attr-bench', 'attr-treadmill']);
    // D10 fallbacks with no preset value: both, 50 lb, not adjustable, 12 %.
    expect(within(screen.getByTestId('attr-leg-curl')).getByRole('radio', { name: 'Both' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(within(screen.getByTestId('attr-dumbbells')).getByText('50 lb')).toBeOnTheScreen();
    expect(within(screen.getByTestId('attr-bench')).getByRole('radio', { name: 'No' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(within(screen.getByTestId('attr-treadmill')).getByText('12%')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Heaviest pair' }));
    expect(within(screen.getByTestId('attr-dumbbells')).getByText('55 lb')).toBeOnTheScreen();
    await fireEvent.press(within(screen.getByTestId('attr-dumbbells')).getByRole('button', { name: 'Not sure' }));
    expect(within(screen.getByTestId('attr-dumbbells')).getByText('50 lb')).toBeOnTheScreen();
    await fireEvent.press(box('Treadmill'));
    expect(screen.queryByTestId('attr-treadmill')).toBeNull();
    await fireEvent.press(saveButton());
    expect(row(g.clientId).equipment).toEqual({
      'leg-curl': { variants: ['seated', 'lying'] },
      dumbbells: { maxLb: 50 },
      bench: { adjustable: false },
      bike: {},
      cable: {},
    });
  });

  it('the lift library families: each named, and rows under ticked rack, kettlebells and calf raise (1.9)', async () => {
    const g = addGym('Home', { preset: 'bodyweight', equipment: {} });
    await openEditor(g);
    for (const l of ['Barbell', 'Squat or power rack', 'Kettlebells', 'Calf raise machine', 'Pec deck / rear-delt fly']) {
      await fireEvent.press(box(l));
    }
    expect(screen.getAllByTestId(/^attr-/).map((n) => n.props.testID)).toEqual(['attr-calf-raise', 'attr-rack', 'attr-kettlebells']);
    // A new rack's safeties are Not sure (unset), shown picked (QA 2 on 1.9.1); No and Yes aren't
    const rack = screen.getByTestId('attr-rack');
    const checked = (name: string) => within(rack).getByRole('radio', { name }).props.accessibilityState.checked;
    expect([checked('Yes'), checked('No'), checked('Not sure')]).toEqual([false, false, true]);
    await fireEvent.press(within(rack).getByRole('radio', { name: 'No' }));
    expect([checked('Yes'), checked('No'), checked('Not sure')]).toEqual([false, true, false]);
    await fireEvent.press(within(rack).getByRole('radio', { name: 'Not sure' }));
    expect([checked('Yes'), checked('No'), checked('Not sure')]).toEqual([false, false, true]);
    await fireEvent.press(within(rack).getByRole('radio', { name: 'Yes' }));
    expect(within(screen.getByTestId('attr-kettlebells')).getByText('35 lb')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Heaviest kettlebell' }));
    expect(within(screen.getByTestId('attr-calf-raise')).getByRole('radio', { name: 'Both' }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(within(screen.getByTestId('attr-calf-raise')).getByRole('radio', { name: 'Standing' }));
    await fireEvent.press(saveButton());
    expect(row(g.clientId).equipment).toEqual({
      barbell: {},
      rack: { safeties: true },
      kettlebells: { maxLb: 40 },
      'calf-raise': { variants: ['standing'] },
      'pec-deck': {},
    });
  });

  it('dumbbells show in kg for a kg user and are stored in lb', async () => {
    const { useProfile } = jest.requireActual<typeof import('@/state/profile')>('@/state/profile');
    const before = useProfile.getState().profile;
    useProfile.setState({ profile: { ...(before ?? {}), units: 'metric' } as never });
    try {
      const g = addGym('Hotel', { preset: 'hotel' });
      await openEditor(g);
      expect(within(screen.getByTestId('attr-dumbbells')).getByText('22 kg')).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Heaviest pair' }));
      expect(within(screen.getByTestId('attr-dumbbells')).getByText('24 kg')).toBeOnTheScreen();
      await fireEvent.press(saveButton());
      expect(row(g.clientId).equipment.dumbbells).toEqual({ maxLb: 55 });
    } finally {
      useProfile.setState({ profile: before });
    }
  });

  it('"I\'m not sure what\'s here" keeps the preset and shows equip.notSure.body; it is offered only before any edit', async () => {
    const g = addGym('Hotel', { preset: 'hotel' });
    await openEditor(g);
    const notSure = () => screen.queryByRole('button', { name: "I'm not sure what's here" });
    expect(notSure()).toBeOnTheScreen();
    // An edit hides it (it would drop the edit); undoing the edit brings it back.
    await fireEvent.press(box('Elliptical'));
    expect(notSure()).toBeNull();
    await fireEvent.press(box('Elliptical'));
    expect(notSure()).toBeOnTheScreen();
    await fireEvent.press(notSure()!);
    expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
    expect(screen.getByText('That\'s fine. Tap "Not here" in a session and Nokaru will update this.')).toBeOnTheScreen();
    expect(row(g.clientId).equipment).toEqual(PRESETS.hotel);
    expect(row(g.clientId).preset).toBe('hotel');
    expect(opsFor(g.clientId).filter((o) => o.op === 'update')).toHaveLength(0);
  });

  it('"Custom (from Big-box gym)" shows when the ticks differ from the preset', async () => {
    const g = synced(addGym('Downtown'));
    await openEditor(g);
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Big-box gym');
    await fireEvent.press(box('Elliptical'));
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Custom (from Big-box gym)');
    // Ticking it back matches the preset again.
    await fireEvent.press(box('Elliptical'));
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent(/^Big-box gym$/);
    await fireEvent.press(box('Elliptical'));
    await fireEvent.press(saveButton());
    expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
    expect(row(g.clientId).preset).toBe('big-box');
    expect(await screen.findByRole('button', { name: /^Equipment, Custom \(from Big-box gym\)/ })).toBeOnTheScreen();
    // One update op with the edited equipment, written at once (offline is fine).
    const updates = opsFor(g.clientId).filter((o) => o.op === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0].payload).toMatchObject({ preset: 'big-box' });
    expect(updates[0].payload?.equipment).not.toHaveProperty('elliptical');
  });

  it('while the summary reads "Custom (from …)", no preset card is checked', async () => {
    const g = synced(addGym('Downtown'));
    await openEditor(g);
    const checkedCards = () => screen.getAllByRole('radio').filter((r) => r.props.testID?.startsWith('preset-') && r.props.accessibilityState?.checked);
    expect(checkedCards().map((r) => r.props.testID)).toEqual(['preset-big-box']);
    await fireEvent.press(box('Elliptical'));
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Custom (from Big-box gym)');
    expect(checkedCards()).toHaveLength(0);
    // Not shown by colour or glyph either: every card has the unchecked radio.
    for (const id of ['big-box', 'hotel', 'home-dumbbells', 'bodyweight', 'bodyweight-bands']) {
      expect(within(screen.getByTestId(`preset-${id}`)).queryByText('radio_button_checked')).toBeNull();
    }
    // Back to the preset's profile: its card is checked again.
    await fireEvent.press(box('Elliptical'));
    expect(checkedCards().map((r) => r.props.testID)).toEqual(['preset-big-box']);
    // A custom gym saved that way opens with no card checked.
    await fireEvent.press(box('Elliptical'));
    await fireEvent.press(saveButton());
    await openEditor(g);
    expect(checkedCards()).toHaveLength(0);
  });

  it('ticking exactly a preset\'s profile sets that preset', async () => {
    const g = addGym('Home', { preset: 'bodyweight', equipment: {} });
    await openEditor(g);
    await fireEvent.press(box('Resistance bands'));
    expect(screen.getByTestId('equipment-summary')).toHaveTextContent('Bodyweight + bands');
    expect(card('Bodyweight + bands').props.accessibilityState).toMatchObject({ checked: true });
  });

  it('an unknown family shows as "Other equipment" and survives Save', async () => {
    const g = synced(addGym('Future', { preset: 'hotel' }));
    const future = { ...PRESETS.hotel, rower: {} } as unknown as EquipmentProfileValue;
    db.update(gyms).set({ equipment: future }).where(eq(gyms.clientId, g.clientId)).run();
    await openEditor(g);
    // One unknown family: the heading names it once; the card holds only the caption.
    expect(within(screen.getByTestId('equipment-other')).getAllByText('Other equipment')).toHaveLength(1);
    expect(screen.getByText('Kept as it is when you save')).toBeOnTheScreen();
    await fireEvent.press(box('Bike'));
    await fireEvent.press(saveButton());
    expect(row(g.clientId).equipment).toEqual({ dumbbells: { maxLb: 50 }, bench: { adjustable: false }, treadmill: { maxInclinePct: 12 }, rower: {} });
    const update = opsFor(g.clientId).find((o) => o.op === 'update')!;
    expect(update.payload?.equipment).toHaveProperty('rower', {});
  });

  it('at 752 the right pane shows a live "What you\'ll do here" that re-runs selectExercise on every tick', async () => {
    setDims({ width: 752, height: 835 });
    const g = addGym('Downtown');
    await openEditor(g);
    // The editor has the screen to itself: the list pane steps aside.
    expect(screen.queryByTestId('gyms-list-pane')).toBeNull();
    const pane = screen.getByTestId('plan-preview');
    expect(within(pane).getByText("What you'll do here")).toBeOnTheScreen();
    expect(within(screen.getByTestId('preview-leg-press')).getByText('Leg press')).toBeOnTheScreen();
    const spy = jest.spyOn(preview, 'previewFor');
    await fireEvent.press(box('Leg press machine'));
    expect(spy).toHaveBeenCalledWith(expect.not.objectContaining({ 'leg-press': expect.anything() }));
    expect(within(screen.getByTestId('preview-leg-press')).getByText('Goblet squat to a bench')).toBeOnTheScreen();
    expect(within(screen.getByTestId('preview-leg-press')).getByText('Instead of Leg press')).toBeOnTheScreen();
    await fireEvent.press(box('Dumbbells'));
    expect(within(screen.getByTestId('preview-leg-press')).getByText('Bodyweight box squat')).toBeOnTheScreen();
  });

  it("What you'll do here lists the 6 slots, the warm-up and the incline walk; Hotel shows goblet squat, not leg press", async () => {
    const g = addGym('Hotel', { preset: 'hotel' });
    await openDetail(g);
    const p = screen.getByTestId('plan-preview');
    expect(within(p).getByText("What you'll do here")).toBeOnTheScreen();
    const ids = ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press'];
    for (const id of ids) expect(within(p).getByTestId(`preview-${id}`)).toBeOnTheScreen();
    expect(within(screen.getByTestId('preview-leg-press')).getByText('Goblet squat to a bench')).toBeOnTheScreen();
    expect(within(p).queryByText(/^Leg press$/)).toBeNull();
    expect(within(screen.getByTestId('preview-warmup')).getByText('Treadmill')).toBeOnTheScreen();
    expect(within(screen.getByTestId('preview-incline')).getByText('Treadmill, up to 8%')).toBeOnTheScreen();
  });

  it('a bodyweight gym previews skipped slots and the finisher in place of the incline walk', async () => {
    const g = addGym('Home', { preset: 'bodyweight' });
    await openDetail(g);
    expect(within(screen.getByTestId('preview-seated-row')).getByText('Seated row · not possible here')).toBeOnTheScreen();
    // A neutral glyph for a skipped slot, never one that reads as a warning.
    const glyphs = within(screen.getByTestId('preview-seated-row'))
      .getAllByText(/^[a-z_]+$/, { includeHiddenElements: true })
      .map((n) => n.props.children);
    expect(glyphs).toContain('remove');
    expect(glyphs).not.toContain('block');
    expect(within(screen.getByTestId('preview-warmup')).getByText('Brisk walk, marching or seated marching')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('preview-incline')).getByText('No treadmill here. Do the finisher instead; your walk picks up next time.'),
    ).toBeOnTheScreen();
  });

  it('tapping a preview slot shows its options in library order, with no picture box', async () => {
    const g = addGym('Hotel', { preset: 'hotel' });
    await openDetail(g);
    await fireEvent.press(screen.getByTestId('preview-seated-row'));
    const sheet = await screen.findByTestId('slot-options-panel');
    const options = within(sheet).getAllByTestId(/^option-/).map((n) => n.props.testID);
    expect(options).toEqual(['option-seated-row', 'option-db-row', 'option-cable-row', 'option-band-row']);
    expect(within(screen.getByTestId('option-db-row')).getByText('Picked for this gym')).toBeOnTheScreen();
    expect(within(screen.getByTestId('option-seated-row')).getByText('Needs: Seated row machine')).toBeOnTheScreen();
    expect(within(screen.getByTestId('option-band-row')).getByText('Needs: Resistance bands')).toBeOnTheScreen();
    // No picture box (the owner dropped pictures; the gym day links to an image search instead).
    for (const id of options) expect(within(screen.getByTestId(id)).queryByTestId(`image-${id.slice('option-'.length)}`, { includeHiddenElements: true })).toBeNull();
  });

  it('the detail Equipment row shows "{n} of 6 lifts on their usual machine"', async () => {
    const g = addGym('Downtown');
    const { 'leg-press': _gone, ...noLegPress } = PRESETS['big-box'];
    const h = addGym('Partial', { equipment: noLegPress });
    await openDetail(g);
    expect(screen.getByRole('button', { name: 'Equipment, Big-box gym, 6 of 6 lifts on their usual machine' })).toBeOnTheScreen();
    await renderRouter(routes, { initialUrl: `/settings/gyms/${h.clientId}` });
    expect(
      await screen.findByRole('button', { name: 'Equipment, Custom (from Big-box gym), 5 of 6 lifts on their usual machine' }),
    ).toBeOnTheScreen();
  });

  it('the detail Equipment row says "No lifts on their usual machine here" at 0', async () => {
    const g = addGym('Home', { preset: 'bodyweight' });
    await openDetail(g);
    expect(await screen.findByText('No lifts on their usual machine here')).toBeOnTheScreen();
    expect(screen.queryByText(/^0 of 6 lifts/)).toBeNull();
  });

  it("a bodyweight-only gym's detail shows equip.bandsTip; dismissing stores a device-only flag and writes no outbox op", async () => {
    const g = addGym('Home', { preset: 'bodyweight' });
    const other = addGym('Hotel', { preset: 'hotel' });
    const opsBefore = listOps(db).length;
    await openDetail(g);
    expect(screen.getByText('A cheap band set covers the 3 skipped lifts.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss tip' }));
    expect(screen.queryByText('A cheap band set covers the 3 skipped lifts.')).toBeNull();
    expect(isBandsTipDismissed(g.clientId)).toBe(true);
    expect(JSON.parse(Storage.getItemSync(BANDS_TIP_KEY)!)).toEqual([g.clientId]);
    expect(listOps(db)).toHaveLength(opsBefore);
    expect(row(g.clientId)).not.toHaveProperty('bandsTipDismissed');
    // It stays dismissed on the next visit; a gym with equipment never shows it.
    await renderRouter(routes, { initialUrl: `/settings/gyms/${g.clientId}` });
    expect(await screen.findByTestId(`gym-detail-${g.clientId}`)).toBeOnTheScreen();
    expect(screen.queryByTestId('bands-tip')).toBeNull();
    await renderRouter(routes, { initialUrl: `/settings/gyms/${other.clientId}` });
    expect(await screen.findByTestId(`gym-detail-${other.clientId}`)).toBeOnTheScreen();
    expect(screen.queryByTestId('bands-tip')).toBeNull();
  });

  it('Add → Check equipment → Save writes the edited equipment in one create', async () => {
    addGym('Downtown');
    await renderRouter(routes, { initialUrl: '/settings/gyms' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a gym' }));
    await fireEvent.changeText(await screen.findByLabelText('Name'), 'Hotel');
    await fireEvent.press(card('Hotel gym'));
    await fireEvent.press(screen.getByRole('button', { name: 'Check equipment' }));
    expect(await screen.findByTestId('add-gym-equipment')).toBeOnTheScreen();
    expect(ticked('Dumbbells')).toBe(true);
    await fireEvent.press(box('Elliptical'));
    await fireEvent.press(saveButton());
    expect(await screen.findByText('Hotel')).toBeOnTheScreen();
    const hotel = listGyms(db).find((g) => g.name === 'Hotel')!;
    expect(hotel.equipment).toEqual({ ...PRESETS.hotel, elliptical: {} });
    expect(hotel.preset).toBe('hotel');
    expect(opsFor(hotel.clientId).map((o) => o.op)).toEqual(['create']);
    expect(opsFor(hotel.clientId)[0].payload).toMatchObject({ name: 'Hotel', preset: 'hotel', equipment: { elliptical: {} } });
    // Back on the list, past screen 1.
    expect(screen.queryByTestId('add-gym')).toBeNull();
    expect(screen.queryByTestId('add-gym-equipment')).toBeNull();
  });

  it('Add at 752 is one screen: name and presets left, checklist right', async () => {
    setDims({ width: 752, height: 835 });
    await renderRouter(routes, { initialUrl: '/settings/gyms/add' });
    expect(await screen.findByTestId('add-gym')).toBeOnTheScreen();
    expect(screen.queryByTestId('gyms-list-pane')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check equipment' })).toBeNull();
    expect(screen.getByLabelText('Name')).toBeOnTheScreen();
    expect(screen.getByTestId('equipment-checklist')).toBeOnTheScreen();
    // The preset's ticks show live, and a tick customises it.
    await fireEvent.press(card('Hotel gym'));
    expect(ticked('Leg press machine')).toBe(false);
    expect(ticked('Dumbbells')).toBe(true);
    await fireEvent.press(box('Resistance bands'));
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Hotel');
    await fireEvent.press(saveButton());
    const hotel = listGyms(db).find((g) => g.name === 'Hotel')!;
    expect(hotel.equipment).toEqual({ ...PRESETS.hotel, bands: {} });
    expect(opsFor(hotel.clientId).map((o) => o.op)).toEqual(['create']);
  });

  it('the editor state survives unfolding mid-edit', async () => {
    const g = addGym('Downtown');
    await openEditor(g);
    await fireEvent.press(box('Elliptical'));
    await fireEvent.press(screen.getByRole('button', { name: 'Heavier, Heaviest pair' }));
    await act(async () => setDims({ width: 752, height: 835 }));
    expect(screen.getByTestId('plan-preview')).toBeOnTheScreen();
    expect(ticked('Elliptical')).toBe(false);
    expect(within(screen.getByTestId('attr-dumbbells')).getByText('105 lb')).toBeOnTheScreen();
    await act(async () => setDims({ width: 360, height: 840 }));
    expect(ticked('Elliptical')).toBe(false);
    await fireEvent.press(saveButton());
    expect(row(g.clientId).equipment).toMatchObject({ dumbbells: { maxLb: 105 } });
    expect(row(g.clientId).equipment).not.toHaveProperty('elliptical');
  });

  it('renders without clipping at 360 dp and fontScale 2', async () => {
    setDims({ width: 360, fontScale: 2 });
    const g = addGym('Downtown');
    await openEditor(g);
    for (const b of screen.getAllByRole('checkbox')) {
      const style = StyleSheet.flatten(b.props.style);
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }
    for (const r of screen.getAllByRole('radio')) {
      const style = StyleSheet.flatten(r.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      for (const t of within(r).queryAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
    }
    for (const name of [/Heaviest pair/, /Highest incline/]) {
      for (const b of screen.getAllByRole('button', { name })) {
        const style = StyleSheet.flatten(b.props.style);
        expect(style.width).toBeGreaterThanOrEqual(48);
        expect(style.height).toBeGreaterThanOrEqual(48);
      }
    }
    expect(screen.queryAllByText(/./).filter((t) => t.props.numberOfLines)).toHaveLength(0);
  });
});
