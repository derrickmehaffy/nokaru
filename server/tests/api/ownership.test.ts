import { TYPES, freshKey } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});

afterAll(async () => {
  await teardownStrapi();
});

describe.each(TYPES)('$name', ({ name, path, input, update }) => {
  const uid = `api::${name}.${name}`;
  let bRow: { documentId: string };

  beforeAll(async () => {
    const res = await request().post(path).set(as(B.token)).send({ data: input() });
    expect(res.status).toBe(201);
    bRow = res.body.data;
  });

  it("A cannot list B's rows", async () => {
    await request().post(path).set(as(A.token)).send({ data: input() });
    const res = await request().get(path).set(as(A.token));
    expect(res.status).toBe(200);
    const ids = res.body.data.map((r: { documentId: string }) => r.documentId);
    expect(ids).not.toContain(bRow.documentId);
    expect(ids.length).toBeGreaterThan(0);
  });

  it("A cannot GET B's row by documentId (404)", async () => {
    const res = await request().get(`${path}/${bRow.documentId}`).set(as(A.token));
    expect(res.status).toBe(404);
  });

  it("A cannot PUT B's row (404/403)", async () => {
    const res = await request().put(`${path}/${bRow.documentId}`).set(as(A.token)).send({ data: update });
    expect([403, 404]).toContain(res.status);
    const row = await getStrapi().documents(uid as never).findOne({ documentId: bRow.documentId });
    for (const [k, v] of Object.entries(update)) expect((row as Record<string, unknown>)[k]).not.toEqual(v);
  });

  it('B can GET and PUT its own row', async () => {
    expect((await request().get(`${path}/${bRow.documentId}`).set(as(B.token))).status).toBe(200);
    const res = await request().put(`${path}/${bRow.documentId}`).set(as(B.token)).send({ data: update });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject(update);
  });

  it('ignores client-supplied owner', async () => {
    const created = await request()
      .post(path)
      .set(as(A.token))
      .send({ data: { ...input(), ...freshKey(name), owner: B.documentId } });
    expect(created.status).toBe(201);
    const ownerOf = async (documentId: string) =>
      ((await getStrapi().documents(uid as never).findOne({ documentId, populate: ["owner"] } as never)) as unknown as {
        owner: { documentId: string };
      }).owner.documentId;
    expect(await ownerOf(created.body.data.documentId)).toBe(A.documentId);

    const moved = await request()
      .put(`${path}/${created.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { ...update, owner: B.documentId } });
    expect(moved.status).toBe(200);
    expect(await ownerOf(created.body.data.documentId)).toBe(A.documentId);
  });

  it('owner is never in the response', async () => {
    const res = await request().get(`${path}/${bRow.documentId}`).set(as(B.token)).query({ populate: '*' });
    expect(res.body.data?.owner).toBeUndefined();
  });

  it('DELETE is not allowed', async () => {
    const res = await request().delete(`${path}/${bRow.documentId}`).set(as(B.token));
    expect(res.status).toBe(403);
  });
});
