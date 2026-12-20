/**
 * The weight goal through Claude (docs/contracts/mcp-set-goal.md §5, #1047): the area and its switch,
 * the eating-disorder setting (every refusal the same bytes as `none`), the always-confirmed write
 * on the app's rules, the floor, and "Changes by Claude" with Undo. Synthetic users and figures.
 */
import { randomUUID } from 'node:crypto';

import { GOAL_CONNECTOR, legacyAreas, startingLevels } from '../../src/lib/mcp-areas';
import { goalConnector } from '../helpers/goal-connector';
import { callTool, issueGrant, listTools, okOf, q, seedUser, type McpUser, type RpcAnswer } from '../helpers/mcp';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const PROFILE = 'plugin::end-users.profile';
const CHANGE = 'api::mcp-change.mcp-change';
const AUDIT = 'plugin::end-users-mcp.mcp-audit';
const WEIGHT = 'api::weight-entry.weight-entry';
const SETTING_WORDS = /eating|disorder|hidesomefood|hide some food|eatingDisorderSafe/i;

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  goalConnector(GOAL_CONNECTOR);
  await teardownStrapi();
});
beforeEach(() => goalConnector(true));

// The seed profile (helpers/mcp): 170 cm, goal 50 kg, start 60 kg. 50 kg is below the floor there
const grantOf = async (u: McpUser, areas: Record<string, string> = { goal: 'write' }) => (await issueGrant(u, areas)).raw;
const setGoal = (raw: string, args: Record<string, unknown>) => callTool(raw, 'set_goal', { clientId: randomUUID(), ...args });
const names = async (raw: string) => (await listTools(raw)).map((t) => t.name);
const profileOf = async (u: McpUser) => (await q(PROFILE).findOne({ where: { user: { id: u.id } } })) as Record<string, unknown>;
const patch = (u: McpUser, data: Record<string, unknown>) => request().patch('/api/me/profile').set(as(u.token)).send(data);
const changesOf = (u: McpUser) => q(CHANGE).findMany({ where: { owner: { id: u.id }, type: 'goal' }, orderBy: { id: 'asc' } }) as Promise<Array<{ id: number }>>;
const weighIn = (u: McpUser, daysAgo: number, kg: number) => {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  return q(WEIGHT).create({ data: { owner: u.id, clientId: randomUUID(), localDate: at.toISOString().slice(0, 10), measuredAt: at, weightKg: kg, source: 'manual' } });
};
const bytes = (a: RpcAnswer) => JSON.stringify(a);
const safeSetting = (u: McpUser, on: boolean) => q(PROFILE).update({ where: { user: { id: u.id } }, data: { eatingDisorderSafe: on } });
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The preview's token, after checking nothing was written. */
async function previewOf(u: McpUser, raw: string, args: Record<string, unknown>) {
  const before = await profileOf(u);
  const preview = okOf(await setGoal(raw, args));
  expect(preview.status).toBe('needs_confirmation');
  expect((await profileOf(u)).goal ?? null).toBe(before.goal ?? null);
  return preview as { confirmToken: string; say: string; calorieTarget: number };
}

describe('the area (§1)', () => {
  it('ships off; never in a preset or a legacy grant; none in the starting levels', () => {
    expect(GOAL_CONNECTOR).toBe(false);
    expect(legacyAreas(true).goal).toBeUndefined();
    expect(startingLevels().goal).toBe('none');
  });

  it('switch off: a stored write reads as none, the tool is hidden, and app-config has no flag', async () => {
    goalConnector(false);
    const u = await seedUser('Gil Goaloff');
    expect(await names(await grantOf(u))).not.toContain('set_goal');
    expect((await request().get('/api/app-config')).body).not.toHaveProperty('goalConnector');
    const table = (await request().get('/api/me/connected-apps?include=goal').set(as(u.token))).body.areaTable as Array<{ id: string }>;
    expect(table.map((r) => r.id)).not.toContain('goal');
  });

  it('switch on: app-config says so; the row only with include=goal, a health area at none in presets; hidden at none', async () => {
    const u = await seedUser('Gia Goalon');
    expect((await request().get('/api/app-config')).body.goalConnector).toBe(true);
    const plain = (await request().get('/api/me/connected-apps').set(as(u.token))).body.areaTable as Array<{ id: string }>;
    expect(plain.map((r) => r.id)).not.toContain('goal');
    const asked = (await request().get('/api/me/connected-apps?include=goal').set(as(u.token))).body.areaTable as Array<Record<string, unknown>>;
    expect(asked.find((r) => r.id === 'goal')).toMatchObject({ label: 'Weight goal', highest: 'write', presetHighest: 'none', health: true });
    expect(await names(await grantOf(u, { goal: 'none' }))).not.toContain('set_goal');
    expect(await names(await grantOf(u))).toContain('set_goal');
  });
});

