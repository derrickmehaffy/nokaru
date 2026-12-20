/** Names → lifts (#955): the library or the catalogue only; equipment in brackets; remembered choices. */
import Storage from 'expo-sqlite/kv-store';

import { ALL_LIFTS, LIBRARY_EXERCISES } from '../../library';
import { matchLift, nameForms, normaliseName, rememberChoice, rememberedChoices, resolveName } from '../match';

const libName = LIBRARY_EXERCISES[0]!.name;
const libId = LIBRARY_EXERCISES[0]!.id;

beforeEach(() => Storage.removeItemSync('gym.importNames.strong'));

it('normalises case and punctuation, and tries a bracketed equipment word in front, then without', () => {
  expect(normaliseName('  Bench-Press & Fly ')).toBe('bench press and fly');
  expect(nameForms('Bench Press (Barbell)')).toEqual(['bench press barbell', 'barbell bench press', 'bench press']);
});

it('matches the library by its own name in any case, and a bracketed suffix', () => {
  expect(matchLift(libName.toUpperCase())).toBe(libId);
  expect(matchLift(`${libName} (Machine)`)).toBe(libId);
  expect(matchLift('Zorbing on a unicycle')).toBeNull();
});

it('the catalogue too', () => {
  const c = ALL_LIFTS.find((l) => !LIBRARY_EXERCISES.some((e) => e.name.toLowerCase() === l.name.toLowerCase()))!;
  expect(matchLift(c.name)).toBe(c.id);
});

it('a remembered choice wins; only a known lift id or skip is trusted back', () => {
  rememberChoice('strong', 'Zorbing on a unicycle', 'skip');
  rememberChoice('strong', 'My Machine', libId);
  Storage.setItemSync('gym.importNames.strong', JSON.stringify({ ...JSON.parse(Storage.getItemSync('gym.importNames.strong')!), 'odd one': 'not-a-lift' }));
  expect(rememberedChoices('strong')).toEqual({ 'zorbing on a unicycle': 'skip', 'my machine': libId });
  expect(resolveName('strong', 'zorbing ON a unicycle')).toBe('skip');
  expect(resolveName('strong', 'my machine')).toBe(libId);
  expect(resolveName('strong', 'odd one')).toBeNull();
});
