/** Gym setup notes (gym.md "Setup notes", Research 38 item 3): the shared schema. Synthetic notes. */
import { GymInput, SETUP_NOTE_MAX, SETUP_NOTES_MAX, SetupNotes } from '../../src/shared/schemas';

it('a library lift, a swap or a catalogue lift → one trimmed line', () => {
  expect(SetupNotes.parse({ 'leg-press': '  Seat 4 · pin 7 ', 'chest-press': 'Handles wide' })).toEqual({ 'leg-press': 'Seat 4 · pin 7', 'chest-press': 'Handles wide' });
});

it.each([
  ['a key outside the library', { 'my-own-machine': 'x' }],
  ['an empty note', { 'leg-press': '   ' }],
  ['a note over 80 characters', { 'leg-press': 'x'.repeat(SETUP_NOTE_MAX + 1) }],
  ['a line break', { 'leg-press': 'Seat 4\npin 7' }],
  ['a bidi override', { 'leg-press': 'Seat 4 ‮7 nip' }],
  ['a zero-width space', { 'leg-press': 'Seat​4' }],
])('refuses %s', (_why, notes) => {
  expect(SetupNotes.safeParse(notes).success).toBe(false);
});

it('a `__proto__` key is dropped, never stored, and the prototype stays Object\'s', () => {
  const r = SetupNotes.parse(JSON.parse('{"__proto__": "x", "leg-press": "Seat 4"}'));
  expect(r).toEqual({ 'leg-press': 'Seat 4' });
  expect(Object.prototype.hasOwnProperty.call(r, '__proto__')).toBe(false);
  expect(Object.getPrototypeOf(r)).toBe(Object.prototype);
});

it("the limits: 80 characters a note, 150 notes a gym", () => {
  expect(SETUP_NOTES_MAX).toBe(150);
  expect(SETUP_NOTE_MAX).toBe(80);
});

it('on the gym: additive and nullable', () => {
  const base = { clientId: 'b0000000-0000-4000-8000-000000000001', name: 'Test gym' };
  expect(GymInput.parse(base).setupNotes).toBeUndefined();
  expect(GymInput.parse({ ...base, setupNotes: null }).setupNotes).toBeNull();
  expect(GymInput.parse({ ...base, setupNotes: { 'leg-press': 'Seat 4' } }).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
  expect(GymInput.safeParse({ ...base, setupNotes: { nope: 'x' } }).success).toBe(false);
});
