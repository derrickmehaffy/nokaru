/**
 * A per-user record's own date (`localDate`, a check-in's `weekOf`) must be within a year of today
 * when it is set (docs/contracts/sync.md, "Dates are bounded"). "Today" is pinned to 2026-12-01
 * in tests (NOKARU_TEST_TODAY), so the window is 2025-11-29 to 2027-12-03.
 */
import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const UIDS: Record<string, string> = {
  'meal-entry': 'api::meal-entry.meal-entry',
  'weight-entry': 'api::weight-entry.weight-entry',
  'day-off': 'api::day-off.day-off',
  'workout-session': 'api::workout-session.workout-session',
  'check-in': 'api::check-in.check-in',
  'daily-step': 'api::daily-step.daily-step',
  // Types added after the bound was first written: the same middleware covers them
  'water-entry': 'api::water-entry.water-entry',
  'sleep-night': 'api::sleep-night.sleep-night',
  'body-measurement': 'api::body-measurement.body-measurement',
  'activity-session': 'api::activity-session.activity-session',
  // day-tags.md §2, sync.md "Dates are bounded"
  'day-tag': 'api::day-tag.day-tag',
};
/** Each dated type, its date field, a date just outside, and one just inside (Mondays for weekOf). */
const CASES = Object.keys(UIDS).map((name) => {
  const t = TYPES.find((x) => x.name === name)!;
  const field = name === 'check-in' ? 'weekOf' : 'localDate';
  return { name, t, field, uid: UIDS[name], tooOld: name === 'check-in' ? '2025-11-24' : '2025-11-28', tooNew: name === 'check-in' ? '2027-12-06' : '2027-12-04', inside: name === 'check-in' ? '2025-12-01' : '2025-11-29' };
});

/**
 * The fixture's input moved to `date`: every date in it shifts by the same number of days, so the
 * types that check `localDate` against a time field (activity, body, sleep) stay consistent.
 */
const at = (input: Record<string, unknown>, field: string, date: string): Record<string, unknown> => {
  const delta = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${input[field] as string}T00:00:00Z`);
  const shift = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + delta).toISOString().slice(0, 10);
  return { ...(JSON.parse(JSON.stringify(input).replace(/\d{4}-\d{2}-\d{2}/g, shift)) as Record<string, unknown>), [field]: date };
};

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

/**
 * Types with their own date rules (no future dates, nothing before 2010) keep those codes: their
 * rules run first, so the window adds only "more than a year ago" for them.
 */
const OWN_DATE_RULES = new Set(['sleep-night', 'body-measurement', 'activity-session']);

describe.each(CASES)('$name.$field', ({ name, t, field, uid, tooOld, tooNew, inside }) => {
  it('a create outside the window is 400 date_out_of_range; at the edge it is accepted', async () => {
    const user = await createUser({ role: 'Member' });
    for (const value of [tooOld, tooNew, '1999-01-04', '2099-12-28']) {
      const res = await request().post(t.path).set(as(user.token)).send({ data: at(t.input(), field, value) });
      expect(res.status).toBe(400);
      if (value === tooOld || !OWN_DATE_RULES.has(name)) {
        expect(res.body.error.details).toMatchObject({ code: 'date_out_of_range', issues: [{ path: [field] }] });
      }
    }
    expect((await request().post(t.path).set(as(user.token)).send({ data: at(t.input(), field, inside) })).status).toBe(201);
  });

  it('an existing old row can still be edited and tombstoned; moving a row out of the window is refused', async () => {
    const user = await createUser({ role: 'Member' });
    // An old row, as stored before the bound (written straight through the Document Service)
    const old = (await getStrapi()
      .documents(uid as never)
      .create({ data: { ...at(t.input(), field, tooOld), owner: user.documentId } } as never)) as unknown as { documentId: string };
    const put = (data: Record<string, unknown>) => request().put(`${t.path}/${old.documentId}`).set(as(user.token)).send({ data });
    expect((await put(t.update)).status).toBe(200);
    // Sending its own stored date again is not "setting" it
    expect((await put({ [field]: tooOld })).status).toBe(200);
    expect((await put({ deletedAt: new Date().toISOString() })).status).toBe(200);

    const fresh = (await request().post(t.path).set(as(user.token)).send({ data: at(t.input(), field, inside) })).body.data;
    const moved = await request().put(`${t.path}/${fresh.documentId}`).set(as(user.token)).send({ data: { [field]: tooNew } });
    expect(moved.status).toBe(400);
    expect(moved.body.error.details.code).toBe('date_out_of_range');
  });
});

it("the refusal never reads another user's row: their old date isn't a pass", async () => {
  const [a, b] = [await createUser({ role: 'Member' }), await createUser({ role: 'Member' })];
  const t = TYPES.find((x) => x.name === 'weight-entry')!;
  const theirs = (await getStrapi()
    .documents('api::weight-entry.weight-entry' as never)
    .create({ data: { ...t.input(), localDate: '2020-01-01', owner: b.documentId } } as never)) as unknown as { documentId: string };
  const res = await request().put(`${t.path}/${theirs.documentId}`).set(as(a.token)).send({ data: { localDate: '2020-01-01' } });
  expect([400, 404]).toContain(res.status);
});
