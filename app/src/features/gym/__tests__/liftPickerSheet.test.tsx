/**
 * The "Add a lift" sheet (lift library design, goal 2; copy deck §4): search, chips, the two
 * groups, the empty state, "Add it to {gym}?" and the spoken rows. Rendered on its own.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PRESETS, type EquipmentProfileValue } from '@nokaru/shared';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { copy, fmt } from '../copy';
import { liftInfo } from '../library';
import { equipmentWords, LiftPickerSheet } from '../LiftPickerSheet';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));
const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const onPick = jest.fn();
const onAdd = jest.fn();
const onClose = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockDims.value = { width: 360, height: 840, scale: 2, fontScale: 1 };
});

const open = (over: { equipment?: EquipmentProfileValue; gymName?: string | null; hide?: Set<string> } = {}) =>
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
            onPickAddingEquipment={onAdd}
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
    expect(screen.getByTestId('picker-addEquip')).toHaveTextContent(
      fmt('picker.addEquip.ask', { gym: 'Northside', equipment: equipmentWords(['barbell']) }),
    );
    await fireEvent.press(screen.getByTestId('picker-addEquip-yes'));
    expect(onAdd).toHaveBeenCalledWith('barbell-deadlift');
  });

  it('Just pick the lift adds it without the equipment', async () => {
    await open({ equipment: PRESETS.bodyweight });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    await fireEvent.press(screen.getByTestId('picker-addEquip-no'));
    expect(onPick).toHaveBeenCalledWith('barbell-deadlift');
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('Back to the list leaves "Add it?" with the search kept', async () => {
    await open({ equipment: PRESETS.bodyweight });
    await fireEvent.changeText(screen.getByTestId('picker-search'), 'deadlift barbell');
    await fireEvent.press(screen.getByTestId('picker-lift-barbell-deadlift'));
    await fireEvent.press(screen.getByTestId('picker-addEquip-back'));
    expect(screen.queryByTestId('picker-addEquip')).toBeNull();
    expect(screen.getByTestId('picker-search').props.value).toBe('deadlift barbell');
    expect(onPick).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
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
    expect(screen.getByTestId('picker-empty')).toHaveTextContent(fmt('picker.empty', { query: 'zzzz' }));
    await fireEvent.press(screen.getByTestId('picker-clear'));
    expect(screen.queryByTestId('picker-empty')).toBeNull();
    expect(screen.getByTestId('picker-search').props.value).toBe('');
    expect(screen.getByTestId('picker-lift-db-row')).toBeTruthy();
  });

  it('each row speaks the lift, its area and its equipment', async () => {
    await open();
    const d = liftInfo('barbell-deadlift')!;
    expect(screen.getByTestId('picker-lift-barbell-deadlift').props.accessibilityLabel).toBe(
      fmt('picker.a11y.lift', { lift: d.name, area: copy['picker.area.glutes-hips'], equipment: d.equipment }),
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

describe('equipmentWords', () => {
  it('one family, or two joined with "and"', () => {
    expect(equipmentWords(['barbell'])).not.toBe('');
    expect(equipmentWords(['barbell', 'rack'])).toContain(' and ');
  });
});
