/** Workout slot outcomes and "something hurt" (docs/contracts/gym.md, v1.3.0, additive). */
import fs from 'node:fs';
import path from 'node:path';

import { SESSION_FIELDS, sessionSummary } from '../../src/mcp-tools/workouts';
import { MAX_SLOTS, WorkoutSession } from '../../src/shared/schemas';
import { TYPES } from '../helpers/fixtures';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const session = TYPES.find((t) => t.name === 'workout-session')!;
const PATH = session.path;

/** Fictional, and distinctive so a leak is easy to find. */
const NOTE = 'left knee twinge, marigold-38';

const slots = [
  { exerciseId: 'goblet-squat', order: 1, outcome: 'done' },
  { exerciseId: 'db-row', order: 3, outcome: 'done_later' },
  { exerciseId: 'leg-curl', order: null, outcome: 'skipped', reason: 'equipment_busy' },
  { exerciseId: 'db-bench', order: 2, outcome: 'swapped', reason: 'pain' },
];
const hurt = { answer: 'yes', area: 'knee', note: NOTE };

let A: { token: string };
let B: { token: string };

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
});
afterAll(async () => {
  await teardownStrapi();
});

const create = (data: Record<string, unknown> = {}, token = A.token) => request().post(PATH).set(as(token)).send({ data: { ...session.input(), ...data } });
const put = (id: string, data: Record<string, unknown>, token = A.token) => request().put(`${PATH}/${id}`).set(as(token)).send({ data });

describe('stored, returned and pulled', () => {
  it('1. create and read back both; a pull carries them; a done_later slot keeps its real order', async () => {
    const res = await create({ slots, somethingHurt: { ...hurt, note: `  ${NOTE}  ` } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ slots, somethingHurt: hurt });
    const read = await request().get(`${PATH}/${res.body.data.documentId}`).set(as(A.token));
    expect(read.body.data).toMatchObject({ slots, somethingHurt: hurt });
    const pull = await request().get(PATH).set(as(A.token)).query({ 'pagination[pageSize]': 200 });
    expect(pull.body.data.find((s: { documentId: string }) => s.documentId === res.body.data.documentId)).toMatchObject({ slots, somethingHurt: hurt });
    expect(WorkoutSession.parse(read.body.data).slots?.[1]).toMatchObject({ outcome: 'done_later', order: 3 });
  });

  it('2. a PUT without them keeps them; one with them replaces them whole; null clears them', async () => {
    const { documentId } = (await create({ slots, somethingHurt: hurt })).body.data;
    expect((await put(documentId, { notes: 'Edited', sets: [] })).body.data).toMatchObject({ notes: 'Edited', slots, somethingHurt: hurt });
    const replaced = await put(documentId, { slots: [{ exerciseId: 'goblet-squat', order: 1, outcome: 'done' }], somethingHurt: { answer: 'none' } });
    expect(replaced.body.data).toMatchObject({ slots: [{ exerciseId: 'goblet-squat', order: 1, outcome: 'done' }], somethingHurt: { answer: 'none' } });
    const cleared = await put(documentId, { slots: null, somethingHurt: null });
    expect(cleared.body.data).toMatchObject({ slots: null, somethingHurt: null });
  });

  it('3. a session as 1.2.x sends it (without them) reads back null, and the shared schema parses it', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ slots: null, somethingHurt: null });
    const parsed = WorkoutSession.parse(res.body.data);
    expect(parsed.slots ?? null).toBeNull();
    // A 1.2.x PUT of the fields it knows keeps the new ones
    const withBoth = (await create({ slots, somethingHurt: hurt })).body.data;
    const { slots: _s, somethingHurt: _h, documentId, updatedAt: _u, deletedAt: _d, createdAt: _c, id: _id, clientId: _cl, ...known } = withBoth;
    expect((await put(documentId, known)).body.data).toMatchObject({ slots, somethingHurt: hurt });
  });

  it('a PUT without slots keeps stored added entries; an older app’s PUT of the fields it knows does too (1.9)', async () => {
    const { documentId } = (await create({ slots: [{ exerciseId: 'goblet-squat', order: 1, outcome: 'done' }] })).body.data;
    // Stored as a 1.9 app would send it, once the catalogue has the lift
    const withAdded = [{ exerciseId: 'goblet-squat', order: 1, outcome: 'done' }, { exerciseId: 'test-hinge-lift', order: 2, outcome: 'done', added: true }];
    await getStrapi().db.query('api::workout-session.workout-session').update({ where: { documentId }, data: { slots: withAdded } });
    expect((await put(documentId, { notes: 'Edited' })).body.data).toMatchObject({ notes: 'Edited', slots: withAdded });
    const read = await request().get(`${PATH}/${documentId}`).set(as(A.token));
    expect(read.body.data.slots).toEqual(withAdded);
  });

  it('an added lift from the catalogue is stored and reads back, done or skipped (1.9, gym.md "Added lifts in slots")', async () => {
    const added = [
      { exerciseId: 'goblet-squat', order: 1, outcome: 'done' },
      { exerciseId: 'barbell-deadlift', order: 2, outcome: 'done', added: true },
      { exerciseId: 'pullup', order: null, outcome: 'skipped', reason: 'energy', added: true },
    ];
    const res = await create({ slots: added });
    expect(res.status).toBe(201);
    expect(res.body.data.slots).toMatchObject(added);
    const read = await request().get(`${PATH}/${res.body.data.documentId}`).set(as(A.token));
    expect(WorkoutSession.parse(read.body.data).slots).toMatchObject(added);
  });

  it('5. another user’s session is 404, and they never see the fields', async () => {
    const { documentId } = (await create({ slots, somethingHurt: hurt })).body.data;
    expect((await request().get(`${PATH}/${documentId}`).set(as(B.token))).status).toBe(404);
    expect((await put(documentId, { somethingHurt: null }, B.token)).status).toBe(404);
  });
});