describe('the eating-disorder setting (§2)', () => {
  const noneAnswer = async (args: Record<string, unknown>) => bytes(await callTool(await grantOf(await seedUser(`None ${randomUUID().slice(0, 6)}`), { goal: 'none' }), 'set_goal', args));
  const ID = 'c4d2b3e5-0000-4000-8000-00000000000';

  it('with it on: absent from the list, and every path gives the none bytes; nothing is saved', async () => {
    const u = await seedUser('Eli Edgoal');
    const raw = await grantOf(u);
    await weighIn(u, 0, 61);
    const { confirmToken } = await previewOf(u, raw, { goal: 'maintain' });
    await safeSetting(u, true);
    expect(await names(raw)).not.toContain('set_goal');
    const paths: Array<[string, Record<string, unknown>]> = [
      ['a call', { clientId: `${ID}1`, goal: 'maintain' }],
      ['the confirm', { clientId: `${ID}2`, goal: 'maintain', confirmToken }],
      ['confirm_invalid', { clientId: `${ID}3`, goal: 'maintain', confirmToken: 'x'.repeat(43) }],
      ['confirm_mismatch', { clientId: `${ID}4`, goal: 'lose', goalWeightKg: 58, confirmToken }],
      ['the floor', { clientId: `${ID}5`, goal: 'lose', goalWeightKg: 40 }],
      ['a validation error', { clientId: `${ID}6`, goal: 'maintain', goalWeightKg: 60 }],
    ];
    for (const [name, args] of paths) expect([name, bytes(await callTool(raw, 'set_goal', args))]).toEqual([name, await noneAnswer(args)]);
    expect((await profileOf(u)).goal ?? 'lose').toBe('lose');
    expect(await changesOf(u)).toHaveLength(0);
  });

  it('a changed field (changed_since) is the none answer too, and no description or answer names it', async () => {
    const u = await seedUser('Cara Changedgoal');
    const raw = await grantOf(u);
    const listed = (await listTools(raw)).filter((t) => t.name === 'set_goal');
    expect(JSON.stringify(listed)).not.toMatch(SETTING_WORDS);
    const { confirmToken } = await previewOf(u, raw, { goal: 'lose', goalWeightKg: 58 });
    await patch(u, { goalWeightKg: 57 });
    await safeSetting(u, true);
    const args = { clientId: `${ID}7`, goal: 'lose', goalWeightKg: 58, confirmToken };
    const answer = await callTool(raw, 'set_goal', args);
    expect(bytes(answer)).toBe(await noneAnswer(args));
    expect(JSON.stringify(answer)).not.toMatch(SETTING_WORDS);
    expect(num((await profileOf(u)).goalWeightKg)).toBe(57);
  });
});

