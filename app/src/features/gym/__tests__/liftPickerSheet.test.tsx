/**
 * The "Add a lift" sheet (lift library design, goal 2; copy deck §4): search, chips, the two
 * groups, the empty state, "Add it to {gym}?" and the spoken rows. Rendered on its own.
 */
import React from 'react';
import { DeviceEventEmitter } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, type EquipmentProfileValue } from '@nokaru/shared';

import { gymsCopy } from '@/features/gyms/copy';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { liftInfo } from '../library';
import { addEquipAsk, equipmentPhrase, equipmentWords, inSentence, LiftPickerSheet } from '../LiftPickerSheet';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const onPick = jest.fn();
const onClose = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 1 };
});

const open = (over: { equipment?: EquipmentProfileValue; gymName?: string | null; hide?: Set<string>; planning?: boolean } = {}) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <SheetRoot>
          <LiftPickerSheet
            equipment={over.equipment ?? PRESETS['big-box']}
            hide={over.hide ?? new Set(['leg-press'])}
            gymName={over.gymName === undefined ? 'Northside' : over.gymName}
            onClose={onClose}
            onPick={onPick}
            planning={over.planning}
          />
        </SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

describe('Add a lift', () => {
  it('lists the gym’s lifts under "At {gym}" and hides the session’s', async () => {
    await open();
    expect(within(screen.getByTestId('picker-here')).getByText(fmt('picker.group.here', { gym: 'Northside' }))).toBeTruthy();
    expect(within(screen.getByTestId('picker-here')).getByTestId('picker-lift-db-row')).toBeTruthy();
    expect(screen.queryByTestId('picker-lift-leg-press')).toBeNull();
  });

  it('typing "dumbbell row" and picking a lift the gym is set up for adds it at once', async () => {
    await open();
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'dumbbell row');
    expect(screen.queryByTestId('picker-lift-goblet-squat')).toBeNull();
    await fireEvent.press(within(screen.getByTestId('picker-here')).getByTestId('picker-lift-db-row'));
    expect(onPick).toHaveBeenCalledWith('db-row');
    expect(screen.queryByTestId('picker-addEquip')).toBeNull();
  });

  it('a not-set-up lift asks to add the equipment: Add to {gym}, or Just pick the lift', async () => {
    await open({ equipment: PRESETS.bodyweight });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(within(screen.getByTestId('picker-notSetUp')).getByTestId('picker-lift-barbell-deadlift'));
    expect(onPick).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('picker-addEquip')).getByText(addEquipAsk('Northside', ['barbell']))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('picker-addEquip-yes'));
    expect(onPick).toHaveBeenCalledWith('barbell-deadlift', { addEquipment: true, rackSafeties: false });
  });

  it('Just pick the lift adds it without the equipment', async () => {
    await open({ equipment: PRESETS.bodyweight });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    await fireEvent.press(screen.getByTestId('picker-addEquip-no'));
    expect(onPick).toHaveBeenCalledWith('barbell-deadlift', undefined);
  });

  it('Back to the list leaves "Add it?" with the search kept', async () => {
    await open({ equipment: PRESETS.bodyweight });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    await fireEvent.press(screen.getByTestId('picker-back'));
    expect(screen.queryByTestId('picker-addEquip')).toBeNull();
    expect(screen.getByTestId('picker-search').props.value).toBe('deadlift barbell');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('a "Not set up" row says so when spoken', async () => {
    await open({ equipment: PRESETS.bodyweight });
    const d = liftInfo('barbell-deadlift')!;
    const said = fmt('picker.a11y.lift', { lift: d.name, area: copy['picker.area.glutes-hips'], equipment: d.equipment });
    expect(screen.getByTestId('picker-lift-barbell-deadlift').props.accessibilityLabel).toBe(fmt('picker.a11y.notSetUp', { label: said, gym: 'Northside' }));
  });

  it('with no gym nothing is asked, and the groups say "this gym"', async () => {
    await open({ equipment: PRESETS.bodyweight, gymName: null });
    expect(screen.getByText(fmt('picker.group.notSetUp', { gym: copy['picker.gym.none'] }))).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    expect(onPick).toHaveBeenCalledWith('barbell-deadlift');
    expect(screen.queryByTestId('picker-addEquip')).toBeNull();
  });

  it('the area chip narrows the list and is selected in words', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('picker-area-core'));
    expect(screen.getByTestId('picker-area-core').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('picker-area-all').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByTestId('picker-lift-db-row')).toBeNull();
  });

  it('the equipment choice opens, narrows to a family and closes', async () => {
    await open();
    expect(screen.queryByTestId('picker-families')).toBeNull();
    await fireEvent.press(screen.getByTestId('picker-equip'));
    await fireEvent.press(screen.getByTestId('picker-family-barbell'));
    expect(screen.queryByTestId('picker-families')).toBeNull();
    expect(screen.queryByTestId('picker-lift-db-row')).toBeNull();
    expect(screen.getByTestId('picker-lift-barbell-deadlift')).toBeTruthy();
  });

  it('no match: the empty state, and Clear filters brings the list back', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('picker-area-core'));
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'zzzz');
    expect(within(screen.getByTestId('picker-empty')).getByText(fmt('picker.empty', { query: 'zzzz' }))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('picker-clear'));
    expect(screen.queryByTestId('picker-empty')).toBeNull();
    expect(screen.getByTestId('picker-search').props.value).toBe('');
    expect(screen.getByTestId('picker-lift-db-row')).toBeTruthy();
  });

  it('each row speaks the lift, its area and its equipment', async () => {
    await open();
    // A lift this gym is set up for (the big-box preset can do the dumbbell row)
    const d = liftInfo('db-row')!;
    expect(screen.getByTestId('picker-lift-db-row').props.accessibilityLabel).toBe(
      fmt('picker.a11y.lift', { lift: d.name, area: copy[`picker.area.${d.bodyArea}`], equipment: d.equipment }),
    );
  });

  it('at 2.0 on the cover the chips and rows keep their 56 dp targets', async () => {
    mockDims.value = { ...mockDims.value, fontScale: 2 };
    await open();
    for (const id of ['picker-area-all', 'picker-equip', 'picker-lift-db-row']) {
      const style = screen.getByTestId(id).props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
      expect(flat.minHeight).toBeGreaterThanOrEqual(56);
    }
  });
});

