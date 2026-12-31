/**
 * I1: the warm-up and finisher follow the session's cardio machines (brief §3.5), through the
 * shared selectCardio on the draft's frozen snapshot. A gym with no cardio machine gets the
 * brisk-walk label and no machine wording at all (QA nit from #70).
 */
import { EQUIPMENT_LABELS, PRESETS, SLOTS } from '@nokaru/shared';

import type { EquipmentProfileValue, GymRow } from '@/features/gyms/schema';
import { cardioFor, cardioLine, finisherCard, warmupSetsLine } from '../cardio';
import { copy } from '../copy';
import { createDraft, type GymDraft } from '../draft';

const NO_HISTORY = Object.fromEntries((SLOTS as readonly string[]).map((s) => [s, null])) as never;

function gymRow(equipment: EquipmentProfileValue): GymRow {
  return { clientId: 'g1000000-0000-4000-8000-000000000001', name: 'Test gym', equipment } as unknown as GymRow;
}

function draftAt(equipment: EquipmentProfileValue | null): GymDraft {
  return createDraft({
    clientId: 'd1000000-0000-4000-8000-000000000001',
    sequenceNo: 3,
    localDate: '2026-11-29',
    now: Date.parse('2026-11-29T18:00:00.000Z'),
    gym: equipment ? gymRow(equipment) : null,
    lastUsed: NO_HISTORY,
    last: {},
  });
}

/** A hotel gym whose only cardio machine is a treadmill. */
const TREADMILL_ONLY: EquipmentProfileValue = { dumbbells: { maxLb: 50 }, bench: { adjustable: false }, treadmill: { maxInclinePct: 12 } };
const ELLIPTICAL_ONLY: EquipmentProfileValue = { dumbbells: { maxLb: 50 }, elliptical: {} };

const MACHINE_WORDS = /bike|elliptical|treadmill|machine/i;

describe('cardioFor', () => {
  it('big-box warm-up and finisher are the treadmill (equipment data 1.4: the treadmill before the bike)', () => {
    const c = cardioFor(draftAt(PRESETS['big-box']));
    expect(c.warmup).toEqual({ equipment: 'treadmill' });
    expect(c.finisher).toEqual({ equipment: 'treadmill' });
    expect(cardioLine('warmup', c.warmup)).toBe(
      '5 min easy treadmill. Easy means you could chat in full sentences, or breathe comfortably.',
    );
    expect(cardioLine('finisher', c.finisher)).toBe('Finisher · easy treadmill · 10:00');
  });

  it('a gym with a bike and no treadmill uses the bike', () => {
    const c = cardioFor(draftAt({ dumbbells: { maxLb: 50 }, bike: {}, elliptical: {} } as EquipmentProfileValue));
    expect(c.warmup).toEqual({ equipment: 'bike' });
    expect(cardioLine('finisher', c.finisher)).toBe('Finisher · easy bike · 10:00');
  });

  it('a gym with only a treadmill uses the treadmill', () => {
    const c = cardioFor(draftAt(TREADMILL_ONLY));
    expect(c.warmup).toEqual({ equipment: 'treadmill' });
    expect(c.finisher).toEqual({ equipment: 'treadmill' });
    expect(cardioLine('warmup', c.warmup)).toMatch(/^5 min easy treadmill\. /);
    expect(cardioLine('finisher', c.finisher)).toBe('Finisher · easy treadmill · 10:00');
  });

  it('a gym with only an elliptical uses the elliptical', () => {
    const c = cardioFor(draftAt(ELLIPTICAL_ONLY));
    expect(cardioLine('finisher', c.finisher)).toBe('Finisher · easy elliptical · 10:00');
  });

  it('no gym set reads as big-box: the treadmill', () => {
    expect(cardioFor(draftAt(null)).warmup).toEqual({ equipment: 'treadmill' });
  });

  it.each(['bodyweight', 'bodyweight-bands', 'home-dumbbells'] as const)(
    '%s uses "Brisk walk, marching or seated marching", with no machine wording',
    (preset) => {
      const c = cardioFor(draftAt(PRESETS[preset]));
      expect(c.warmup).toEqual({ equipment: 'brisk-walk-or-march' });
      expect(c.finisher).toEqual({ equipment: 'brisk-walk-or-march' });
      const warm = cardioLine('warmup', c.warmup);
      const fin = cardioLine('finisher', c.finisher);
      expect(warm).toBe(
        '5 min brisk walk, marching or seated marching. Easy means you could chat in full sentences, or breathe comfortably.',
      );
      // PM: the title is short; the shared label, word for word, is the card's first line.
      expect(fin).toBe('Finisher · 10:00');
      expect(finisherCard(c.finisher)).toEqual({
        title: 'Finisher · 10:00',
        lines: [
          'Brisk walk, marching or seated marching',
          'Easy: you could chat in full sentences, or breathe comfortably',
          'Moderate: you can talk, but not sing',
        ],
      });
      expect(warm).not.toMatch(MACHINE_WORDS);
      expect(fin).not.toMatch(MACHINE_WORDS);
    },
  );

  it('the fallback words are the shared label (gym-equipment.json labels)', () => {
    const label = EQUIPMENT_LABELS['brisk-walk-or-march'];
    expect(label.copyKey).toBe('cardio.fallback');
    expect(copy['cardio.fallback']).toBe(label.text);
  });

  it('the copy fills {machine} into the existing lines', () => {
    expect(copy['warmup.body']).toBe('5 min easy {machine}. Easy means you could chat in full sentences, or breathe comfortably.');
    expect(copy['cardio.finisher']).toBe('Finisher · easy {machine} · 10:00');
    expect([copy['cardio.machine.bike'], copy['cardio.machine.elliptical'], copy['cardio.machine.treadmill']]).toEqual([
      'bike',
      'elliptical',
      'treadmill',
    ]);
    for (const kind of ['warmup', 'finisher'] as const) {
      for (const equipment of ['bike', 'elliptical', 'treadmill', 'brisk-walk-or-march']) {
        expect(cardioLine(kind, { equipment })).not.toMatch(/[{}]/);
      }
    }
  });

  it('an unexpected selection still reads as the brisk walk, never a blank or a raw id', () => {
    expect(cardioLine('finisher', { equipment: null, status: 'unavailable' })).toBe('Finisher · 10:00');
    expect(finisherCard({ equipment: 'rower' }).lines[0]).toBe('Brisk walk, marching or seated marching');
  });

  it('machine gyms keep "Finisher · easy {machine} · 10:00" and just the two talk-test lines', () => {
    for (const machine of ['bike', 'elliptical', 'treadmill']) {
      expect(finisherCard({ equipment: machine })).toEqual({
        title: `Finisher · easy ${machine} · 10:00`,
        lines: ['Easy: you could chat in full sentences, or breathe comfortably', 'Moderate: you can talk, but not sing'],
      });
    }
  });

  it('the snapshot decides, not the live gym', () => {
    const row = gymRow(JSON.parse(JSON.stringify(PRESETS['big-box'])) as EquipmentProfileValue);
    const d = createDraft({
      clientId: 'd1000000-0000-4000-8000-000000000002',
      sequenceNo: 3,
      localDate: '2026-11-29',
      now: 0,
      gym: row,
      lastUsed: NO_HISTORY,
      last: {},
    });
    // The gym loses its treadmill after the session started.
    const live = row.equipment as Record<string, unknown>;
    delete live.treadmill;
    expect(cardioFor(d).warmup).toEqual({ equipment: 'treadmill' });
    // A draft whose own snapshot changes (Not here) follows it.
    const edited = { ...d, equipment: { bike: {} } as EquipmentProfileValue };
    expect(cardioFor(edited).finisher).toEqual({ equipment: 'bike' });
  });
});

