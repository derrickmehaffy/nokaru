/** Leftovers on saved meals (docs/contracts/meal-finetune.md §G), tests 1–8. */
import cronTasks from '../../config/cron-tasks';
import { LEFTOVER_HOURS, MAX_LEFTOVERS, MAX_SAVED_MEALS, SavedMeal } from '../../src/shared/schemas';
import { TYPES, uuid } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const saved = TYPES.find((t) => t.name === 'saved-meal')!;
const meal = TYPES.find((t) => t.name === 'meal-entry')!;
const SAVED = 'api::saved-meal.saved-meal';
const PATH = saved.path;
const H = 60 * 60 * 1000;

type User = { token: string; documentId: string };
let A: User;
let B: User;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const leftover = (over: Record<string, unknown> = {}, user = A) =>
  request()
    .post(PATH)
    .set(as(user.token))
    .send({ data: { ...saved.input(), name: 'Half a lasagna', kind: 'leftover', ...over } });
const row = (documentId: string) =>
  getStrapi().db.query(SAVED).findOne({ where: { documentId } }) as Promise<{ deletedAt: string | null; expiresAt: string | null; kind: string | null; useCount: number | null; updatedAt: string }>;
const near = (iso: string, ms: number) => expect(Math.abs(Date.parse(iso) - ms)).toBeLessThan(60_000);
/** A live leftover already past its expiry, written straight to the database (as a late sync could). */
const expired = async (user: User) => (await leftover({ expiresAt: new Date(Date.now() - H).toISOString() }, user)).body.data as { documentId: string; updatedAt: string };

describe('creating a leftover', () => {
  it('1. expiresAt defaults to +72 h; a later one is lowered; an earlier one (even past) is kept', async () => {
    const plain = await leftover();
    expect(plain.status).toBe(201);
    expect(plain.body.data.kind).toBe('leftover');
    near(plain.body.data.expiresAt, Date.now() + LEFTOVER_HOURS * H);

    near((await leftover({ expiresAt: new Date(Date.now() + 30 * 24 * H).toISOString() })).body.data.expiresAt, Date.now() + LEFTOVER_HOURS * H);
    const soon = new Date(Date.now() + 5 * H).toISOString();
    expect((await leftover({ expiresAt: soon })).body.data.expiresAt).toBe(soon);

    const past = await expired(A);
    // Swept on the next read: the pull carries the tombstone
    const read = await request().get(`${PATH}/${past.documentId}`).set(as(A.token));
    expect(read.body.data.deletedAt).not.toBeNull();
  });

  it('2. expiresAt or fromLeftover on a usual is 400; kind and expiresAt are ignored on update', async () => {
    const withExpiry = await request().post(PATH).set(as(A.token)).send({ data: { ...saved.input(), expiresAt: new Date().toISOString() } });
    expect(withExpiry.status).toBe(400);
    expect(withExpiry.body.error.details.code).toBe('leftover_only');
    const withFrom = await request().post(PATH).set(as(A.token)).send({ data: { ...saved.input(), kind: 'usual', fromLeftover: 'a'.repeat(24) } });
    expect(withFrom.body.error.details.code).toBe('leftover_only');

    const lo = (await leftover()).body.data;
    const put = await request()
      .put(`${PATH}/${lo.documentId}`)
      .set(as(A.token))
      .send({ data: { kind: 'usual', expiresAt: new Date(Date.now() + 1000 * H).toISOString(), fromLeftover: 'x', name: 'Renamed' } });
    expect(put.status).toBe(200);
    expect(put.body.data).toMatchObject({ name: 'Renamed', kind: 'leftover', expiresAt: lo.expiresAt });
    const usual = (await request().post(PATH).set(as(A.token)).send({ data: saved.input() })).body.data;
    expect((await request().put(`${PATH}/${usual.documentId}`).set(as(A.token)).send({ data: { kind: 'leftover' } })).body.data.kind ?? null).toBeNull();
  });

  it('3. a row from before (no kind) reads as a usual, and the shared schema parses it', async () => {
    const usual = (await request().post(PATH).set(as(A.token)).send({ data: saved.input() })).body.data;
    expect(usual).toMatchObject({ kind: null, expiresAt: null });
    expect(SavedMeal.parse(usual)).toMatchObject({ kind: 'usual', expiresAt: null });
    expect(SavedMeal.parse(usual)).not.toHaveProperty('fromLeftover');
  });
});

