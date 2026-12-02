/** The body measurement shared schemas (docs/contracts/body-measurements.md §1). */
import { BODY_CM, BODY_EARLIEST, BODY_SITES, BodyMeasurement, BodyMeasurementInput, bodyIssues } from '../../src/shared/schemas';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const row = {
  clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f',
  localDate: '2026-12-01',
  measuredAt: '2026-12-01T07:15:00.000-05:00',
  waistCm: 96.5,
  hipsCm: null,
  chestCm: null,
  armCm: 34.2,
  thighCm: null,
  armSide: 'left',
} as const;
const codes = (over: Record<string, unknown>) => bodyIssues({ ...row, ...over }, NOW).map((i) => i.code);

describe('BodyMeasurementInput', () => {
  it('a waist-only row and a row with every site parse; sites may be omitted or null', () => {
    expect(BodyMeasurementInput.parse(row)).toEqual(row);
    expect(BodyMeasurementInput.safeParse({ ...row, armCm: null, armSide: null }).success).toBe(true);
    expect(BodyMeasurementInput.safeParse({ clientId: row.clientId, localDate: row.localDate, measuredAt: row.measuredAt, waistCm: 90 }).success).toBe(true);
    expect(BodyMeasurementInput.safeParse({ ...row, hipsCm: 104, chestCm: 101.3, thighCm: 58, armSide: 'right' }).success).toBe(true);
  });

  it.each([
    ['below 20 cm', { waistCm: 19.9 }],
    ['above 250 cm', { hipsCm: 250.1 }],
    ['two decimals', { waistCm: 95.25 }],
    ['a string', { waistCm: '96' }],
    ['another arm side', { armSide: 'both' }],
    ['no measuredAt', { measuredAt: undefined }],
    ['a bad date', { localDate: '2026-13-01' }],
  ])('%s is refused', (_n, over) => {
    expect(BodyMeasurementInput.safeParse({ ...row, ...over }).success).toBe(false);
  });

  it('the bounds and 1 decimal are accepted at the edges; a float like 95.3 is 1 decimal', () => {
    for (const v of [BODY_CM.min, BODY_CM.max, 95.3, 100.1, 33.3]) expect(BodyMeasurementInput.safeParse({ ...row, waistCm: v }).success).toBe(true);
  });

  it('unknown keys are dropped, and messages never carry the value', () => {
    expect(BodyMeasurementInput.parse({ ...row, bodyFat: 22 })).not.toHaveProperty('bodyFat');
    const result = BodyMeasurementInput.safeParse({ ...row, waistCm: 987.65 });
    expect(JSON.stringify(result.error?.issues)).not.toContain('987');
  });

  it('BodyMeasurement adds the server fields', () => {
    const stored = { ...row, documentId: 'abcdefghijklmnopqrstuvwx', updatedAt: '2026-12-01T12:00:00.000Z', deletedAt: null };
    expect(BodyMeasurement.safeParse(stored).success).toBe(true);
  });

  it('the five sites', () => {
    expect(BODY_SITES).toEqual(['waist', 'hips', 'chest', 'arm', 'thigh']);
  });
});

describe('bodyIssues', () => {
  it('a good row has none', () => {
    expect(codes({})).toEqual([]);
  });

  it('every site null or missing: body_measurement_empty', () => {
    expect(codes({ waistCm: null, armCm: null, armSide: null })).toEqual(['body_measurement_empty']);
    expect(bodyIssues({ localDate: row.localDate, measuredAt: row.measuredAt }, NOW).map((i) => i.code)).toEqual(['body_measurement_empty']);
  });

  it('armSide without armCm: body_arm_side_without_arm (a stored row a PUT cleared the arm on)', () => {
    expect(codes({ armCm: null })).toEqual(['body_arm_side_without_arm']);
    expect(codes({ armCm: null, armSide: null })).toEqual([]);
  });

  it('localDate from 2010-01-01 to a day ahead', () => {
    expect(codes({ localDate: BODY_EARLIEST, measuredAt: `${BODY_EARLIEST}T08:00:00Z` })).toEqual([]);
    expect(codes({ localDate: '2009-12-31', measuredAt: '2009-12-31T08:00:00Z' })).toEqual(['body_date_out_of_range']);
    expect(codes({ localDate: '2026-12-02', measuredAt: '2026-12-02T08:00:00Z' })).toEqual([]);
    expect(codes({ localDate: '2026-12-03', measuredAt: '2026-12-03T08:00:00Z' })).toEqual(['body_date_out_of_range']);
  });

  it('measuredAt within a day of localDate, by measuredAt’s UTC date (as an activity’s startedAt)', () => {
    expect(codes({ measuredAt: '2026-11-30T01:00:00Z' })).toEqual([]);
    expect(codes({ measuredAt: '2026-12-02T23:59:00Z' })).toEqual([]);
    expect(codes({ measuredAt: '2026-11-29T23:00:00Z' })).toEqual(['body_measured_at_out_of_range']);
    expect(codes({ measuredAt: '2026-12-03T00:00:00Z' })).toEqual(['body_measured_at_out_of_range']);
  });

  it('an evening west of UTC and a morning east of it are the same day (QA 3)', () => {
    // 9 pm in Los Angeles is 05:00 UTC the next day; 7 am in Kiritimati is 17:00 UTC the day before
    expect(codes({ localDate: '2026-12-01', measuredAt: '2026-12-01T21:00:00-08:00' })).toEqual([]);
    expect(codes({ localDate: '2026-12-01', measuredAt: '2026-12-01T07:00:00+14:00' })).toEqual([]);
    expect(codes({ localDate: '2026-12-01', measuredAt: '2026-11-28T21:00:00-08:00' })).toEqual(['body_measured_at_out_of_range']);
  });

  it('a localDate more than a day after now is out of range (the upper bound, fixed now)', () => {
    expect(codes({ localDate: '2026-12-02', measuredAt: '2026-12-02T08:00:00Z' })).toEqual([]);
    expect(codes({ localDate: '2026-12-05', measuredAt: '2026-12-05T08:00:00Z' })).toEqual(['body_date_out_of_range']);
  });

  it('messages name the field, never the value', () => {
    const issues = bodyIssues({ ...row, waistCm: null, armCm: null, localDate: '2009-01-01', measuredAt: '2026-01-01T00:00:00Z' }, NOW);
    expect(issues.map((i) => i.code).sort()).toEqual(['body_arm_side_without_arm', 'body_date_out_of_range', 'body_measured_at_out_of_range', 'body_measurement_empty']);
    expect(JSON.stringify(issues)).not.toMatch(/2009-01-01|2026-01-01|left/);
  });
});
