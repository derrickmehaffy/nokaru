import { sessionTitle } from '../sessionTitle';

describe('sessionTitle (UI/UX deep dive #3): a name, never the session number', () => {
  it('a plan session: "Full body · Week W", from its sequence number', () => {
    expect(sessionTitle({ sequenceNo: 1 })).toBe('Full body · Week 1');
    expect(sessionTitle({ sequenceNo: 7 })).toBe('Full body · Week 3');
    expect(sessionTitle({ sequenceNo: 36 })).toBe('Full body · Week 12');
    // Past the 12-week plan (a seeded 90 000-something on a test account reads "Week 12+")
    expect(sessionTitle({ sequenceNo: 98296 })).toBe('Full body · Week 12+');
  });

  it('"Easy start" only where asked (the gym day and the preview), and only in week 1', () => {
    expect(sessionTitle({ sequenceNo: 2 }, { easyStart: true })).toBe('Full body · Week 1 · Easy start');
    expect(sessionTitle({ sequenceNo: 4 }, { easyStart: true })).toBe('Full body · Week 2');
  });

  it('a repeat: the day it repeats, or just "Repeat" when that session isn\'t here or the text is large', () => {
    const r = { sequenceNo: 9, repeatOf: '11111111-1111-4111-8111-111111111111' };
    expect(sessionTitle(r, { source: { localDate: '2026-12-01' } })).toBe('Repeat of Dec 1');
    expect(sessionTitle(r, { source: null })).toBe('Repeat');
    expect(sessionTitle(r, { source: { localDate: '2026-12-01' }, short: true })).toBe('Repeat');
  });

  it('a routine: its saved name, else the plan title', () => {
    const id = '22222222-2222-4222-8222-222222222222';
    expect(sessionTitle({ sequenceNo: 9, routineId: id, routineName: 'Upper day' })).toBe('Upper day');
    expect(sessionTitle({ sequenceNo: 9, routineId: id, routineName: '  ' })).toBe('Full body · Week 3');
  });
});
