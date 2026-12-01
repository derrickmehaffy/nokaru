import { uuid } from '../helpers/fixtures';
import { burgerEstimate, fakeAnthropic } from '../helpers/fake-anthropic';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createEstimator } from '../../src/services/estimator';

const MEALS = '/api/meal-entries';
const MEAL_UID = 'api::meal-entry.meal-entry';
const PHOTO_UID = 'api::meal-photo.meal-photo';

/** A base64 payload that must never appear in any answer. */
const SECRET_PIXELS = Buffer.from('NOKARU-THUMBNAIL-BYTES-MUST-NOT-LEAK').toString('base64');

const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 };

const labelMeal = (over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-11-28T15:00:00.000Z',
  localDate: '2026-11-28',
  slot: 'snack',
  description: 'Protein bar',
  calories: null,
  source: 'label',
  label,
  ...over,
});

let fake: ReturnType<typeof fakeAnthropic>;
let member: { token: string; documentId: string };
let other: { token: string; documentId: string };

const userId = async (documentId: string) =>
  ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;

/** Stores a thumbnail row as P4's endpoint will (no Content API route can). */
const addPhoto = async (owner: { documentId: string }, mealEntry: string) =>
  getStrapi()
    .db.query(PHOTO_UID)
    .create({
      data: { owner: await userId(owner.documentId), mealEntry, mime: 'image/jpeg', width: 512, height: 384, bytes: 27, data: SECRET_PIXELS },
    });

const photoRows = (mealEntry: string) => getStrapi().db.query(PHOTO_UID).count({ where: { mealEntry } });

beforeAll(async () => {
  await setupStrapi();
  member = await createUser({ role: 'Member' });
  other = await createUser({ role: 'Member' });
});

beforeEach(() => {
  fake = fakeAnthropic({ kind: 'ok', output: burgerEstimate });
  getStrapi()
    .service('api::estimator.estimator')
    .use(createEstimator({ client: fake.client, model: 'claude-haiku-5-5' }));
});

afterAll(async () => {
  await teardownStrapi();
});

describe('label entries are exact', () => {
  it('a label create computes the totals from the label, with no model call', async () => {
    const res = await request()
      .post(MEALS)
      .set(as(member.token))
      .send({ data: labelMeal({ label: { ...label, servingsEaten: 1.5 } }) });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      source: 'label',
      calories: 285,
      proteinG: 30,
      estimateStatus: 'done',
      estimateError: null,
      estimateExact: true,
      hasPhoto: false,
      label: { ...label, servingsEaten: 1.5 },
    });
    expect(res.body.data.items).toEqual([{ name: 'Protein bar', portion: '1.5 × 1 bar (40 g)', calories: 285, proteinG: 30 }]);
    expect(fake.calls).toHaveLength(0);
  });

  it('totals the client sends with a label are replaced by the exact ones', async () => {
    const res = await request()
      .post(MEALS)
      .set(as(member.token))
      .send({ data: labelMeal({ calories: 9999, proteinG: 1, items: [{ name: 'x', portion: 'y', calories: 9999, proteinG: 1 }] }) });
    expect(res.body.data).toMatchObject({ calories: 190, proteinG: 20, estimateExact: true });
    expect(fake.calls).toHaveLength(0);
  });

  it('a label makes the source label, whatever the client said', async () => {
    const res = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal({ source: 'ai' }) });
    expect(res.body.data.source).toBe('label');
  });

  it('source label without a label is refused with 400', async () => {
    const res = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal({ label: null }) });
    expect(res.status).toBe(400);
    expect(res.body.error.name).toBe('ValidationError');
    expect(fake.calls).toHaveLength(0);
  });

  it('a PUT that changes servingsEaten rescales, with no model call', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const res = await request()
      .put(`${MEALS}/${created.body.data.documentId}`)
      .set(as(member.token))
      .send({ data: { label: { ...label, servingsEaten: 2.5 } } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ calories: 475, proteinG: 50, estimateExact: true, label: { servingsEaten: 2.5 } });
    expect(res.body.data.items[0].portion).toBe('2.5 × 1 bar (40 g)');
    expect(fake.calls).toHaveLength(0);
  });

  it('a hand edit of the totals makes the entry no longer exact', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const res = await request()
      .put(`${MEALS}/${created.body.data.documentId}`)
      .set(as(member.token))
      .send({ data: { calories: 250 } });
    expect(res.body.data).toMatchObject({ calories: 250, estimateExact: false });
  });

  it('hasPhoto and estimateExact sent by a client are ignored', async () => {
    const res = await request()
      .post(MEALS)
      .set(as(member.token))
      .send({ data: { ...labelMeal({ source: 'manual', label: null, calories: 300 }), hasPhoto: true, estimateExact: true } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ hasPhoto: false, estimateExact: false });

    const put = await request()
      .put(`${MEALS}/${res.body.data.documentId}`)
      .set(as(member.token))
      .send({ data: { hasPhoto: true, estimateExact: true } });
    expect(put.body.data).toMatchObject({ hasPhoto: false, estimateExact: false });
  });

  it('meal entries accept the photo source and store the not_food error', async () => {
    const res = await request()
      .post(MEALS)
      .set(as(member.token))
      .send({ data: labelMeal({ source: 'photo', label: null, calories: 400 }) });
    expect(res.status).toBe(201);
    expect(res.body.data.source).toBe('photo');
    await getStrapi()
      .db.query(MEAL_UID)
      .update({ where: { documentId: res.body.data.documentId }, data: { estimateStatus: 'failed', estimateError: 'not_food' } });
    const got = await request().get(`${MEALS}/${res.body.data.documentId}`).set(as(member.token));
    expect(got.body.data.estimateError).toBe('not_food');
  });
});