describe('4. refused (400), nothing stored', () => {
  const at = (path: string) => (body: { error?: { details?: { issues?: Array<{ path: unknown[] }> } } }) =>
    (body.error?.details?.issues ?? []).some((i) => i.path.join('.').startsWith(path));
  const slot = (over: Record<string, unknown>) => ({ exerciseId: 'goblet-squat', order: 1, outcome: 'done', ...over });

  it.each([
    ['an unknown outcome', { slots: [slot({ outcome: 'half' })] }, 'slots.0.outcome'],
    ['skipped without a reason', { slots: [slot({ outcome: 'skipped' })] }, 'slots.0.reason'],
    ['swapped without a reason', { slots: [slot({ outcome: 'swapped', reason: null })] }, 'slots.0.reason'],
    ['a skip reason that is only a swap reason', { slots: [slot({ outcome: 'skipped', reason: 'preference' })] }, 'slots.0.reason'],
    ['a swap reason that is only a skip reason', { slots: [slot({ outcome: 'swapped', reason: 'energy' })] }, 'slots.0.reason'],
    ['a reason on done', { slots: [slot({ reason: 'time' })] }, 'slots.0.reason'],
    ['a reason on done_later', { slots: [slot({ outcome: 'done_later', reason: 'time' })] }, 'slots.0.reason'],
    ['a duplicate exerciseId', { slots: [slot({}), slot({ order: 2 })] }, 'slots.1.exerciseId'],
    ['a duplicate order', { slots: [slot({}), slot({ exerciseId: 'db-row' })] }, 'slots.1.order'],
    ['order 0', { slots: [slot({ order: 0 })] }, 'slots.0.order'],
    ['done without an order', { slots: [slot({ order: null })] }, 'slots.0.order'],
    ['done_later without an order', { slots: [slot({ outcome: 'done_later', order: undefined })] }, 'slots.0.order'],
    ['swapped without an order', { slots: [slot({ outcome: 'swapped', reason: 'pain', order: null })] }, 'slots.0.order'],
    ['skipped with an order', { slots: [slot({ outcome: 'skipped', reason: 'time', order: 2 })] }, 'slots.0.order'],
    ['a note that is blank after trimming', { somethingHurt: { answer: 'yes', note: '   ' } }, 'somethingHurt.note'],
    [`${MAX_SLOTS + 1} slots`, { slots: Array.from({ length: MAX_SLOTS + 1 }, (_, i) => slot({ exerciseId: `ex-${i}`, outcome: 'skipped', reason: 'time', order: null })) }, 'slots'],
    // 1.9, gym.md "Added lifts in `slots`": the catalogue is empty until Research's content lands, so every added id is refused here
    ['an added slot outside the catalogue', { slots: [slot({}), slot({ exerciseId: 'not-a-lift', order: 2, added: true })] }, 'slots.1.exerciseId'],
    ['an added slot with a plan slot id', { slots: [slot({ exerciseId: 'leg-press', added: true })] }, 'slots.0.exerciseId'],
    ['an added slot done later', { slots: [slot({ exerciseId: 'not-a-lift', outcome: 'done_later', added: true })] }, 'slots.0.outcome'],
    ['added that isn’t a boolean', { slots: [slot({ added: 'yes' })] }, 'slots.0.added'],
    ['an unknown answer', { somethingHurt: { answer: 'maybe' } }, 'somethingHurt.answer'],
    ['an unknown area', { somethingHurt: { answer: 'yes', area: 'elbow' } }, 'somethingHurt.area'],
    ['an area with none', { somethingHurt: { answer: 'none', area: 'knee' } }, 'somethingHurt.area'],
    ['a note with none', { somethingHurt: { answer: 'none', note: NOTE } }, 'somethingHurt.note'],
    ['a note over 100', { somethingHurt: { answer: 'yes', note: 'x'.repeat(101) } }, 'somethingHurt.note'],
  ])('%s', async (_name, data, path) => {
    const created = await create(data);
    expect(created.status).toBe(400);
    expect(at(path)(created.body)).toBe(true);
    const { documentId } = (await create()).body.data;
    const updated = await put(documentId, data);
    expect(updated.status).toBe(400);
    const row = await getStrapi().db.query('api::workout-session.workout-session').findOne({ where: { documentId } });
    expect(row).toMatchObject({ slots: null, somethingHurt: null });
  });
});