describe('4. caps: 20 leftovers created in the last 72 h (any state), apart from the 200 usuals', () => {
  /** Logs a meal from a leftover, which uses it up. */
  const useUp = (id: string, user: User) =>
    request()
      .post(meal.path)
      .set(as(user.token))
      .send({ data: { ...meal.input(), source: 'saved', savedMeal: id } });

  it('expired, used-up and deleted leftovers all count: the 21st within 72 h is 400 too_many_leftovers', async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < 7; i++) await expired(user);
    for (let i = 0; i < 7; i++) await useUp((await leftover({}, user)).body.data.documentId, user);
    for (let i = 0; i < 6; i++) {
      const id = (await leftover({}, user)).body.data.documentId;
      await request().put(`${PATH}/${id}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });
    }
    // The Low on #230: an already-expired leftover is accepted, but still counted
    const over = await leftover({ expiresAt: new Date(Date.now() - H).toISOString() }, user);
    expect(over.status).toBe(400);
    expect(over.body.error.details.code).toBe('too_many_leftovers');
    expect((await leftover({}, user)).status).toBe(400);
    // Restoring a deleted leftover creates nothing, so it is never refused
    const [gone] = (await getStrapi().db.query(SAVED).findMany({ where: { owner: { documentId: user.documentId }, kind: 'leftover', deletedAt: { $notNull: true } }, limit: 1 })) as Array<{ documentId: string }>;
    expect((await request().put(`${PATH}/${gone.documentId}`).set(as(user.token)).send({ data: { deletedAt: null } })).status).toBe(200);
    // Usuals are unaffected
    expect((await request().post(PATH).set(as(user.token)).send({ data: saved.input() })).status).toBe(201);
  });

  it('leftovers created more than 72 h ago no longer count', async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < MAX_LEFTOVERS; i++) expect((await leftover({}, user)).status).toBe(201);
    expect((await leftover({}, user)).status).toBe(400);
    const ids = ((await getStrapi().db.query(SAVED).findMany({ where: { owner: { documentId: user.documentId }, kind: 'leftover' }, select: ['id'] })) as Array<{ id: number }>).map((r) => r.id);
    const { tableName } = getStrapi().db.metadata.get(SAVED);
    await getStrapi().db.connection(tableName).whereIn('id', ids.slice(0, 1)).update({ created_at: new Date(Date.now() - (LEFTOVER_HOURS * H + 60_000)) });
    expect((await leftover({}, user)).status).toBe(201);
    expect((await leftover({}, user)).status).toBe(400);
  });

  it('leftovers never count toward the 200 usuals', async () => {
    const user = await createUser({ role: 'Member' });
    for (let i = 0; i < 5; i++) await leftover({}, user);
    const owner = user.documentId;
    for (let i = 0; i < MAX_SAVED_MEALS; i++) {
      await getStrapi()
        .documents(SAVED as never)
        .create({ data: { ...saved.input(), owner } } as never);
    }
    expect((await request().post(PATH).set(as(user.token)).send({ data: saved.input() })).body.error.details.code).toBe('too_many_saved_meals');
    expect((await leftover({}, user)).status).toBe(201);
  });
});

describe('expiry', () => {
  it('5. a read sweeps only the caller’s expired leftovers (never another user’s, never a usual); the pull carries the tombstone', async () => {
    const mine = await expired(A);
    const theirs = await expired(B);
    const usual = (await request().post(PATH).set(as(A.token)).send({ data: saved.input() })).body.data;
    const fresh = (await leftover()).body.data;

    const pull = await request().get(PATH).set(as(A.token)).query({ 'filters[updatedAt][$gte]': mine.updatedAt, 'pagination[pageSize]': 200 });
    const got = (id: string) => pull.body.data.find((s: { documentId: string }) => s.documentId === id);
    expect(got(mine.documentId).deletedAt).not.toBeNull();
    expect(got(usual.documentId).deletedAt).toBeNull();
    expect(got(fresh.documentId).deletedAt).toBeNull();
    expect((await row(theirs.documentId)).deletedAt).toBeNull();
    expect(Date.parse((await row(mine.documentId)).updatedAt)).toBeGreaterThan(Date.parse(mine.updatedAt));
  });

  it('6. the daily job sweeps every owner’s expired leftovers and nothing else', async () => {
    const a = await expired(A);
    const b = await expired(B);
    const live = (await leftover({}, B)).body.data;
    const usual = (await request().post(PATH).set(as(B.token)).send({ data: saved.input() })).body.data;
    await cronTasks.sweepExpiredLeftovers.task({ strapi: getStrapi() });
    expect((await row(a.documentId)).deletedAt).not.toBeNull();
    expect((await row(b.documentId)).deletedAt).not.toBeNull();
    expect((await row(live.documentId)).deletedAt).toBeNull();
    expect((await row(usual.documentId)).deletedAt).toBeNull();
    expect(cronTasks.sweepExpiredLeftovers.options).toEqual({ rule: '37 3 * * *', tz: 'UTC' });
  });
});

describe('logging a leftover', () => {
  const log = (savedMeal: string, over: Record<string, unknown> = {}, user = A) =>
    request()
      .post(meal.path)
      .set(as(user.token))
      .send({ data: { ...meal.input(), source: 'saved', savedMeal, ...over } });

  it('7. uses it up and counts no use; a 409 duplicate, a foreign id or a tombstoned one changes nothing', async () => {
    const lo = (await leftover()).body.data;
    const clientId = uuid();
    expect((await log(lo.documentId, { clientId })).status).toBe(201);
    const after = await row(lo.documentId);
    expect(after.deletedAt).not.toBeNull();
    expect(after.useCount ?? 0).toBe(0);
    expect((await log(lo.documentId, { clientId })).status).toBe(409);
    expect(await row(lo.documentId)).toEqual(after);
    expect((await log(lo.documentId)).status).toBe(201);
    expect(await row(lo.documentId)).toEqual(after);

    const theirs = (await leftover({}, B)).body.data;
    expect((await log(theirs.documentId)).status).toBe(201);
    expect((await row(theirs.documentId)).deletedAt).toBeNull();

    // A usual still counts
    const usual = (await request().post(PATH).set(as(A.token)).send({ data: saved.input() })).body.data;
    await log(usual.documentId);
    expect((await row(usual.documentId)).useCount).toBe(1);
  });

  it('8. "Save the rest": fromLeftover caps expiresAt at the original’s; a chain stays within the first; foreign or unknown is ignored', async () => {
    const first = (await leftover({ expiresAt: new Date(Date.now() + 10 * H).toISOString() })).body.data;
    await log(first.documentId);
    const second = (await leftover({ fromLeftover: first.documentId })).body.data;
    expect(second.expiresAt).toBe(first.expiresAt);
    expect(second).not.toHaveProperty('fromLeftover');
    await log(second.documentId);
    const earlier = new Date(Date.now() + 2 * H).toISOString();
    const third = (await leftover({ fromLeftover: second.documentId, expiresAt: earlier })).body.data;
    expect(third.expiresAt).toBe(earlier);
    const fourth = (await leftover({ fromLeftover: third.documentId })).body.data;
    expect(Date.parse(fourth.expiresAt)).toBeLessThanOrEqual(Date.parse(first.expiresAt));

    const theirs = (await leftover({ expiresAt: new Date(Date.now() + H).toISOString() }, B)).body.data;
    near((await leftover({ fromLeftover: theirs.documentId })).body.data.expiresAt, Date.now() + LEFTOVER_HOURS * H);
    near((await leftover({ fromLeftover: 'unknown00000000000000000' })).body.data.expiresAt, Date.now() + LEFTOVER_HOURS * H);
  });
});

describe('9. undo: deleting the meal that used a leftover up brings it back (QA 2 on #263)', () => {
  const MEAL = 'api::meal-entry.meal-entry';
  const log = async (savedMeal: string, user = A) => {
    const res = await request().post(meal.path).set(as(user.token)).send({ data: { ...meal.input(), source: 'saved', savedMeal } });
    expect(res.status).toBe(201);
    return res.body.data as { documentId: string };
  };
  const tombstone = (documentId: string, user = A) => request().put(`${meal.path}/${documentId}`).set(as(user.token)).send({ data: { deletedAt: new Date().toISOString() } });

  it('the meal’s tombstone restores the leftover (its updatedAt moves, so the pull carries it); the link is server-only', async () => {
    const lo = (await leftover()).body.data;
    const m = await log(lo.documentId);
    const used = await row(lo.documentId);
    expect(used.deletedAt).not.toBeNull();
    // Server-owned and private: never in a read
    const read = await request().get(`${meal.path}/${m.documentId}`).set(as(A.token));
    expect(read.body.data).not.toHaveProperty('fromLeftoverId');
    expect((await getStrapi().db.query(MEAL).findOne({ where: { documentId: m.documentId } })).fromLeftoverId).toBe(lo.documentId);

    expect((await tombstone(m.documentId)).status).toBe(200);
    const back = await row(lo.documentId);
    expect(back.deletedAt).toBeNull();
    expect(Date.parse(back.updatedAt)).toBeGreaterThan(Date.parse(used.updatedAt));
    expect(back.useCount ?? 0).toBe(0);
    const pulled = await request().get(`${PATH}?filters[updatedAt][$gte]=${encodeURIComponent(used.updatedAt)}`).set(as(A.token));
    expect(pulled.body.data.map((r: { documentId: string }) => r.documentId)).toContain(lo.documentId);
  });

  it('a second delete, or logging and deleting again, restores once per use and never twice', async () => {
    const lo = (await leftover()).body.data;
    const m = await log(lo.documentId);
    await tombstone(m.documentId);
    expect((await row(lo.documentId)).deletedAt).toBeNull();
    // Used again by a new meal, then the first meal's tombstone is sent again: nothing happens
    const m2 = await log(lo.documentId);
    expect((await row(lo.documentId)).deletedAt).not.toBeNull();
    expect((await tombstone(m.documentId)).status).toBe(200);
    expect((await row(lo.documentId)).deletedAt).not.toBeNull();
    // The second meal's delete brings it back
    await tombstone(m2.documentId);
    expect((await row(lo.documentId)).deletedAt).toBeNull();
  });

  it('an expired leftover isn’t restored', async () => {
    const lo = (await leftover({ expiresAt: new Date(Date.now() + H).toISOString() })).body.data;
    const m = await log(lo.documentId);
    await getStrapi().db.query(SAVED).update({ where: { documentId: lo.documentId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await tombstone(m.documentId);
    expect((await row(lo.documentId)).deletedAt).not.toBeNull();
  });

  it('another owner’s leftover is never touched, and a client can’t set the link', async () => {
    const theirs = (await leftover({}, B)).body.data;
    // B uses it up
    const bMeal = await log(theirs.documentId, B);
    expect((await row(theirs.documentId)).deletedAt).not.toBeNull();
    // A forges the link on its own meal, on create and update: stripped
    const forged = await request().post(meal.path).set(as(A.token)).send({ data: { ...meal.input(), fromLeftoverId: theirs.documentId } });
    expect(forged.status).toBe(201);
    await request().put(`${meal.path}/${forged.body.data.documentId}`).set(as(A.token)).send({ data: { fromLeftoverId: theirs.documentId } });
    expect((await getStrapi().db.query(MEAL).findOne({ where: { documentId: forged.body.data.documentId } })).fromLeftoverId ?? null).toBeNull();
    await tombstone(forged.body.data.documentId);
    expect((await row(theirs.documentId)).deletedAt).not.toBeNull();
    // A can't tombstone B's meal either
    expect([403, 404]).toContain((await tombstone(bMeal.documentId, A)).status);
    expect((await row(theirs.documentId)).deletedAt).not.toBeNull();
  });

  it('a usual is never "restored"; editing a meal without deleting it changes nothing', async () => {
    const usual = (await request().post(PATH).set(as(A.token)).send({ data: saved.input() })).body.data;
    const m = await log(usual.documentId);
    expect((await getStrapi().db.query(MEAL).findOne({ where: { documentId: m.documentId } })).fromLeftoverId ?? null).toBeNull();
    const lo = (await leftover()).body.data;
    const m2 = await log(lo.documentId);
    await request().put(`${meal.path}/${m2.documentId}`).set(as(A.token)).send({ data: { calories: 123 } });
    expect((await row(lo.documentId)).deletedAt).not.toBeNull();
  });
});
