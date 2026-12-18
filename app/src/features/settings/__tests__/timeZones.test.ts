/**
 * The time zone search on the phone (QA 2 on #898: Hermes has no Intl.supportedValuesOf, so the row
 * offered only the phone's zone). The app bundles a list made by scripts/gen-time-zones.mjs from
 * Node's IANA data; every name shown still passes this runtime's Intl.DateTimeFormat.
 */
import BUNDLED from '../timeZones.json';
import { isZoneName, SEARCH_ALIASES, searchZones, zoneList } from '../TimeZoneSheet';

describe('the bundled list', () => {
  it('is sorted, unique, IANA names only (no offsets), with UTC and the common zones', () => {
    expect([...BUNDLED].sort()).toEqual(BUNDLED);
    expect(new Set(BUNDLED).size).toBe(BUNDLED.length);
    expect(BUNDLED.length).toBeGreaterThan(300);
    for (const z of BUNDLED) expect(z).toMatch(/^[A-Za-z][A-Za-z0-9_+\-/]*$/);
    expect(BUNDLED).toEqual(expect.arrayContaining(['UTC', 'America/Chicago', 'Europe/London', 'Asia/Tokyo', 'Australia/Sydney']));
  });
});

describe('the search', () => {
  const real = (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf;
  afterEach(() => {
    (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf = real;
  });

  it('with no runtime list (Hermes), searches the bundled one', () => {
    (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf = undefined;
    expect(zoneList()).toBe(BUNDLED);
    expect(searchZones(zoneList(), 'new york', [])).toEqual(['America/New_York']);
    expect(searchZones(zoneList(), 'utc', [])).toContain('UTC');
  });

  it('with a runtime list, uses it (UTC added when it leaves it out)', () => {
    (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf = () => ['Europe/Paris'];
    expect(zoneList()).toEqual(['Europe/Paris', 'UTC']);
  });

  it('shows at most 30, skips the ones already offered, and nothing a runtime refuses', () => {
    expect(searchZones(BUNDLED, 'america', [])).toHaveLength(30);
    expect(searchZones(BUNDLED, 'chicago', ['America/Chicago'])).toEqual([]);
    expect(searchZones(['Mars/Olympus', 'Europe/Paris'], 'a', [])).toEqual(['Europe/Paris']);
    expect(searchZones(BUNDLED, '   ', [])).toEqual([]);
  });

  it('every bundled name is usable in this runtime', () => {
    expect(BUNDLED.filter((z) => !isZoneName(z))).toEqual([]);
  });
});

describe('search aliases (QA 2 on #916)', () => {
  it.each([
    ['kolkata', 'Asia/Calcutta'],
    ['Kyiv', 'Europe/Kiev'],
    ['ho chi minh', 'Asia/Saigon'],
    ['kathmandu', 'Asia/Katmandu'],
    ['yangon', 'Asia/Rangoon'],
    ['nuuk', 'America/Godthab'],
    ['indiana/indianapolis', 'America/Indianapolis'],
  ])('"%s" finds %s, the id that is shown and saved', (q, id) => {
    expect(searchZones(BUNDLED, q, [])).toContain(id);
  });

  it('every alias key is a bundled id, and its current name is not (else the alias is not needed)', () => {
    for (const [old, now] of Object.entries(SEARCH_ALIASES)) {
      expect(BUNDLED).toContain(old);
      expect(BUNDLED).not.toContain(now);
    }
  });

  it('the old names still match as before', () => {
    expect(searchZones(BUNDLED, 'calcutta', [])).toEqual(['Asia/Calcutta']);
  });
});
