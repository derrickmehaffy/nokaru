/** PATCH /api/me/profile: only the fields sent change (docs/contracts/profile.md). */
import { Profile } from '../../src/shared/schemas';
import { as, createUser } from '../helpers/users';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const profileInput = {
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  goalWeightKg: 50,
  startWeightKg: 68,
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

const member = async () => {
  const user = await createUser({ role: 'Member' });
  expect((await request().put('/api/me/profile').set(as(user.token)).send(profileInput)).status).toBe(200);
  return user;
};
const patch = (token: string, body: unknown) => request().patch('/api/me/profile').set(as(token)).send(body as object);
const profileOf = async (token: string) => Profile.parse((await request().get('/api/me').set(as(token))).body.profile);

it('changes only the fields sent; two devices editing different fields both keep their edit', async () => {
  const { token } = await member();
  const phone = await patch(token, { stepsTarget: 9000 });
  expect(phone.status).toBe(200);
  const tablet = await patch(token, { theme: 'light' });
  expect(tablet.status).toBe(200);
  const now = await profileOf(token);
  expect(now).toMatchObject({ ...profileInput, stepsTarget: 9000, theme: 'light' });
  expect(Profile.parse(tablet.body)).toEqual(now);
});

it('takes the body in { data } too, and can set a field to null', async () => {
  const { token } = await member();
  expect((await patch(token, { data: { proteinTargetG: null, calorieTarget: 2100 } })).status).toBe(200);
  expect(await profileOf(token)).toMatchObject({ proteinTargetG: null, calorieTarget: 2100, stepsTarget: 8000 });
});

it('validates each field as PUT does, and refuses unknown keys and the deprecated sex (400)', async () => {
  const { token } = await member();
  for (const body of [{ heightCm: 50 }, { units: 'stones' }, { timezone: 'Mars/Base' }, { stepsTarget: -1 }, { surprise: 1 }, { sex: 'male' }, { favoriteRecipes: 'x' }]) {
    const res = await patch(token, body);
    expect(res.status).toBe(400);
  }
  expect(await profileOf(token)).toMatchObject(profileInput);
});

it('checks the calorie floor against the merged profile (a basis change can make the stored target too low)', async () => {
  const { token } = await member();
  expect((await patch(token, { calorieTarget: 1300 })).status).toBe(400); // average floor is 1350
  expect((await patch(token, { formulaBasis: 'female' })).status).toBe(200);
  expect((await patch(token, { calorieTarget: 1250 })).status).toBe(200); // female floor 1200
  const back = await patch(token, { formulaBasis: 'average' }); // the stored 1250 is under the average floor
  expect(back.status).toBe(400);
  expect(back.body.error.details.issues[0].path).toEqual(['calorieTarget']);
  expect(await profileOf(token)).toMatchObject({ formulaBasis: 'female', calorieTarget: 1250 });
});

it('an empty patch changes nothing and answers the profile', async () => {
  const { token } = await member();
  const before = await profileOf(token);
  const res = await patch(token, {});
  expect(res.status).toBe(200);
  expect(Profile.parse(res.body)).toEqual(before);
});

it('a profile that is not set up yet: 409 profile_not_set_up (use PUT first); Pending is 403', async () => {
  const fresh = await createUser({ role: 'Member' });
  const res = await patch(fresh.token, { theme: 'light' });
  expect(res.status).toBe(409);
  expect(res.body.error.details.code).toBe('profile_not_set_up');
  const pending = await createUser({ role: 'Pending' });
  expect((await patch(pending.token, { theme: 'light' })).status).toBe(403);
});

it('favoriteRecipes: at most 500, on PATCH and PUT alike', async () => {
  const { token } = await member();
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `recipe-${i}`);
  expect((await patch(token, { favoriteRecipes: ids(500) })).status).toBe(200);
  expect((await patch(token, { favoriteRecipes: ids(501) })).status).toBe(400);
  expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, favoriteRecipes: ids(501) })).status).toBe(400);
  expect((await profileOf(token)).favoriteRecipes).toHaveLength(500);
});

describe('hiddenRecipes ("Not for me", REC-04)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `recipe-${i}`);

  it('is [] by default, set by PATCH (duplicates removed), and restored by PATCHing a shorter list', async () => {
    const { token } = await member();
    expect((await profileOf(token)).hiddenRecipes).toEqual([]);
    expect((await patch(token, { hiddenRecipes: ['recipe-1', 'recipe-2', 'recipe-1'] })).status).toBe(200);
    expect((await profileOf(token)).hiddenRecipes).toEqual(['recipe-1', 'recipe-2']);
    expect((await patch(token, { hiddenRecipes: ['recipe-2'] })).status).toBe(200);
    expect((await profileOf(token)).hiddenRecipes).toEqual(['recipe-2']);
  });

  it('at most 500 valid ids, on PATCH and PUT alike', async () => {
    const { token } = await member();
    expect((await patch(token, { hiddenRecipes: ids(500) })).status).toBe(200);
    expect((await patch(token, { hiddenRecipes: ids(501) })).status).toBe(400);
    expect((await patch(token, { hiddenRecipes: 'recipe-1' })).status).toBe(400);
    expect((await patch(token, { hiddenRecipes: ['x'.repeat(65)] })).status).toBe(400); // DocumentId: 1 to 64 characters
    expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, hiddenRecipes: ids(501) })).status).toBe(400);
  });

  it('a PUT that leaves it out keeps it (an older app never wipes the list); a PUT that sends it replaces it', async () => {
    const { token } = await member();
    await patch(token, { hiddenRecipes: ['recipe-7'] });
    expect((await request().put('/api/me/profile').set(as(token)).send(profileInput)).status).toBe(200);
    expect((await profileOf(token)).hiddenRecipes).toEqual(['recipe-7']);
    expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, hiddenRecipes: [] })).status).toBe(200);
    expect((await profileOf(token)).hiddenRecipes).toEqual([]);
  });

  it('is the user’s own: another user’s profile is untouched', async () => {
    const a = await member();
    const b = await member();
    await patch(a.token, { hiddenRecipes: ['recipe-3'] });
    expect((await profileOf(b.token)).hiddenRecipes).toEqual([]);
  });
});

describe('waterGoalMl (the daily water goal, synced across devices)', () => {
  it('is null by default, set and cleared by PATCH, bounded to 500–6000', async () => {
    const { token } = await member();
    expect((await profileOf(token)).waterGoalMl).toBeNull();
    expect((await patch(token, { waterGoalMl: 2500 })).status).toBe(200);
    expect((await profileOf(token)).waterGoalMl).toBe(2500);
    for (const bad of [499, 6001, 1500.5, '2000']) expect((await patch(token, { waterGoalMl: bad })).status).toBe(400);
    expect((await profileOf(token)).waterGoalMl).toBe(2500);
    expect((await patch(token, { waterGoalMl: null })).status).toBe(200);
    expect((await profileOf(token)).waterGoalMl).toBeNull();
  });

  it('a PUT that leaves it out keeps it (a 1.3.0 app never clears it); a PUT that sends it sets it', async () => {
    const { token } = await member();
    await patch(token, { waterGoalMl: 3000 });
    expect((await request().put('/api/me/profile').set(as(token)).send(profileInput)).status).toBe(200);
    expect((await profileOf(token)).waterGoalMl).toBe(3000);
    expect((await request().put('/api/me/profile').set(as(token)).send({ ...profileInput, waterGoalMl: 1800 })).status).toBe(200);
    expect((await profileOf(token)).waterGoalMl).toBe(1800);
  });
});