describe('the safeties gate (Security and the PM on #773)', () => {
  const RACK_NO_SAFETIES = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue;
  const pickSquat = async (equipment: EquipmentProfileValue) => {
    await open({ equipment });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'back squat barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-back-squat'));
  };

  it('a gated lift asks the editor’s rack question first, never adding it on the tap', async () => {
    await pickSquat(RACK_NO_SAFETIES);
    expect(within(screen.getByTestId('picker-safeties')).getByText(gymsCopy['equip.rack.label'])).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('Yes adds it and marks the rack', async () => {
    await pickSquat(RACK_NO_SAFETIES);
    await fireEvent.press(screen.getByTestId('picker-safeties-yes'));
    expect(onPick).toHaveBeenCalledWith('barbell-back-squat', { rackSafeties: true });
  });

  it('Yes at a gym missing the barbell too asks about that next, carrying the Yes', async () => {
    await pickSquat(PRESETS.bodyweight);
    await fireEvent.press(screen.getByTestId('picker-safeties-yes'));
    expect(onPick).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('picker-addEquip')).getByText(addEquipAsk('Northside', ['barbell']))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('picker-addEquip-yes'));
    expect(onPick).toHaveBeenCalledWith('barbell-back-squat', { addEquipment: true, rackSafeties: true });
  });

  it.each(['no', 'notSure'] as const)('%s adds nothing, says why, and offers the plan’s lifts for the movement', async (answer) => {
    await pickSquat(RACK_NO_SAFETIES);
    await fireEvent.press(screen.getByTestId(`picker-safeties-${answer}`));
    expect(onPick).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('picker-safeties-why')).getByText(copy['picker.safeties.why'])).toBeTruthy();
    const instead = within(screen.getByTestId('picker-safeties-instead'));
    // leg-press is in the session (hidden); the goblet squat is the gym's alternative
    expect(instead.queryByTestId('picker-lift-leg-press')).toBeNull();
    await fireEvent.press(instead.getByTestId('picker-lift-goblet-squat'));
    expect(onPick).toHaveBeenCalledWith('goblet-squat');
  });

  it('a rack already known to catch the bar asks nothing', async () => {
    await pickSquat({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as EquipmentProfileValue);
    expect(screen.queryByTestId('picker-safeties')).toBeNull();
    expect(onPick).toHaveBeenCalledWith('barbell-back-squat');
  });
});