describe('set_goal (§3)', () => {
  it('always confirmed: a preview writes nothing; the confirm saves; the same again is "No change" with no token or row', async () => {
    const u = await seedUser('Pia Preview');
    const raw = await grantOf(u);
    await weighIn(u, 0, 61.2);
    const preview = await previewOf(u, raw, { goal: 'maintain' });
    expect(preview.say).toMatch(/keeping your weight steady at 61\.2 kg/);
    expect(preview.say).toMatch(/calorie target goes from [\d,]+ to [\d,]+/);
    const saved = okOf(await setGoal(raw, { goal: 'maintain', confirmToken: preview.confirmToken }));
    expect(saved).toMatchObject({ status: 'saved', goal: 'maintain', goalWeightKg: 61.2 });
    expect(await profileOf(u)).toMatchObject({ goal: 'maintain' });
    expect(num((await profileOf(u)).maintainWeightKg)).toBe(61.2);
    expect((await profileOf(u)).maintainSince).toBeTruthy();
    const again = okOf(await setGoal(raw, { goal: 'maintain' }));
    expect(again).toMatchObject({ status: 'saved', say: 'No change: that’s already the goal.' });
    expect(again).not.toHaveProperty('confirmToken');
    expect(await changesOf(u)).toHaveLength(1);
  });

  it('the token: refused for other arguments, once spent, after a field changed, and after only calorieTarget changed', async () => {
    const u = await seedUser('Tia Tokengoal');
    const raw = await grantOf(u);
    const a = await previewOf(u, raw, { goal: 'lose', goalWeightKg: 58 });
    expect((await setGoal(raw, { goal: 'lose', goalWeightKg: 59, confirmToken: a.confirmToken })).result?.isError).toBe(true);
    expect((await setGoal(raw, { goal: 'lose', goalWeightKg: 58, confirmToken: a.confirmToken })).result?.isError).toBe(true);
    const b = await previewOf(u, raw, { goal: 'lose', goalWeightKg: 58 });
    await patch(u, { calorieTarget: 1800 });
    const changed = await setGoal(raw, { goal: 'lose', goalWeightKg: 58, confirmToken: b.confirmToken });
    expect(changed.result?.isError).toBe(true);
    expect(changed.result.content[0].text).toMatch(/changed/i);
    expect(num((await profileOf(u)).goalWeightKg)).toBe(50);
  });

  it('the manual-target rule: a manual calorieTarget becomes the new mode’s target; auto stays null', async () => {
    const auto = await seedUser('Ada Autotarget');
    const rawA = await grantOf(auto);
    await weighIn(auto, 0, 60);
    const pa = await previewOf(auto, rawA, { goal: 'maintain' });
    okOf(await setGoal(rawA, { goal: 'maintain', confirmToken: pa.confirmToken }));
    expect((await profileOf(auto)).calorieTarget ?? null).toBeNull();
    const manual = await seedUser('Mo Manualtarget');
    await patch(manual, { calorieTarget: 1600 });
    const rawM = await grantOf(manual);
    await weighIn(manual, 0, 60);
    const pm = await previewOf(manual, rawM, { goal: 'maintain' });
    const saved = okOf(await setGoal(rawM, { goal: 'maintain', confirmToken: pm.confirmToken }));
    expect(num((await profileOf(manual)).calorieTarget)).toBe(saved.calorieTarget);
    expect(saved.calorieTarget).not.toBe(1600);
  });

  it('maintain: from the trend, else the latest weigh-in, else refused', async () => {
    const none = await seedUser('Nell Noweighin');
    const refused = await setGoal(await grantOf(none), { goal: 'maintain' });
    expect(refused.result?.isError).toBe(true);
    expect(refused.result.content[0].text).toMatch(/Log a weigh-in first/);
    const one = await seedUser('Oli Oneweighin');
    await weighIn(one, 0, 62.4);
    expect((await previewOf(one, await grantOf(one), { goal: 'maintain' })).say).toMatch(/at 62\.4 kg/);
    const many = await seedUser('Max Manyweighins');
    for (const [d, kg] of [[3, 62], [2, 62], [1, 62], [0, 66]] as const) await weighIn(many, d, kg);
    // The trend lags the last weigh-in (62, 62, 62 seed; then a 10% step toward 66): 62.4
    expect((await previewOf(many, await grantOf(many), { goal: 'maintain' })).say).toMatch(/at 62\.4 kg/);
  });

  it('lose: the default goal weight, goalWeightKg with maintain refused, and the floor', async () => {
    const u = await seedUser('Lou Losefloor');
    const raw = await grantOf(u);
    // The seed goal weight (50 kg at 170 cm) is below the floor, so a left-out weight is refused too
    for (const args of [{ goal: 'lose' }, { goal: 'lose', goalWeightKg: 53 }, { goal: 'maintain', goalWeightKg: 60 }]) {
      const out = await setGoal(raw, args);
      expect(out.result?.isError).toBe(true);
      expect(out.result.content[0].text).not.toMatch(/\d/);
    }
    // Exactly 18.5: 74 kg at 200 cm is allowed
    await patch(u, { heightCm: 200 });
    const ok = await previewOf(u, raw, { goal: 'lose', goalWeightKg: 74 });
    expect(ok.say).toMatch(/goal weight from 50 kg to 74 kg/);
    // No height: refused
    await q(PROFILE).update({ where: { user: { id: u.id } }, data: { heightCm: null } });
    expect((await setGoal(raw, { goal: 'lose', goalWeightKg: 74 })).result?.isError).toBe(true);
  });

  it('the floor again at the confirm: height lowered after the preview, nothing saved', async () => {
    const u = await seedUser('Hal Heightdrop');
    await patch(u, { heightCm: 180 });
    const raw = await grantOf(u);
    const p = await previewOf(u, raw, { goal: 'lose', goalWeightKg: 61 });
    await q(PROFILE).update({ where: { user: { id: u.id } }, data: { heightCm: 190 } });
    const out = await setGoal(raw, { goal: 'lose', goalWeightKg: 61, confirmToken: p.confirmToken });
    expect(out.result?.isError).toBe(true);
    expect(num((await profileOf(u)).goalWeightKg)).toBe(50);
  });

  it('medication mode is allowed, the preview stating the calorie change; the answer needs no targets read', async () => {
    const u = await seedUser('Meg Medmode');
    await patch(u, { medicationMode: true });
    await weighIn(u, 0, 60);
    const raw = await grantOf(u, { goal: 'write', targets: 'none' });
    const p = await previewOf(u, raw, { goal: 'maintain' });
    expect(p.say).toMatch(/calorie target goes from [\d,]+ to [\d,]+/);
    expect(typeof p.calorieTarget).toBe('number');
    expect(okOf(await setGoal(raw, { goal: 'maintain', confirmToken: p.confirmToken }))).toMatchObject({ status: 'saved' });
  });

  it('owner scoping: another user’s grant never changes this profile', async () => {
    const a = await seedUser('Ann Ownergoal');
    const b = await seedUser('Ben Othergoal');
    await weighIn(b, 0, 70);
    const p = await previewOf(b, await grantOf(b), { goal: 'maintain' });
    expect(p.say).toMatch(/at 70 kg/);
    expect((await profileOf(a)).goal ?? 'lose').toBe('lose');
  });
});

