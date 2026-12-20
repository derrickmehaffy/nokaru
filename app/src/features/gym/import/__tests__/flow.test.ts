/** The import flow's steps (#955). Synthetic files. */
import Storage from 'expo-sqlite/kv-store';

import { LIBRARY_EXERCISES } from '../../library';
import { groupFor, nameRows, readFor, readyPayloads } from '../flow';
import { MAX_ROWS } from '../group';

const lib = LIBRARY_EXERCISES[0]!;
const header = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE';
const line = (date: string, ex: string, w: number) => `${date},Day,1h,${ex},1,${w},10,,,,,`;
const FILE = [header, line('2025-03-04 18:00:00', lib.name, 27.9), line('2025-03-04 18:00:00', 'Zorb Curl', 5), line('2025-03-04 18:00:00', 'Zorb Curl', 5), line('2025-03-06 07:00:00', lib.name, 31.5)].join('\n');

beforeEach(() => Storage.removeItemSync('gym.importNames.strong'));

it('reads only the chosen app\'s export, and caps the rows before parsing', () => {
  expect(readFor(FILE, 'strong')).toMatchObject({ source: 'strong' });
  expect(readFor(FILE, 'hevy')).toEqual({ error: 'other_app' });
  expect(readFor('a,b\n1,2', 'strong')).toEqual({ error: 'not_export' });
  expect(readFor(header + '\n'.repeat(MAX_ROWS + 2), 'strong')).toEqual({ error: 'too_large' });
});

it('names: unmatched first, then by sets; a pick wins', () => {
  const g = groupFor(readFor(FILE, 'strong') as never, 'kg', 'acct', new Date(2025, 5, 1).getTime());
  if ('error' in g) throw new Error('grouped');
  expect(nameRows(g, 'strong').map((r) => [r.name, r.sets, r.choice, r.auto])).toEqual([
    ['Zorb Curl', 2, null, false],
    [lib.name, 2, lib.id, true],
  ]);
  expect(nameRows(g, 'strong', { 'Zorb Curl': 'skip' })[1]).toMatchObject({ name: 'Zorb Curl', choice: 'skip', auto: false });
});

it('ready: the overlap rule and sessions left empty are counted, not sent', () => {
  const g = groupFor(readFor(FILE, 'strong') as never, 'kg', 'acct', new Date(2025, 5, 1).getTime());
  if ('error' in g) throw new Error('grouped');
  const nokaru = [new Date(2025, 2, 6, 7, 5).getTime()];
  const r = readyPayloads(g, (n) => (n === lib.name ? lib.id : 'skip'), nokaru);
  expect(r.overlap).toBe(1);
  expect(r.empty).toBe(0);
  expect(r.payloads).toHaveLength(1);
  expect(r.payloads[0]!.sets.map((s) => s.weight)).toEqual([27.9]);
  expect(readyPayloads(g, () => 'skip', []).empty).toBe(2);
});
