/** Which screen runs a delete from the meal detail (pendingDelete.ts): the meal's day. */
import { usePendingDelete } from '@/features/today/pendingDelete';

const TODAY = '2026-11-28';
const WED = '2026-11-25';
const s = () => usePendingDelete.getState();

beforeEach(() => usePendingDelete.setState({ clientId: null, localDate: null, claims: {} }));

describe('pendingDelete', () => {
  it("a past day's screen takes its own date; Today leaves a claimed date alone", () => {
    const release = s().claim(WED);
    s().request('m1', WED);
    expect(s().take(TODAY, true)).toBeNull();
    expect(s().take('2026-11-24')).toBeNull();
    expect(s().take(WED)).toBe('m1');
    expect(s().take(WED)).toBeNull(); // once
    release();
  });

  it("Today takes today's meals and any date no screen claims, so a delete is never lost", () => {
    s().request('m1', TODAY);
    expect(s().take(TODAY, true)).toBe('m1');
    s().request('m2', WED);
    expect(s().take(TODAY, true)).toBe('m2');
    s().request('m3');
    expect(s().take(TODAY, true)).toBe('m3');
  });

  it('claims count: a date stays claimed until every screen for it is gone', () => {
    const a = s().claim(WED);
    const b = s().claim(WED);
    a();
    s().request('m1', WED);
    expect(s().take(TODAY, true)).toBeNull();
    b();
    expect(s().take(TODAY, true)).toBe('m1');
  });
});