describe('warmupSetsLine: the warm-up names the lifts that have a warm-up set here', () => {
  it('big-box: leg press and seated row', () => {
    expect(warmupSetsLine(draftAt(PRESETS['big-box']))).toBe(
      'Then a light warm-up set before leg press and seated row; heavier lifts get a second.',
    );
  });

  it('hotel: the dumbbell versions', () => {
    expect(warmupSetsLine(draftAt(PRESETS.hotel))).toBe(
      'Then a light warm-up set before goblet squat to a bench and one-arm dumbbell row; heavier lifts get a second.',
    );
  });

  it('bodyweight: the seated row is skipped, so only the box squat, and no machine named', () => {
    const line = warmupSetsLine(draftAt(PRESETS.bodyweight));
    expect(line).toBe('Then one easy practice set before bodyweight box squat.');
    expect(line).not.toMatch(/leg press|seated row|half weight/i);
  });

  it('bodyweight and bands: both picks take no added load, so one easy practice line names both', () => {
    const line = warmupSetsLine(draftAt(PRESETS['bodyweight-bands']));
    expect(line).toMatch(/^Then one easy practice set before .+ and .+\.$/);
    expect(line).not.toMatch(/half weight/);
  });

  it('mixed loads: the loaded pick keeps "about half weight", the bodyweight one gets the easy line', () => {
    const d = draftAt(PRESETS['big-box']);
    const mixed = { ...d, exercises: { ...d.exercises, 'leg-press': { ...d.exercises['leg-press'], exercise: 'box-squat-bw' } } };
    expect(warmupSetsLine(mixed)).toBe(
      'Then a light warm-up set before seated row; heavier lifts get a second. Then one easy practice set before bodyweight box squat.',
    );
  });

  it('no line when neither lift is done this session', () => {
    const d = draftAt(PRESETS.bodyweight);
    const skipped = {
      ...d,
      exercises: {
        ...d.exercises,
        'leg-press': { ...d.exercises['leg-press'], exercise: null, status: 'allBusy' as const, sets: [], skippedForSession: true },
      },
    };
    expect(warmupSetsLine(skipped)).toBeNull();
  });
});
