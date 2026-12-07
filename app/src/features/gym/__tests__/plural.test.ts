import { fmt, plural } from '../copy';

describe('set plurals', () => {
  it('plural picks the form', () => {
    expect(plural(1, 'set', 'sets')).toBe('set');
    expect(plural(2, 'set', 'sets')).toBe('sets');
    expect(plural(0, 'set', 'sets')).toBe('sets');
  });

  it.each([
    [1, '3 min · 1 set'],
    [2, '3 min · 2 sets'],
  ])('summary.stats with %i', (n, out) => {
    expect(fmt('summary.stats', { min: 3, sets: n, setsWord: plural(n, 'set', 'sets') })).toBe(out);
  });

  it.each([
    [1, '1 set left. End workout anyway?'],
    [2, '2 sets left. End workout anyway?'],
  ])('lift.finish.confirm with %i', (n, out) => {
    expect(fmt('lift.finish.confirm', { n, setsWord: plural(n, 'set', 'sets') })).toBe(out);
  });

  it.each([
    [1, '1 set · 10–12 reps · stop with 2 left'],
    [2, '2 sets · 10–12 reps · stop with 2 left'],
  ])('lift.target with %i', (n, out) => {
    expect(fmt('lift.target', { sets: n, rir: 2, setsWord: plural(n, 'set', 'sets') })).toBe(out);
  });

  it.each([
    [1, 'Session 2 · Nov 3 · 1 set'],
    [2, 'Session 2 · Nov 3 · 2 sets'],
  ])('move.recent.row with %i', (n, out) => {
    expect(fmt('move.recent.row', { n: 2, date: 'Nov 3', sets: n, setsWord: plural(n, 'set', 'sets') })).toBe(out);
  });
});
