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

import { copy, fmt, type CopyKey } from './copy';
import { exerciseInfo } from './library';
import { possibleSlots, slotName, slotOrder, type GymDraft } from './draft';

export type CardioCardKind = 'warmup' | 'finisher';

const MACHINE_KEYS: Record<string, CopyKey> = {
  bike: 'cardio.machine.bike',
  elliptical: 'cardio.machine.elliptical',
  treadmill: 'cardio.machine.treadmill',
};

const LINE: Record<CardioCardKind, { machine: CopyKey; move: CopyKey }> = {
  warmup: { machine: 'warmup.body', move: 'warmup.body.move' },
  finisher: { machine: 'cardio.finisher', move: 'cardio.finisher.move' },
};

/** Mid-sentence: "Bodyweight box squat" → "bodyweight box squat". */
const midSentence = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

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
  const key = s.equipment !== null ? MACHINE_KEYS[s.equipment] : undefined;
  if (key) return fmt(LINE[kind].machine, { machine: copy[key] });
  return fmt(LINE[kind].move, { move: midSentence(copy['cardio.fallback']) });
}

/**
 * The finisher card's title and lines. At a machine: "Finisher · easy {machine} · 10:00" and
 * the two talk-test lines. With no machine (PM decision, PR 10): the short "Finisher · 10:00",
 * then the shared label (`cardio.fallback`) word for word, then the talk-test lines.
 */
export function finisherCard(s: CardioSelection): { title: string; lines: string[] } {
  const talk = [copy['cardio.talk.easy'], copy['cardio.talk.moderate']];
  const machine = s.equipment !== null && MACHINE_KEYS[s.equipment] !== undefined;
  return { title: cardioLine('finisher', s), lines: machine ? talk : [copy['cardio.fallback'], ...talk] };
}

/**
 * "Then one light set … before {lifts}." for the slots done this session that have a
 * warm-up set, in the day's order, named as this session's picks (a swap reads as the swap).
 * Null when none.
 */
export function warmupSetsLine(d: GymDraft): string | null {
  const open = possibleSlots(d);
  const slots = slotOrder(d)
    .filter((slot) => open.includes(slot))
    .filter((slot) => exerciseInfo(slot)?.warmupSet && d.exercises[slot].sets.some((s) => s.warmup));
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