describe('unknown keys inside slots and somethingHurt are stripped, not refused (as for 1.2.x)', () => {
  it('stored without them', async () => {
    const res = await create({
      slots: [{ exerciseId: 'goblet-squat', order: 1, outcome: 'done', rpe: 8, freeText: 'nope' }],
      somethingHurt: { answer: 'yes', area: 'back', severity: 7 },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.slots).toEqual([{ exerciseId: 'goblet-squat', order: 1, outcome: 'done' }]);
    expect(res.body.data.somethingHurt).toEqual({ answer: 'yes', area: 'back' });
  });
});

describe('6. the note never appears in logs or in a 400 body', () => {
  it('on success, and on refusals', async () => {
    const log = getStrapi().log as unknown as Record<string, (...a: unknown[]) => unknown>;
    const spies = ['error', 'warn', 'info', 'http', 'verbose', 'debug'].filter((l) => typeof log[l] === 'function').map((l) => jest.spyOn(log, l as never));
    try {
      const ok = await create({ somethingHurt: hurt });
      const refusals = [
        await create({ somethingHurt: { answer: 'none', note: NOTE } }),
        await create({ somethingHurt: { answer: 'yes', note: `${NOTE}${'x'.repeat(100)}` } }),
        await put(ok.body.data.documentId, { somethingHurt: { answer: 'yes', area: 'elbow', note: NOTE } }),
      ];
      expect(refusals.map((r) => r.status)).toEqual([400, 400, 400]);
      for (const r of refusals) expect(JSON.stringify(r.body)).not.toContain('marigold-38');
      expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain('marigold-38');
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});

describe('not on the Claude connector (until the owner decides on M7)', () => {
  it('no connector tool or reader names either field (every session read uses SESSION_FIELDS)', () => {
    const dir = path.join(__dirname, '..', '..', 'src', 'mcp-tools');
    const sources = [...fs.readdirSync(dir).map((f) => path.join(dir, f)), path.join(__dirname, '..', '..', 'src', 'lib', 'owned.ts')];
    for (const file of sources) {
      const text = fs.readFileSync(file, 'utf8').replace(/\/\*\*[\s\S]*?\*\//g, '');
      expect({ file, hits: text.match(/\bslots\b|somethingHurt/g) ?? [] }).toEqual({ file, hits: [] });
    }
    // No inline session field list left: nutrition's today summary reuses SESSION_FIELDS
    expect(fs.readFileSync(path.join(dir, 'nutrition.ts'), 'utf8')).toMatch(/fields: SESSION_FIELDS/);
  });

  it('the connector reads neither field, and its summary drops them', () => {
    expect(SESSION_FIELDS).not.toContain('slots');
    expect(SESSION_FIELDS).not.toContain('somethingHurt');
    const summary = sessionSummary({ localDate: '2026-11-29', sequenceNo: 1, planWeek: 1, sets: [], cardio: [], notes: null, slots, somethingHurt: hurt });
    expect(JSON.stringify(summary)).not.toMatch(/somethingHurt|marigold|done_later/);
  });
});
