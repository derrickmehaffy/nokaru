/** The record-date window (lib/date-window.ts): today ± 1 calendar year, plus 2 days of slack. */
import { dateWindow, inDateWindow, windowToday } from '../../src/lib/date-window';

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('dateWindow', () => {
  it('one calendar year either way, plus 2 days', () => {
    expect(dateWindow(at('2026-12-01'))).toEqual({ from: '2025-11-29', to: '2027-12-03' });
  });

  it('a leap day and month ends roll over correctly', () => {
    expect(dateWindow(at('2028-02-29'))).toEqual({ from: '2027-02-27', to: '2029-03-03' });
    expect(dateWindow(at('2027-01-01'))).toEqual({ from: '2025-12-30', to: '2028-01-03' });
  });

  it('the edges are inclusive; one day past either is outside', () => {
    const now = at('2026-12-01');
    expect(inDateWindow('2025-11-29', now)).toBe(true);
    expect(inDateWindow('2027-12-03', now)).toBe(true);
    expect(inDateWindow('2025-11-28', now)).toBe(false);
    expect(inDateWindow('2027-12-04', now)).toBe(false);
    expect(inDateWindow('0001-01-01', now)).toBe(false);
    expect(inDateWindow('9999-12-31', now)).toBe(false);
  });
});

describe('windowToday', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('NOKARU_TEST_TODAY pins it under NODE_ENV=test only', () => {
    process.env.NODE_ENV = 'test';
    process.env.NOKARU_TEST_TODAY = '2030-06-15';
    expect(windowToday().toISOString().slice(0, 10)).toBe('2030-06-15');
    for (const nodeEnv of ['production', 'development']) {
      process.env.NODE_ENV = nodeEnv;
      expect(windowToday().toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    }
  });

  it('a malformed pin is ignored', () => {
    process.env.NODE_ENV = 'test';
    process.env.NOKARU_TEST_TODAY = 'next tuesday';
    expect(windowToday().toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
  });
});
