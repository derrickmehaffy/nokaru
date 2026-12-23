/** The import flow's steps (#955). Synthetic files. */
import Storage from 'expo-sqlite/kv-store';

import { LIBRARY_EXERCISES } from '../../library';
import { dumbbellSample, groupFor, nameRows, readFor, readyPayloads, rememberDumbbells, rememberedDumbbells } from '../flow';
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
  // Picks are read as own keys only: an empty pick list has no "constructor" (Security on #1128)
  const odd = { ...g, sessions: g.sessions.map((s, i) => (i === 0 ? { ...s, lifts: [{ ...s.lifts[0]!, name: 'constructor' }, ...s.lifts.slice(1)] } : s)) };
  const row = nameRows(odd, 'strong', {}, {}).find((r) => r.name === 'constructor');
  expect(row).toBeDefined();
  expect(typeof row!.choice).not.toBe('function');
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

describe('dumbbells (the PM, 2026-12-20): asked once per file when it has a two-dumbbell lift', () => {
  const DB_FILE = [header, line('2025-03-04 18:00:00', 'DB Thing', 40), line('2025-03-04 18:00:00', lib.name, 27.9)].join('\n');
  const grouped = () => {
    const g = groupFor(readFor(DB_FILE, 'strong') as never, 'lb', 'acct', new Date(2025, 5, 1).getTime());
    if ('error' in g) throw new Error('grouped');
    return g;
  };
  const choice = (n: string) => (n === 'DB Thing' ? 'db-curl' : lib.id);

  it('a sample row only for a two-dumbbell lift', () => {
    expect(dumbbellSample(grouped(), choice)).toEqual({ name: 'DB Thing', weight: 40, unit: 'lb', reps: 10 });
    expect(dumbbellSample(grouped(), (n) => (n === 'DB Thing' ? 'skip' : lib.id))).toBeNull();
  });

  it('"pair" halves only the two-dumbbell lift; "each" keeps the file\'s numbers', () => {
    const w = (pairs: boolean) => readyPayloads(grouped(), choice, [], { dumbbellPairs: pairs }).payloads[0]!.sets.map((s) => s.weight);
    expect(w(true)).toEqual([20, 27.9]);
    expect(w(false)).toEqual([40, 27.9]);
  });

  it('remembered per app', () => {
    Storage.removeItemSync('gym.importDumbbells.hevy');
    expect(rememberedDumbbells('hevy')).toBeNull();
    rememberDumbbells('hevy', 'pair');
    expect(rememberedDumbbells('hevy')).toBe('pair');
    expect(rememberedDumbbells('strong')).not.toBe('pair');
  });
});
