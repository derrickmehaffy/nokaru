/**
 * A lift's setup at a gym (gym.md "Setup notes", Research 38 item 3; PM 2026-12-19): one line the
 * user types, "Seat 4 · pin 7", per lift per gym, synced on the gym record. Shown on the gym day's
 * swipe page and one-page card. Only while the server stores them (app-config `setupNotes`).
 *
 * Never in a notification, a share or the live-gym snapshot.
 */
import { SETUP_NOTE_MAX, SetupNotes, UNSAFE_TEXT } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { updateGym } from './data';
import type { GymRow } from './schema';

export { SETUP_NOTE_MAX };

/** The gym's notes, or {} (none, or not well formed: never trusted as stored). */
export function setupNotesOf(gym: Pick<GymRow, 'setupNotes'> | null | undefined): SetupNotes {
  const parsed = SetupNotes.safeParse(gym?.setupNotes ?? {});
  return parsed.success ? parsed.data : {};
}

/** The note for one lift at this gym, or null. */
export function setupNoteFor(gym: Pick<GymRow, 'setupNotes'> | null | undefined, exerciseId: string): string | null {
  return setupNotesOf(gym)[exerciseId] ?? null;
}

/** What a typed note saves as: trimmed, one line (line breaks become spaces), or null when empty. */
export function cleanNote(text: string): string | null {
  // Line breaks and hidden characters (UNSAFE_TEXT) become spaces: one plain line, as the server keeps
  const one = text.replace(new RegExp(UNSAFE_TEXT.source, 'g'), ' ').replace(/\s+/g, ' ').trim();
  return one === '' ? null : one.slice(0, SETUP_NOTE_MAX);
}

/**
 * Sets (or with null/empty clears) one lift's note at a gym and saves the gym (synced). The whole map
 * goes, as plates do; an empty map is saved as null. Throws as updateGym does (refused without the
 * server flag, an invalid map).
 */
export function saveSetupNote(db: Db, gym: GymRow, exerciseId: string, text: string | null): GymRow {
  const notes = { ...setupNotesOf(gym) };
  const note = text === null ? null : cleanNote(text);
  if (note === null) delete notes[exerciseId];
  else notes[exerciseId] = note;
  const next = Object.keys(notes).length ? SetupNotes.parse(notes) : null;
  return updateGym(db, gym.clientId, { setupNotes: next });
}