describe('clearing a label (meal-finetune.md §A)', () => {
  const put = (id: string, data: Record<string, unknown>) => request().put(`${MEALS}/${id}`).set(as(member.token)).send({ data });

  it('label: null on a label entry makes it manual and non-exact; items and totals stay; a full-row write of it is accepted', async () => {
    const created = (await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() })).body.data;
    const res = await put(created.documentId, { label: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ source: 'manual', estimateExact: false, label: null, calories: 190, proteinG: 20, items: created.items });
    // The stored row is one a client could write: re-sending it whole is fine
    const { source, items, calories, proteinG, description } = res.body.data;
    expect((await put(created.documentId, { source, items, calories, proteinG, description, label: null })).status).toBe(200);
    expect(fake.calls).toHaveLength(0);
  });

  it('re-sending a label makes it label and exact again', async () => {
    const created = (await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() })).body.data;
    await put(created.documentId, { label: null });
    const back = await put(created.documentId, { label });
    expect(back.body.data).toMatchObject({ source: 'label', estimateExact: true });
  });

  it('source label with label: null on an update is refused, and nothing changes', async () => {
    const created = (await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() })).body.data;
    const res = await put(created.documentId, { label: null, source: 'label' });
    expect(res.status).toBe(400);
    expect(res.body.error.name).toBe('ValidationError');
    const read = await request().get(`${MEALS}/${created.documentId}`).set(as(member.token));
    expect(read.body.data).toMatchObject({ source: 'label', estimateExact: true });
  });

  it('label: null on an entry that never had a label leaves its source alone', async () => {
    const created = (await request().post(MEALS).set(as(member.token)).send({ data: labelMeal({ source: 'photo', label: null, calories: 400 }) })).body.data;
    expect((await put(created.documentId, { label: null })).body.data.source).toBe('photo');
  });
});

