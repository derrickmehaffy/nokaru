/**
 * The warm-up and finisher for this session (brief §3.5): the shared selectCardio on the
 * draft's frozen snapshot, so editing the gym mid-session never changes them and "Not here"
 * (which edits the snapshot) does. Nothing is stored on the draft: older drafts (v1, and v2
 * from before this) read their own snapshot the same way.
 *
 * A machine fills `{machine}` into the deck's lines. With no cardio machine the line uses
 * the shared label (`cardio.fallback`) and names no machine at all; the finisher's title is
 * then just "Finisher · 10:00", with the label as the card's first line (finisherCard).
 */
import { exerciseLoad, selectCardio, type CardioSelection } from '@nokaru/shared';

import { equipmentName, isCardioMachine } from '@/features/gyms/equipmentNames';
import { copy, fmt, type CopyKey } from './copy';
import { possibleSlots, slotName, slotOrder, type GymDraft } from './draft';

export type CardioCardKind = 'warmup' | 'finisher';

const LINE: Record<CardioCardKind, { machine: CopyKey; move: CopyKey }> = {
  warmup: { machine: 'warmup.body', move: 'warmup.body.move' },
  finisher: { machine: 'cardio.finisher', move: 'cardio.finisher.move' },
};

/** Mid-sentence: "Bodyweight box squat" → "bodyweight box squat". */
const midSentence = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** The brisk walk, as the shared label names it (equipmentNames). */
const BRISK_WALK = 'brisk-walk-or-march';

export function cardioFor(d: Pick<GymDraft, 'equipment'>): Record<CardioCardKind, CardioSelection> {
  return {
    warmup: selectCardio({ equipment: d.equipment, kind: 'warmup' }),
    finisher: selectCardio({ equipment: d.equipment, kind: 'finisher' }),
  };
}

/**
 * The warm-up's first line, or the finisher's title, for a selection. Anything that isn't a
 * known machine (the brisk walk, or a selection this app doesn't know) reads as the brisk
 * walk, which is always possible.
 */
export function cardioLine(kind: CardioCardKind, s: CardioSelection): string {
  if (isCardioMachine(s.equipment)) return fmt(LINE[kind].machine, { machine: equipmentName(s.equipment!, { inSentence: true }) });
  return fmt(LINE[kind].move, { move: equipmentName(BRISK_WALK, { inSentence: true }) });
}

const ROW: Record<CardioCardKind, { machine: CopyKey; move: CopyKey; done: CopyKey }> = {
  warmup: { machine: 'warmup.row', move: 'warmup.row.move', done: 'warmup.row.done' },
  finisher: { machine: 'cardio.finisher.row', move: 'cardio.finisher.row.move', done: 'cardio.finisher.row.done' },
};

/**
 * The collapsed row's words (gym density F): "Warm-up · 5 min easy bike", "Finisher · 10 min
 * easy bike", or once done "Warm-up · done 5 min" with the minutes credited. With no cardio
 * machine the row names the brisk walk, as cardioLine does.
 */
export function cardioRow(kind: CardioCardKind, s: CardioSelection, planned: number, doneMinutes: number | null): string {
  if (doneMinutes !== null) return fmt(ROW[kind].done, { min: doneMinutes });
  if (isCardioMachine(s.equipment)) {
    return fmt(ROW[kind].machine, { machine: equipmentName(s.equipment!, { inSentence: true }), min: planned });
  }
  return fmt(ROW[kind].move, { move: equipmentName(BRISK_WALK, { inSentence: true }), min: planned });
}

/**
 * The finisher card's title and lines. At a machine: "Finisher · easy {machine} · 10:00" and
 * the two talk-test lines. With no machine (PM decision, PR 10): the short "Finisher · 10:00",
 * then the shared label (`cardio.fallback`) word for word, then the talk-test lines.
 */
export function finisherCard(s: CardioSelection): { title: string; lines: string[] } {
  const talk = [copy['cardio.talk.easy'], copy['cardio.talk.moderate']];
  const machine = isCardioMachine(s.equipment);
  return { title: cardioLine('finisher', s), lines: machine ? talk : [copy['cardio.fallback'], ...talk] };
}

/**
 * "Then a light warm-up set before {lifts}; …" for the slots done this session that have
 * warm-up rows (the library's warm-up lifts and the first lift, syncWarmups), in the day's order,
 * named as this session's picks (a swap reads as the swap).
 * Null when none.
 */
export function warmupSetsLine(d: GymDraft): string | null {
  const open = possibleSlots(d);
  const slots = slotOrder(d)
    .filter((slot) => open.includes(slot))
    // The rows decide (syncWarmups): the library's warm-up lifts and the session's first lift.
    .filter((slot) => d.exercises[slot].sets.some((s) => s.warmup));
  if (slots.length === 0) return null;
  // "About half weight" only for loaded picks; bodyweight, band and assisted get an easy
  // practice set (shared exercise load, #76).
  const loaded = slots.filter((slot) => exerciseLoad(d.exercises[slot].exercise ?? slot) === 'external');
  const easy = slots.filter((slot) => !loaded.includes(slot));
  const join = (group: typeof slots) =>
    group.map((slot) => midSentence(slotName(d, slot))).reduce((a, b) => fmt('warmup.sets.and', { a, b }));
  const lines: string[] = [];
  if (loaded.length) lines.push(fmt('warmup.sets', { lifts: join(loaded) }));
  if (easy.length) lines.push(fmt('warmup.sets.easy', { lifts: join(easy) }));
  return lines.join(' ');
}
