import { MeResponse, Profile } from '../../src/shared/schemas';
import { as, createUser } from '../helpers/users';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

/** The fictional sample user's profile. */
const profileInput = {
  heightCm: 191,
  birthDate: '1968-11-23',
  sex: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 67.997,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: 150,
  stepsTarget: 8000,
  units: 'imperial',
  timezone: 'America/Chicago',
  theme: 'dark',
  favoriteRecipes: [],
};

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it("Pending user: GET /api/me → role 'Pending', profile null", async () => {
  const { token, documentId, email } = await createUser({ role: 'Pending' });
  const res = await request().get('/api/me').set(as(token));
  expect(res.status).toBe(200);
  expect(MeResponse.parse(res.body)).toEqual({
    user: { documentId, name: 'Sam Sample', email },
    role: 'Pending',
    profile: null,
  });
});

it('GET /api/me without a token → 403 (Public role); with a bad token → 401', async () => {
  expect((await request().get('/api/me')).status).toBe(403);
  expect((await request().get('/api/me').set(as('not-a-real-token.sig'))).status).toBe(401);
});

it('Member: PUT /api/me/profile with a valid ProfileInput → 200 and GET /api/me returns it', async () => {
  const { token } = await createUser({ role: 'Member' });

  const put = await request().put('/api/me/profile').set(as(token)).send(profileInput);
  expect(put.status).toBe(200);
  const saved = Profile.parse(put.body);
  expect(saved).toMatchObject(profileInput);

  const me = await request().get('/api/me').set(as(token));
  expect(me.status).toBe(200);
  const body = MeResponse.parse(me.body);
  expect(body.role).toBe('Member');
  expect(body.profile).toEqual(saved);
  expect(body.profile?.startWeightKg).toBe(67.997);
});

it('PUT accepts the body wrapped in { data } too', async () => {
  const { token } = await createUser({ role: 'Member' });
  const put = await request().put('/api/me/profile').set(as(token)).send({ data: { ...profileInput, theme: 'light' } });
  expect(put.status).toBe(200);
  expect(put.body.theme).toBe('light');
});

it('PUT with invalid body → 400 with zod issues', async () => {
  const { token } = await createUser({ role: 'Member' });
  const res = await request()
    .put('/api/me/profile')
    .set(as(token))
    .send({ ...profileInput, goalWeightKg: 0, timezone: 'Nowhere/Nope' });
  expect(res.status).toBe(400);
  expect(res.body.error.name).toBe('ValidationError');
  const paths = res.body.error.details.issues.map((i: { path: string[] }) => i.path.join('.'));
  expect(paths).toEqual(expect.arrayContaining(['goalWeightKg', 'timezone']));
});

it('Pending user PUT /api/me/profile → 403', async () => {
  const { token } = await createUser({ role: 'Pending' });
  const res = await request().put('/api/me/profile').set(as(token)).send(profileInput);
  expect(res.status).toBe(403);
});

it("one user's profile is not another's", async () => {
  const a = await createUser({ role: 'Member' });
  const b = await createUser({ role: 'Member' });
  await request().put('/api/me/profile').set(as(a.token)).send({ ...profileInput, heightCm: 190 });
  const me = await request().get('/api/me').set(as(b.token));
  expect(me.body.profile).toBeNull();
});

describe('formulaBasis (the profile field that was `sex`)', () => {
  const put = (token: string, body: Record<string, unknown>) => request().put('/api/me/profile').set(as(token)).send({ data: body });
  const { sex: _sex, ...withoutSex } = profileInput;

  it("stores 'average' and answers formulaBasis, plus the deprecated sex mirror", async () => {
    const { token } = await createUser({ role: 'Member' });
    const res = await put(token, { ...withoutSex, formulaBasis: 'average' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ formulaBasis: 'average', sex: 'average' });
    const me = await request().get('/api/me').set(as(token));
    expect(me.body.profile).toMatchObject({ formulaBasis: 'average', sex: 'average' });
    expect(MeResponse.safeParse(me.body).success).toBe(true);
  });

  it('the deprecated `sex` on write is still accepted, as formulaBasis (one release)', async () => {
    const { token } = await createUser({ role: 'Member' });
    const res = await put(token, { ...withoutSex, sex: 'female' });
    expect(res.status).toBe(200);
    expect(res.body.formulaBasis).toBe('female');
  });

  it('formulaBasis wins when both are sent', async () => {
    const { token } = await createUser({ role: 'Member' });
    const res = await put(token, { ...withoutSex, sex: 'male', formulaBasis: 'average' });
    expect(res.body.formulaBasis).toBe('average');
  });

  it("the 'average' floor (1,350) applies to a manual calorie target", async () => {
    const { token } = await createUser({ role: 'Member' });
    expect((await put(token, { ...withoutSex, formulaBasis: 'average', calorieTarget: 1349 })).status).toBe(400);
    expect((await put(token, { ...withoutSex, formulaBasis: 'average', calorieTarget: 1350 })).status).toBe(200);
  });

  it('an unknown basis is 400', async () => {
    const { token } = await createUser({ role: 'Member' });
    expect((await put(token, { ...withoutSex, formulaBasis: 'other' })).status).toBe(400);
  });
});

it('medication mode (S-CI3): defaults off, can be set with a start date, and a write without it keeps it', async () => {
  const { token } = await createUser({ role: 'Member' });
  const first = await request().put('/api/me/profile').set(as(token)).send(profileInput);
  expect(first.body).toMatchObject({ medicationMode: false, medicationStartDate: null });
  const on = await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, medicationMode: true, medicationStartDate: '2026-12-01' });
  expect(on.status).toBe(200);
  expect(on.body).toMatchObject({ medicationMode: true, medicationStartDate: '2026-12-01' });
  const again = await request().put('/api/me/profile').set(as(token)).send(profileInput);
  expect(again.body).toMatchObject({ medicationMode: true, medicationStartDate: '2026-12-01' });
  const bad = await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, medicationStartDate: 'soon' });
  expect(bad.status).toBe(400);
});