describe('changes and Undo (§4)', () => {
  const undo = (u: McpUser, id: number) => request().post(`/api/me/claude-changes/${id}/undo`).set(as(u.token));

  it('one row, listed only with include=goal; Undo restores the five exactly; the audit row holds no value', async () => {
    const u = await seedUser('Uma Undogoal');
    await patch(u, { calorieTarget: 1650 });
    const raw = await grantOf(u);
    await weighIn(u, 0, 63);
    const p = await previewOf(u, raw, { goal: 'maintain' });
    okOf(await setGoal(raw, { goal: 'maintain', confirmToken: p.confirmToken }));
    const [row] = await changesOf(u);
    const plain = (await request().get('/api/me/claude-changes?include=gym').set(as(u.token))).body.changes as Array<{ type: string }>;
    expect(plain.some((c) => c.type === 'goal')).toBe(false);
    const listed = (await request().get('/api/me/claude-changes?include=goal').set(as(u.token))).body.changes as Array<Record<string, unknown>>;
    expect(listed.find((c) => c.type === 'goal')).toMatchObject({ id: row.id, undoable: true });
    expect(JSON.stringify(listed)).not.toMatch(/"63"|63\.0|1650/);
    expect((await undo(u, row.id)).status).toBe(200);
    const back = await profileOf(u);
    expect(back.goal ?? 'lose').toBe('lose');
    expect(num(back.calorieTarget)).toBe(1650);
    expect(num(back.goalWeightKg)).toBe(50);
    expect(back.maintainSince ?? null).toBeNull();
    const audits = await q(AUDIT).findMany({ where: { tool: 'set_goal' } });
    expect(JSON.stringify(audits)).not.toMatch(/maintain|1650|"63"/);
  });

  it('an auto target stays null through Undo; Undo after the app’s own switch is changed_since', async () => {
    const u = await seedUser('Ivo Appswitch');
    const raw = await grantOf(u);
    await weighIn(u, 0, 64);
    const p = await previewOf(u, raw, { goal: 'maintain' });
    okOf(await setGoal(raw, { goal: 'maintain', confirmToken: p.confirmToken }));
    const [row] = await changesOf(u);
    await patch(u, { goal: 'lose', goalWeightKg: 60 });
    const refused = await undo(u, row.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.code).toBe('changed_since');
    expect(num((await profileOf(u)).goalWeightKg)).toBe(60);
    // A second user: straight Undo, auto stays auto
    const v = await seedUser('Val Autoundo');
    const rawV = await grantOf(v);
    await weighIn(v, 0, 64);
    const pv = await previewOf(v, rawV, { goal: 'maintain' });
    okOf(await setGoal(rawV, { goal: 'maintain', confirmToken: pv.confirmToken }));
    const [rowV] = await changesOf(v);
    expect((await undo(v, rowV.id)).status).toBe(200);
    expect((await profileOf(v)).calorieTarget ?? null).toBeNull();
  });
});
