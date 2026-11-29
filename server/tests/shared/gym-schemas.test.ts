import { Gym, GymInput, MAX_GYMS, PRESETS, WeeklyHours } from '../../src/shared';

const gym = {
  clientId: '3b2a1c0d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  name: 'Downtown Gym',
  location: 'Downtown, 5th St',
  hours: { mon: [{ open: '05:00', close: '23:00' }], sat: [{ open: '07:00', close: '19:00' }], sun: [] },
  holidayNotes: 'Closed Dec 25',
  planName: 'Basic',
  monthlyCost: 24.99,
  currency: 'USD',
  renewalDate: '2027-01-15',
  checkIn: 'app',
  equipment: PRESETS['big-box'],
  preset: 'big-box',
  isDefault: true,
  notes: null,
} as const;

const issuePaths = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) => (r.error?.issues ?? []).map((i) => i.path.join('.'));

describe('GymInput', () => {
  it('accepts a full gym and a minimal one (equipment defaults to bodyweight, not default)', () => {
    expect(GymInput.safeParse(gym).success).toBe(true);
    expect(GymInput.parse({ clientId: gym.clientId, name: 'Hotel gym' })).toMatchObject({ equipment: {}, isDefault: false });
  });

  it('the cap is 20 gyms', () => {
    expect(MAX_GYMS).toBe(20);
  });

  it('drops unknown keys, the owner included', () => {
    const parsed = GymInput.parse({ ...gym, owner: 'someone', membershipNumber: '123456' });
    expect(parsed).not.toHaveProperty('owner');
    expect(parsed).not.toHaveProperty('membershipNumber');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an empty name', { name: '  ' }, 'name'],
    ['a name over 80', { name: 'x'.repeat(81) }, 'name'],
    ['a location over 200', { location: 'x'.repeat(201) }, 'location'],
    ['a negative cost', { monthlyCost: -1 }, 'monthlyCost'],
    ['a cost over 10,000', { monthlyCost: 10_001 }, 'monthlyCost'],
    ['a cost with 3 decimals', { monthlyCost: 9.999 }, 'monthlyCost'],
    ['a lower-case currency', { currency: 'usd' }, 'currency'],
    ['a bad renewal date', { renewalDate: '2027-02-30' }, 'renewalDate'],
    ['a check-in code instead of a method', { checkIn: '4711' }, 'checkIn'],
    ['an unknown preset', { preset: 'crossfit-box' }, 'preset'],
    ['equipment with an unknown family', { equipment: { rowing: {} } }, 'equipment'],
    ['notes over 500', { notes: 'x'.repeat(501) }, 'notes'],
    ['holiday notes over 500', { holidayNotes: 'x'.repeat(501) }, 'holidayNotes'],
  ])('refuses %s', (_label, patch, path) => {
    const r = GymInput.safeParse({ ...gym, ...patch });
    expect(r.success).toBe(false);
    expect(issuePaths(r)[0]).toMatch(new RegExp(`^${path}`));
  });
});

describe('WeeklyHours', () => {
  it('accepts up to 3 intervals a day, 24:00, an empty (closed) day, and days left out', () => {
    expect(
      WeeklyHours.safeParse({
        mon: [
          { open: '05:00', close: '09:00' },
          { open: '12:00', close: '14:00' },
          { open: '17:00', close: '24:00' },
        ],
        tue: [],
      }).success,
    ).toBe(true);
    expect(WeeklyHours.safeParse({ fri: [{ open: '22:00', close: '24:00' }], sat: [{ open: '00:00', close: '02:00' }] }).success).toBe(true);
  });

  it.each<[string, unknown]>([
    ['4 intervals', { mon: Array.from({ length: 4 }, (_, i) => ({ open: `0${i}:00`, close: `0${i}:30` })) }],
    ['close before open', { mon: [{ open: '10:00', close: '09:00' }] }],
    ['close equal to open', { mon: [{ open: '10:00', close: '10:00' }] }],
    ['overlapping intervals', { mon: [{ open: '06:00', close: '12:00' }, { open: '11:00', close: '14:00' }] }],
    ['intervals out of order', { mon: [{ open: '12:00', close: '14:00' }, { open: '06:00', close: '08:00' }] }],
    ['open at 24:00', { mon: [{ open: '24:00', close: '24:00' }] }],
    ['a bad time', { mon: [{ open: '7:00', close: '25:00' }] }],
    ['an unknown day', { holiday: [] }],
  ])('refuses %s', (_label, value) => {
    expect(WeeklyHours.safeParse(value).success).toBe(false);
  });
});

describe('Gym (the server answer)', () => {
  it('carries the synced fields', () => {
    expect(Gym.safeParse({ ...gym, documentId: 'abc', updatedAt: '2026-11-29T10:00:00.000Z', deletedAt: null }).success).toBe(true);
  });
});