describe('meal photos stay private', () => {
  it('the meal-photo type has no Content API routes: it answers like a type that does not exist', async () => {
    const answers = async (base: string) => {
      const out: number[] = [];
      for (const path of [base, `${base}/anything`]) {
        out.push((await request().get(path).set(as(member.token))).status);
        out.push((await request().get(path)).status);
        out.push((await request().post(path).set(as(member.token)).send({ data: {} })).status);
        out.push((await request().put(path).set(as(member.token)).send({ data: {} })).status);
        out.push((await request().delete(path).set(as(member.token))).status);
      }
      return out;
    };
    const photo = await answers('/api/meal-photos');
    expect(photo).toEqual(await answers('/api/no-such-type'));
    // No route: never 2xx, and never 401/403 (which would mean a route exists behind auth)
    expect(photo.every((status) => status === 404 || status === 405)).toBe(true);
  });

  it('the thumbnail column is private: Content API sanitising drops it', async () => {
    const model = getStrapi().getModel(PHOTO_UID);
    expect((model.attributes.data as { private?: boolean }).private).toBe(true);
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const row = await addPhoto(member, created.body.data.documentId);
    const sanitized = await getStrapi().contentAPI.sanitize.output(row, model, { auth: undefined } as never);
    expect(sanitized).not.toHaveProperty('data');
    expect(JSON.stringify(sanitized)).not.toContain(SECRET_PIXELS);
  });

  it('the type is hidden from the admin content manager, and so from its MCP tools', () => {
    const model = getStrapi().getModel(PHOTO_UID) as { pluginOptions?: Record<string, { visible?: boolean }> };
    expect(model.pluginOptions?.['content-manager']?.visible).toBe(false);
    expect(model.pluginOptions?.['content-type-builder']?.visible).toBe(false);
    // The content manager derives its MCP tools from exactly this list (register-content-manager-mcp-tools)
    const displayed = (
      getStrapi().plugin('content-manager').service('content-types') as { findDisplayedContentTypes(): Array<{ uid: string }> }
    ).findDisplayedContentTypes();
    expect(displayed.map((ct) => ct.uid)).toContain(MEAL_UID);
    expect(displayed.map((ct) => ct.uid)).not.toContain(PHOTO_UID);
  });

  it('a meal-entry read or pull never carries thumbnail data, even with populate=*', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    await addPhoto(member, created.body.data.documentId);
    const responses = await Promise.all([
      request().get(MEALS).set(as(member.token)),
      request().get(`${MEALS}?populate=*`).set(as(member.token)),
      request().get(`${MEALS}/${created.body.data.documentId}?populate=*`).set(as(member.token)),
      request().get(`${MEALS}?sort[0]=updatedAt:asc&sort[1]=documentId:asc&pagination[start]=0&pagination[limit]=200`).set(as(member.token)),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.text).not.toContain(SECRET_PIXELS);
    }
  });
});

describe('a meal photo goes with its meal', () => {
  it('a tombstone deletes the photo and clears hasPhoto', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const id = created.body.data.documentId as string;
    await addPhoto(member, id);
    await getStrapi().db.query(MEAL_UID).update({ where: { documentId: id }, data: { hasPhoto: true } });
    expect(await photoRows(id)).toBe(1);

    const res = await request().put(`${MEALS}/${id}`).set(as(member.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect(res.status).toBe(200);
    expect(res.body.data.hasPhoto).toBe(false);
    expect(await photoRows(id)).toBe(0);
  });

  it('a delete (the admin, or any Document Service delete) deletes the photo', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const id = created.body.data.documentId as string;
    await addPhoto(member, id);
    await getStrapi().documents(MEAL_UID).delete({ documentId: id });
    expect(await photoRows(id)).toBe(0);
  });

  it("another user's tombstone attempt changes nothing and keeps the photo", async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const id = created.body.data.documentId as string;
    await addPhoto(member, id);
    const res = await request().put(`${MEALS}/${id}`).set(as(other.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect([403, 404]).toContain(res.status);
    expect(await photoRows(id)).toBe(1);
  });

  it('an ordinary edit keeps the photo', async () => {
    const created = await request().post(MEALS).set(as(member.token)).send({ data: labelMeal() });
    const id = created.body.data.documentId as string;
    await addPhoto(member, id);
    await request().put(`${MEALS}/${id}`).set(as(member.token)).send({ data: { description: 'Protein bar, chocolate' } });
    expect(await photoRows(id)).toBe(1);
  });
});