describe('the equipment ask (PM on #773)', () => {
  it('one family: the deck’s sentence and "Add it?"; two: a list and "Add them?", from their own key', () => {
    expect(addEquipAsk('Northside', ['barbell'])).toBe(fmt('picker.addEquip.ask', { gym: 'Northside', equipment: equipmentPhrase(['barbell']) }));
    // QA 2 on #1206: one family reads with its article
    expect(addEquipAsk('Northside', ['barbell'])).toBe("Northside doesn't have a barbell in its list. Add it?");
    expect(addEquipAsk('Northside', ['ez-bar'])).toBe("Northside doesn't have an EZ curl bar in its list. Add it?");
    expect(addEquipAsk('Northside', ['barbell'])).toMatch(/Add it\?$/);
    const two = addEquipAsk('Northside', ['barbell', 'rack']);
    expect(two).toBe(fmt('picker.addEquip.ask.many', { gym: 'Northside', equipment: equipmentWords(['barbell', 'rack']) }));
    expect(equipmentWords(['barbell', 'rack'])).toBe(`${equipmentWords(['barbell'])}, ${equipmentWords(['rack'])}`);
    expect(two).toMatch(/^Not in Northside's list: /);
    expect(two).toMatch(/Add them\?$/);
    // Never a word about safeties: that's its own question
    expect(two.toLowerCase()).not.toContain('safet');
  });

  // QA 2 on #1198: "needs leg curl machine." read without an article
  it('equipmentPhrase: "a" or "an" before each family, none for plurals, "and" before the last', () => {
    expect(equipmentPhrase(['leg-curl'])).toBe('a leg curl machine');
    expect(equipmentPhrase(['assisted-pullup'])).toBe('an assisted pull-up / dip machine');
    expect(equipmentPhrase(['ez-bar'])).toBe('an EZ curl bar');
    expect(equipmentPhrase(['dumbbells'])).toBe('dumbbells');
    expect(equipmentPhrase(['barbell', 'rack'])).toBe('a barbell and a squat or power rack');
    expect(equipmentPhrase(['dumbbells', 'bench', 'cable'])).toBe('dumbbells, a weight bench and a cable station');
    expect(equipmentPhrase([])).toBe('');
    // QA 2 on #1206: the swap sheet's confirm shares this, so "EZ" stays as it is
    expect(inSentence('EZ curl bar')).toBe('EZ curl bar');
    expect(inSentence('Leg press machine')).toBe('leg press machine');
  });
});

describe('planning mode (the plan editor, training-plans.md §7a)', () => {
  it('picks any lift as it is: no rack question, no "Add it?", nothing for the gym', async () => {
    await open({ planning: true, equipment: { ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as EquipmentProfileValue });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'back squat barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-back-squat'));
    expect(screen.queryByTestId('picker-safeties')).toBeNull();
    expect(onPick).toHaveBeenCalledWith('barbell-back-squat');
  });

  it('a lift the gym lacks is picked without asking', async () => {
    await open({ planning: true, equipment: {} });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    expect(onPick).toHaveBeenCalledWith('barbell-deadlift');
  });
});

describe('the search keyboard (#1178)', () => {
  const keyboard = async (height: number | null) =>
    act(() => {
      if (height === null) DeviceEventEmitter.emit('keyboardDidHide', {});
      else DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { height, screenX: 0, screenY: 840 - height, width: 360 } });
    });

  it('while it is up, the filters fold to the chosen ones and the list keeps room to scroll above it', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('picker-area-legs'));
    await keyboard(300);
    expect(screen.queryByTestId('picker-area-all')).toBeNull();
    expect(screen.getByTestId('picker-area-legs')).toBeTruthy();
    expect(screen.queryByTestId('picker-equip')).toBeNull();
    expect(screen.getByTestId('picker-keyboard-room')).toBeTruthy();
    await keyboard(null);
    expect(screen.getByTestId('picker-area-all')).toBeTruthy();
    expect(screen.getByTestId('picker-equip')).toBeTruthy();
    expect(screen.queryByTestId('picker-keyboard-room')).toBeNull();
  });
});
