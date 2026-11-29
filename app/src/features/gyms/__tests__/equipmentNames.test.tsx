/**
 * One naming source for equipment (PM carry-in, PR 11): the plan preview, the checklist, the
 * swap sheet and the gym day's cardio lines all name a family through equipmentName. A family
 * this app doesn't know reads as a calm generic label, never its raw id.
 */
import { render, screen, within } from '@testing-library/react-native';
import { EQUIPMENT_DATA, EQUIPMENT_FAMILIES, PRESETS, selectCardio, type CardioSelection } from '@nokaru/shared';

import { cardioLine } from '@/features/gym/cardio';
import { copy } from '@/features/gym/copy';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { FAMILY_LABELS } from '../equipment';
import { cardioName, equipmentName } from '../equipmentNames';
import { PlanPreview, slotLine } from '../PlanPreview';
import type { SlotId } from '@/features/gym/library';

describe('equipmentName', () => {
  it('names every known family in words, never its id', () => {
    for (const f of EQUIPMENT_FAMILIES) {
      const name = equipmentName(f);
      expect(name.length).toBeGreaterThan(0);
      expect(name).not.toBe(f);
      expect(name).not.toMatch(/^[a-z]+(-[a-z]+)+$/);
      expect(name[0]).toBe(name[0].toUpperCase());
      // FAMILY_LABELS is the same source.
      expect(FAMILY_LABELS[f]).toBe(name);
    }
  });

  it('names the cardio machines as the gym day does', () => {
    for (const f of ['bike', 'elliptical', 'treadmill'] as const) {
      const word = copy[`cardio.machine.${f}`];
      expect(equipmentName(f, { inSentence: true })).toBe(word);
      expect(equipmentName(f)).toBe(word.charAt(0).toUpperCase() + word.slice(1));
    }
    expect(equipmentName('bike')).toBe('Bike');
  });

  it('uses the shared labels where they exist', () => {
    const label = EQUIPMENT_DATA.labels['brisk-walk-or-march'];
    expect(equipmentName('brisk-walk-or-march')).toBe(label.text);
    expect(equipmentName('brisk-walk-or-march')).toBe(copy['cardio.fallback']);
  });

  it('gives an unknown family a calm generic label, never the raw id', () => {
    expect(equipmentName('rowing-machine')).toBe('Other equipment');
    expect(equipmentName('rowing-machine', { inSentence: true })).toBe('other equipment');
    expect(equipmentName('')).toBe('Other equipment');
  });
});

describe('the plan preview and the gym day agree', () => {
  it('the warm-up names the same machine as the gym day\'s line', () => {
    for (const preset of ['big-box', 'hotel'] as const) {
      const sel = selectCardio({ equipment: PRESETS[preset], kind: 'warmup' });
      const name = cardioName(sel);
      expect(cardioLine('warmup', sel).toLowerCase()).toContain(name.toLowerCase());
    }
  });

  it('a cardio pick this app doesn\'t know reads as the generic label', () => {
    const sel = { equipment: 'rower', status: 'main' } as unknown as CardioSelection;
    expect(cardioName(sel)).toBe('Other equipment');
    expect(cardioName({ ...sel, equipment: null } as CardioSelection)).toBe('—');
    expect(cardioName({ ...sel, equipment: 'brisk-walk-or-march' } as CardioSelection)).toBe(copy['cardio.fallback']);
  });

  it('the preview shows "Bike" at a hotel gym, as the gym day says "easy bike"', async () => {
    await render(
      <ThemeProvider>
        <PlanPreview equipment={PRESETS.hotel} onSlot={() => undefined} />
      </ThemeProvider>,
    );
    expect(within(screen.getByTestId('preview-warmup')).getByText('Bike')).toBeOnTheScreen();
    expect(screen.queryByText('Exercise bike')).toBeNull();
    expect(cardioLine('warmup', selectCardio({ equipment: PRESETS.hotel, kind: 'warmup' }))).toContain('easy bike');
  });
});

describe('the plan preview never shows a raw id (review L4)', () => {
  it('an unknown exercise or slot reads as a generic word', () => {
    expect(slotLine('leg-press', 'mystery-move', 'swap')).toEqual({ title: 'Another exercise', sub: 'Instead of Leg press' });
    const skipped = slotLine('mystery-slot' as SlotId, null, 'skip');
    expect(skipped.title).not.toContain('mystery-slot');
    expect(skipped.title).toContain('Other equipment');
    const swapped = slotLine('mystery-slot' as SlotId, 'mystery-move', 'swap');
    expect(JSON.stringify(swapped)).not.toMatch(/mystery/);
  });
});

