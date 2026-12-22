/**
 * Setup notes on a gym (docs/contracts/gym.md "Setup notes"): the `setupNotes` field and its rules,
 * `get_gym`'s answer, `set_setup_note`, and its change with undo.
 */
import { EXERCISE_LIBRARY } from '../../src/shared/gym/library';
import { SETUP_NOTES_MAX, SetupNotes } from '../../src/shared/schemas';
import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';
import { callTool, errorOf, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { offWrite } from '../../src/lib/mcp-tool-areas';

const GYM = 'api::gym.gym';
const CHANGE = 'api::mcp-change.mcp-change';
const gymCase = TYPES.find((t) => t.name === 'gym')!;
const GYM_WRITE = { gym: 'write' };

beforeAll(async () => {
  await setupStrapi();
  getStrapi().config.set('plugin::end-users-mcp.rateLimit', { perMinute: 100_000, perDay: 100_000 });
});
afterAll(async () => {
  await teardownStrapi();
});

const makeGym = async (u: McpUser, data: Record<string, unknown> = {}) => {
  const res = await request().post(gymCase.path).set(as(u.token)).send({ data: { ...gymCase.input(), isDefault: true, ...data } });
  expect(res.status).toBe(201);
  return res.body.data as { documentId: string; setupNotes: unknown };
};
const putGym = (u: McpUser, id: string, data: Record<string, unknown>) => request().put(`${gymCase.path}/${id}`).set(as(u.token)).send({ data });
const changes = (u: McpUser, query = '?include=setup_notes') => request().get(`/api/me/claude-changes${query}`).set(as(u.token));

describe('the shared schema', () => {
  it('keys are a closed set of lift ids; notes are trimmed, one line, 1–80 characters; at most 150', () => {
    expect(SetupNotes.parse({ 'leg-press': '  Seat 4 · pin 7  ', 'goblet-squat': 'Use the 20s' })).toEqual({ 'leg-press': 'Seat 4 · pin 7', 'goblet-squat': 'Use the 20s' });
    for (const bad of [{ 'not-a-lift': 'x' }, { 'leg-press': '' }, { 'leg-press': '   ' }, { 'leg-press': 'x'.repeat(81) }, { 'leg-press': 'a\nb' }, { 'leg-press': 'a b' }, { 'leg-press': 'a\rb' }]) {
      expect(SetupNotes.safeParse(bad).success).toBe(false);
    }
    expect(SetupNotes.safeParse({ 'leg-press': 'x'.repeat(80) }).success).toBe(true);
    // `__proto__` is dropped, never stored (and never reaches a prototype)
    const proto = SetupNotes.parse(JSON.parse('{"__proto__": "x", "leg-press": "Seat 4"}'));
    expect(Object.keys(proto)).toEqual(['leg-press']);
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
    expect(SETUP_NOTES_MAX).toBe(150);
  });
});

describe('the gyms field', () => {
  it('stored and returned; a PUT without it keeps it; null clears it; a bad map is 400 and changes nothing', async () => {
    const u = await seedUser('Notes Nell');
    const gym = await makeGym(u, { setupNotes: { 'leg-press': 'Seat 4' } });
    expect(gym.setupNotes).toEqual({ 'leg-press': 'Seat 4' });
    expect((await putGym(u, gym.documentId, { name: 'Uptown Gym' })).status).toBe(200);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
    const bad = await putGym(u, gym.documentId, { setupNotes: { 'leg-press': 'one\ntwo' } });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain('one');
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
    expect((await putGym(u, gym.documentId, { setupNotes: null })).status).toBe(200);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toBeNull();
  });

  it('an older app (1.9.4 and before) syncs the whole gym without setupNotes: the notes stay as they are', async () => {
    const u = await seedUser('Notes Ollie');
    const gym = await makeGym(u, { setupNotes: { 'leg-press': 'Seat 4', 'goblet-squat': 'Use the 20s' } });
    // Its outbox replays every field it knows (the fixture's, with plates), never setupNotes
    const { clientId: _c, ...older } = gymCase.input();
    const res = await putGym(u, gym.documentId, { ...older, name: 'Downtown Gym (renamed)', plates: { unit: 'lb', available: [45, 25], machines: {} } });
    expect(res.status).toBe(200);
    const row = await q(GYM).findOne({ where: { documentId: gym.documentId } });
    expect(row).toMatchObject({ name: 'Downtown Gym (renamed)', setupNotes: { 'leg-press': 'Seat 4', 'goblet-squat': 'Use the 20s' } });
    // And its create (a new gym) simply has none
    expect((await makeGym(u, { isDefault: false })).setupNotes ?? null).toBeNull();
  });
});

describe('the connector', () => {
  it('get_gym answers the default gym’s notes (an invalid stored map reads as {})', async () => {
    const u = await seedUser('Notes Gus');
    const gym = await makeGym(u, { setupNotes: { 'leg-press': 'Seat 4 · pin 7' } });
    const { raw } = await issueGrant(u, { gym: 'read' });
    expect(okOf(await callTool(raw, 'get_gym', {})).gym.setupNotes).toEqual({ 'leg-press': 'Seat 4 · pin 7' });
    await q(GYM).update({ where: { documentId: gym.documentId }, data: { setupNotes: { 'leg-press': 'a\nb' } } });
    expect(okOf(await callTool(raw, 'get_gym', {})).gym.setupNotes).toEqual({});
  });

  it('set_setup_note: sets, answers unchanged for the same note, clears; a change row holds ids and the notes before and after', async () => {
    const u = await seedUser('Notes Ida');
    const gym = await makeGym(u, { setupNotes: { 'goblet-squat': 'Use the 20s' } });
    const { raw, grantId } = await issueGrant(u, GYM_WRITE);
    expect(okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: ' Seat 4 ' }))).toEqual({ exerciseId: 'leg-press', note: 'Seat 4', status: 'updated' });
    expect(okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: 'Seat 4' }))).toEqual({ exerciseId: 'leg-press', note: 'Seat 4', status: 'unchanged' });
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'goblet-squat': 'Use the 20s', 'leg-press': 'Seat 4' });
    expect(okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'goblet-squat', note: null }))).toMatchObject({ note: null, status: 'updated' });
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
    const rows = await q(CHANGE).findMany({ where: { grantId }, orderBy: { id: 'asc' } });
    expect(rows.map((r: { tool: string; type: string; entryDocumentId: string; snapshot: unknown }) => [r.tool, r.type, r.entryDocumentId, r.snapshot])).toEqual([
      ['set_setup_note', 'setup_note', gym.documentId, { exerciseId: 'leg-press', before: null, written: 'Seat 4' }],
      ['set_setup_note', 'setup_note', gym.documentId, { exerciseId: 'goblet-squat', before: 'Use the 20s', written: null }],
    ]);
  });

  it.each([
    ['a lift outside the library', { exerciseId: 'my-own-machine', note: 'x' }, /library/],
    ['__proto__', { exerciseId: '__proto__', note: 'x' }, /library/],
    ['a note over 80', { exerciseId: 'leg-press', note: 'x'.repeat(81) }, /80/],
    ['two lines', { exerciseId: 'leg-press', note: 'a\nb' }, /plain line/],
  ])('set_setup_note refuses %s and writes nothing', async (_n, args, said) => {
    const u = await seedUser(`Notes bad ${_n}`);
    const gym = await makeGym(u);
    const { raw } = await issueGrant(u, GYM_WRITE);
    expect(errorOf(await callTool(raw, 'set_setup_note', args))).toMatch(said);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes ?? null).toBeNull();
    expect(await q(CHANGE).count({ where: { owner: { id: u.id } } })).toBe(0);
  });

  it('no default gym: a tool error; gym at read: area_off', async () => {
    const u = await seedUser('Notes Jo');
    const { raw } = await issueGrant(u, GYM_WRITE);
    expect(errorOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: 'x' }))).toMatch(/default gym/);
    const read = (await issueGrant(u, { gym: 'read' })).raw;
    expect(errorOf(await callTool(read, 'set_setup_note', { exerciseId: 'leg-press', note: 'x' }))).toBe(offWrite('gym'));
  });

  it('Changes by Claude: listed only with include=setup_notes (ids, never the text); undo restores the note before; an app edit since makes it changed_since', async () => {
    const u = await seedUser('Notes Kit');
    const gym = await makeGym(u, { setupNotes: { 'leg-press': 'Seat 3' } });
    const { raw } = await issueGrant(u, GYM_WRITE);
    okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: 'Seat 5' }));
    expect((await changes(u, '')).body.changes).toEqual([]);
    const listed = (await changes(u)).body;
    expect(listed.changes).toEqual([expect.objectContaining({ type: 'setup_note', tool: 'set_setup_note', documentId: gym.documentId, undoable: true, setupNote: { exerciseId: 'leg-press' } })]);
    expect(JSON.stringify(listed)).not.toMatch(/Seat/);
    const undone = await request().post(`/api/me/claude-changes/${listed.changes[0].id}/undo`).set(as(u.token)).send({});
    expect(undone.status).toBe(200);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 3' });

    // Claude sets it again, then the app edits that lift's note: the undo is refused, nothing restored
    okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: 'Seat 6' }));
    expect((await putGym(u, gym.documentId, { setupNotes: { 'leg-press': 'Seat 7' } })).status).toBe(200);
    const item = (await changes(u)).body.changes[0];
    expect(item).toMatchObject({ undoable: false });
    const refused = await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(u.token)).send({});
    expect(refused.status).toBe(409);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 7' });
  });

  it('a note Claude added to a lift with none: undo removes the key', async () => {
    const u = await seedUser('Notes Lou');
    const gym = await makeGym(u);
    const { raw } = await issueGrant(u, GYM_WRITE);
    okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: 'Seat 2' }));
    const item = (await changes(u)).body.changes[0];
    expect((await request().post(`/api/me/claude-changes/${item.id}/undo`).set(as(u.token)).send({})).status).toBe(200);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toBeNull();
  });

  // #1132 (QA 3's mutants on #1007)
  it('S1: a padded note is stored trimmed (app and connector); an all-spaces note is refused and writes nothing', async () => {
    const u = await seedUser('Notes Pad');
    const gym = await makeGym(u);
    expect((await putGym(u, gym.documentId, { setupNotes: { 'leg-press': '  Seat 4  ' } })).status).toBe(200);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
    const { raw } = await issueGrant(u, GYM_WRITE);
    expect(errorOf(await callTool(raw, 'set_setup_note', { exerciseId: 'goblet-squat', note: '    ' }))).toMatch(/plain line/);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
  });

  it('S5/W3: the 150-note cap can’t be reached today: fewer lift ids exist than the cap (a guard: grow past it and test the cap)', () => {
    // Keys are a closed set of lift ids, so a map can never hold more notes than there are ids. If the
    // library grows past the cap, this fails: then add the 151-note PUT (400) and set_setup_note tests.
    const ids = new Set([
      ...(EXERCISE_LIBRARY.exercises as ReadonlyArray<{ id: string; swaps?: ReadonlyArray<{ id: string }> }>).flatMap((e) => [e.id, ...(e.swaps ?? []).map((x) => x.id)]),
      ...(EXERCISE_LIBRARY.catalog as ReadonlyArray<{ id: string }>).map((c) => c.id),
    ]);
    expect(ids.size).toBeLessThanOrEqual(SETUP_NOTES_MAX);
  });

  it('W4: clearing the only note stores null, not {}', async () => {
    const u = await seedUser('Notes Last');
    const gym = await makeGym(u, { setupNotes: { 'leg-press': 'Seat 4' } });
    const { raw } = await issueGrant(u, GYM_WRITE);
    expect(okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note: null }))).toMatchObject({ status: 'updated' });
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toBeNull();
  });

  it('C1: Undo of an older change is changed_since once a newer change on the lift wrote the same note', async () => {
    const u = await seedUser('Notes Twice');
    const gym = await makeGym(u);
    const { raw, grantId } = await issueGrant(u, GYM_WRITE);
    for (const note of ['Seat 4', 'Seat 5', 'Seat 4']) okOf(await callTool(raw, 'set_setup_note', { exerciseId: 'leg-press', note }));
    const [first] = await q(CHANGE).findMany({ where: { grantId }, orderBy: { id: 'asc' } });
    // The stored note is the one the first change wrote, but a newer change on the lift wrote it
    const undo = await request().post(`/api/me/claude-changes/${first.id}/undo`).set(as(u.token));
    expect([undo.status, undo.body.error?.details?.code]).toEqual([409, 'changed_since']);
    expect((await q(GYM).findOne({ where: { documentId: gym.documentId } })).setupNotes).toEqual({ 'leg-press': 'Seat 4' });
  });

  // G1 (get_gym's userText on each note) and L1 (the PUT's gym row lock) stay untested on purpose:
  // a stored note has already passed SetupNotes (no unsafe character, at most 80), so userText can't
  // change it (defence in depth); and the lock is a race a request test can't see.

  it('app-config announces setupNotes: true', async () => {
    expect((await request().get('/api/app-config')).body).toMatchObject({ setupNotes: true });
  });
});
