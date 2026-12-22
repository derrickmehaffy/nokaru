/**
 * A lift's setup at a gym (gym.md "Setup notes"): the helpers. Saved only while the server stores
 * them (app-config `setupNotes`); one plain line; clearing the last note saves null. Synthetic notes.
 */
import { createDb, type Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { createGym, findGym } from '../data';
import { cleanNote, saveSetupNote, setupNoteFor, setupNotesOf } from '../setupNotes';

let db: Db;
beforeEach(() => {
  db = createDb('memory');
  useAppConfig.setState({ setupNotes: true });
});
afterEach(() => useAppConfig.setState({ setupNotes: false }));

it('cleanNote: trimmed, one plain line, empty is null', () => {
  expect(cleanNote('  Seat 4 \n pin 7 ')).toBe('Seat 4 pin 7');
  expect(cleanNote('Seat‮4')).toBe('Seat 4');
  expect(cleanNote('   ')).toBeNull();
  expect(cleanNote('x'.repeat(100))).toHaveLength(80);
});

it('saves per lift, keeps the others, and clearing the last saves null', () => {
  const g = createGym(db, { name: 'Test gym', preset: 'big-box' });
  let row = saveSetupNote(db, g, 'leg-press', 'Seat 4 · pin 7');
  row = saveSetupNote(db, row, 'chest-press', 'Handles wide');
  expect(setupNotesOf(findGym(db, g.clientId))).toEqual({ 'leg-press': 'Seat 4 · pin 7', 'chest-press': 'Handles wide' });
  row = saveSetupNote(db, row, 'leg-press', null);
  expect(setupNoteFor(row, 'leg-press')).toBeNull();
  row = saveSetupNote(db, row, 'chest-press', '  ');
  expect(findGym(db, g.clientId)?.setupNotes).toBeNull();
});

it('refused while the server does not store them (never a row claiming what it never stored)', () => {
  useAppConfig.setState({ setupNotes: false });
  const g = createGym(db, { name: 'Test gym', preset: 'big-box' });
  expect(() => saveSetupNote(db, g, 'leg-press', 'Seat 4')).toThrow();
  expect(findGym(db, g.clientId)?.setupNotes ?? null).toBeNull();
});

it('a stored map that is not well formed reads as none', () => {
  expect(setupNotesOf({ setupNotes: { nope: 'x' } as never })).toEqual({});
  expect(setupNotesOf(null)).toEqual({});
});
