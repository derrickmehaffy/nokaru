/**
 * Food memory through the API (docs/contracts/food-memory.md §8, synthetic foods only): a new meal's
 * model-made rows take the user's own numbers (typed, photo and the connector), the sources and their
 * order, the window, other users and tombstones ignored; a "Fix this" re-estimate marks the rows it
 * changed; who sets each item field (§4); the connector's grant gates (§6).
 */
import { randomUUID } from 'node:crypto';

import type { Estimator } from '../../src/services/estimator';
import type { PhotoEstimateResult, PhotoEstimator } from '../../src/services/estimator/photo';
import type { PhotoEstimate } from '../../src/shared/schemas';
import { solidJpeg } from '../helpers/images';
import { BOTH, callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as } from '../helpers/users';

const MEAL = 'api::meal-entry.meal-entry';
const FOOD = 'api::my-food.my-food';
const SAVED = 'api::saved-meal.saved-meal';
const MEALS = '/api/meal-entries';
const DAY = 24 * 60 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);

/** What the model answers next: a yogurt bowl, as the model guesses it. */
let modelItems = [{ name: 'Greek yogurt', portion: '200 g', calories: 150, proteinG: 9, quantity: 200, unit: 'g' as const }];
let photoAnswer: PhotoEstimate;

beforeAll(async () => {
  await setupStrapi();
  const text: Estimator = { async estimate() { return { status: 'done', items: structuredClone(modelItems), usage: { inputTokens: 1, outputTokens: 1 } }; } };
  const photo: PhotoEstimator = { async estimate(): Promise<PhotoEstimateResult> { return { status: 'ok', estimate: structuredClone(photoAnswer), usage: { inputTokens: 1, outputTokens: 1 } }; } };
  getStrapi().service('api::estimator.estimator').use(text);
  getStrapi().service('api::estimator.estimator').usePhoto(photo);
});
afterAll(async () => {
  await teardownStrapi();
});

const item = (name: string, portion: string, calories: number, proteinG: number, over: Record<string, unknown> = {}) => ({ name, portion, calories, proteinG, ...over });
/** A past meal of the user's, written as the app stores it. */
const pastMeal = async (u: McpUser, items: unknown[], over: Record<string, unknown> = {}) =>
  q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), eatenAt: new Date(Date.now() - 2 * DAY).toISOString(), localDate: new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10), slot: 'lunch', description: 'Earlier', items, calories: 1, proteinG: 1, source: 'ai', ...over } }) as Promise<{ id: number; documentId: string }>;
const setUpdatedAt = async (uid: string, id: number, at: Date) => {
  const table = getStrapi().db.metadata.get(uid).tableName;
  await getStrapi().db.connection(table).where({ id }).update({ updated_at: at });
};
const logTyped = (u: McpUser, description = 'Greek yogurt') =>
  request().post(MEALS).set(as(u.token)).send({ data: { clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'breakfast', description, calories: null, source: 'ai' } });
/** `n` newer filler entries for `u`. Not `createMany`: it doesn't set the owner relation, so the rows
 * would never count toward this user's cap. */
const fillerMeals = async (u: McpUser, n: number) => {
  const one = () => q(MEAL).create({ data: { owner: u.id, clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'snack', description: 'x', items: [item('Water', '1 cup', 0, 0)], calories: 0, proteinG: 0, source: 'manual' } });
  for (let i = 0; i < n; i += 50) await Promise.all(Array.from({ length: Math.min(50, n - i) }, one));
  expect(await q(MEAL).count({ where: { owner: { id: u.id } } })).toBeGreaterThanOrEqual(n);
};
const HAND_YOGURT = item('Greek yogurt', '150 g', 120, 15, { quantity: 150, unit: 'g', fixed: 'hand' });

beforeEach(() => {
  modelItems = [{ name: 'Greek yogurt', portion: '200 g', calories: 150, proteinG: 9, quantity: 200, unit: 'g' }];
});

describe('a new meal uses the user’s own numbers (§1, §5)', () => {
  it('a typed meal: the hand-fixed numbers, scaled per unit, with a note of the model’s own', async () => {
    const u = await seedUser('Yara Yogurt');
    const past = await pastMeal(u, [HAND_YOGURT]);
    const res = await logTyped(u);
    expect(res.status).toBe(201);
    const row = res.body.data.items[0];
    expect(row).toMatchObject({ calories: 160, proteinG: 20, memory: { from: 'edit', estimate: { calories: 150, proteinG: 9 } } });
    expect(row.memory.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.data).toMatchObject({ calories: 160, proteinG: 20 });
    // Only from, date and the model's numbers: nothing of the earlier meal's text
    expect(Object.keys(row.memory).sort()).toEqual(['date', 'estimate', 'from']);
    expect(JSON.stringify(res.body)).not.toContain('Earlier');
    expect(past).toBeTruthy();
  });

  it('a photo meal preview and its offline save use them too', async () => {
    const u = await seedUser('Pia Photo');
    await pastMeal(u, [HAND_YOGURT]);
    photoAnswer = { kind: 'meal', items: [item('Greek yogurt', '300 g', 210, 12, { quantity: 300, unit: 'g' })], calories: 210, proteinG: 12, confidence: 'high', notes: null } as unknown as PhotoEstimate;
    const preview = await request().post('/api/estimate/photo').set(as(u.token)).field('mode', 'meal').attach('image', await solidJpeg(64, 64), 'p.jpg');
    expect(preview.status).toBe(200);
    expect(preview.body.data.items[0]).toMatchObject({ calories: 240, proteinG: 30, memory: { from: 'edit' } });
    // Offline: saved without numbers, estimated at the save
    const save = await request()
      .post('/api/meal-entries/photo')
      .set(as(u.token))
      .field('mode', 'meal')
      .field('data', JSON.stringify({ clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Yogurt', calories: null, source: 'photo' }))
      .attach('image', await solidJpeg(64, 64), 'p.jpg');
    expect(save.status).toBe(201);
    const stored = (await q(MEAL).findOne({ where: { documentId: save.body.data.documentId } })) as { items: Array<Record<string, unknown>> };
    expect(stored.items[0]).toMatchObject({ calories: 240, proteinG: 30, memory: { from: 'edit' } });
  });

  it('the strongest source wins, the newest within one; other users, tombstones, old rows and memory rows are no source', async () => {
    const u = await seedUser('Sol Sources');
    const other = await seedUser('Otto Other');
    await pastMeal(other, [item('Greek yogurt', '100 g', 999, 99, { quantity: 100, unit: 'g', fixed: 'hand' })]);
    await pastMeal(u, [item('Greek yogurt', '100 g', 888, 88, { quantity: 100, unit: 'g', fixed: 'hand' })], { deletedAt: new Date().toISOString() });
    const old = await pastMeal(u, [item('Greek yogurt', '100 g', 777, 77, { quantity: 100, unit: 'g', fixed: 'hand' })]);
    await setUpdatedAt(MEAL, old.id, new Date(Date.now() - 181 * DAY));
    await pastMeal(u, [item('Greek yogurt', '100 g', 555, 55, { quantity: 100, unit: 'g', memory: { from: 'edit', date: '2026-01-01', estimate: { calories: 1, proteinG: 1 } } })]);
    // None of those count: the model's numbers stand
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ calories: 150, proteinG: 9 });
    expect((await logTyped(u)).body.data.items[0].memory).toBeUndefined();

    // A label row beats a "Fix this" row; a hand edit beats both; My foods beat everything
    await pastMeal(u, [item('Greek yogurt', '100 g', 60, 6, { quantity: 100, unit: 'g', corrected: true })]);
    expect((await logTyped(u)).body.data.items[0].memory.from).toBe('fix');
    await pastMeal(u, [item('Greek yogurt', '100 g', 70, 7, { quantity: 100, unit: 'g', fixed: 'label' })]);
    expect((await logTyped(u)).body.data.items[0].memory.from).toBe('label');
    await pastMeal(u, [item('Greek yogurt', '100 g', 80, 8, { quantity: 100, unit: 'g', fixed: 'hand' })]);
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ calories: 160, proteinG: 16, memory: { from: 'edit' } });
    await q(FOOD).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Greek yogurt', servingSize: '200 g', kcalPerServing: 130, proteinPerServing: 20, source: 'manual' } });
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ calories: 130, proteinG: 20, memory: { from: 'food' } });
  });

  it('a usual’s fixed item is a source; a leftover isn’t', async () => {
    const u = await seedUser('Una Usual');
    await q(SAVED).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Left', items: [item('Greek yogurt', '100 g', 11, 1, { quantity: 100, unit: 'g', fixed: 'hand' })], calories: 11, proteinG: 1, kind: 'leftover', expiresAt: new Date(Date.now() + DAY).toISOString() } });
    expect((await logTyped(u)).body.data.items[0].memory).toBeUndefined();
    await q(SAVED).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Bowl', items: [item('Greek yogurt', '100 g', 90, 9, { quantity: 100, unit: 'g', fixed: 'hand' })], calories: 90, proteinG: 9, kind: 'usual' } });
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ calories: 180, proteinG: 18, memory: { from: 'usual' } });
  });
});

describe('"Fix this" and who sets each field (§4)', () => {
  it('a correction re-estimate marks only the rows it changed, and doesn’t apply the memory', async () => {
    const u = await seedUser('Fia Fix');
    await pastMeal(u, [HAND_YOGURT]);
    modelItems = [item('Toast', '2 slices', 160, 6), item('Jam', '1 tbsp', 50, 0)] as never;
    const created = await logTyped(u, 'Toast and jam');
    const id = created.body.data.documentId;
    modelItems = [item('Toast', '2 slices', 220, 8), item('Jam', '1 tbsp', 50, 0), item('Greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g' })] as never;
    const fixed = await request().put(`${MEALS}/${id}`).set(as(u.token)).send({ data: { correction: 'Thicker slices, and a yogurt' } });
    expect(fixed.status).toBe(200);
    const rows = fixed.body.data.items as Array<Record<string, unknown>>;
    expect(rows.map((r) => [r.name, r.corrected ?? null])).toEqual([['Toast', true], ['Jam', null], ['Greek yogurt', null]]);
    // The re-estimate is the model's: no remembered numbers put back over it
    expect(rows[2]).toMatchObject({ calories: 150, proteinG: 9 });
    expect(rows[2].memory).toBeUndefined();
  });

  it('a request never sets corrected; memory is kept only as stored; a changed or new one is dropped; a bad one is 400', async () => {
    const u = await seedUser('Cleo Client');
    await pastMeal(u, [HAND_YOGURT]);
    const created = await logTyped(u);
    const id = created.body.data.documentId;
    const stored = created.body.data.items[0];
    const put = (items: unknown[]) => request().put(`${MEALS}/${id}`).set(as(u.token)).send({ data: { items } });
    // An echo keeps the note; corrected sent is never stored
    const echo = await put([{ ...stored, corrected: true }]);
    expect(echo.body.data.items[0].memory).toEqual(stored.memory);
    expect(echo.body.data.items[0].corrected).toBeUndefined();
    // A changed note is dropped
    const changed = await put([{ ...stored, memory: { ...stored.memory, from: 'food' } }]);
    expect(changed.body.data.items[0].memory).toBeUndefined();
    // A malformed one is refused
    expect((await put([{ ...stored, memory: { from: 'food', date: 'x', estimate: { calories: 1, proteinG: 1 }, extra: 1 } }])).status).toBe(400);
    // A create can't set corrected either
    const fresh = await request().post(MEALS).set(as(u.token)).send({ data: { clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Typed', calories: 50, proteinG: 2, items: [item('Apple', '1 piece', 50, 2, { corrected: true })], source: 'manual' } });
    expect(fresh.status).toBe(201);
    expect(fresh.body.data.items[0].corrected).toBeUndefined();
  });

  it('a hand edit drops the note and is fixed by hand; "Use estimate" clears it, declines, and is not a hand fix', async () => {
    const u = await seedUser('Hugo Hand');
    await pastMeal(u, [HAND_YOGURT]);
    const a = await logTyped(u);
    const edited = await request().put(`${MEALS}/${a.body.data.documentId}`).set(as(u.token)).send({ data: { items: [{ ...a.body.data.items[0], calories: 170 }] } });
    expect(edited.body.data.items[0]).toMatchObject({ calories: 170, fixed: 'hand' });
    expect(edited.body.data.items[0].memory).toBeUndefined();

    const b = await logTyped(u);
    const row = b.body.data.items[0];
    const declined = await request()
      .put(`${MEALS}/${b.body.data.documentId}`)
      .set(as(u.token))
      .send({ data: { items: [{ ...row, calories: row.memory.estimate.calories, proteinG: row.memory.estimate.proteinG, memoryDeclined: true }] } });
    expect(declined.status).toBe(200);
    const after = declined.body.data.items[0];
    expect(after).toMatchObject({ calories: 150, proteinG: 9, memoryDeclined: true });
    expect(after.memory).toBeUndefined();
    expect(after.fixed).toBeUndefined();
  });
});

describe('the connector (§6)', () => {
  it('log_meal uses them and says which rows; My foods only with foods at read, and no hint otherwise', async () => {
    const u = await seedUser('Cora Connector');
    await q(FOOD).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Greek yogurt', servingSize: '200 g', kcalPerServing: 130, proteinPerServing: 20, source: 'manual' } });
    const mealsOnly = (await issueGrant(u, { meals: 'write' }, BOTH)).raw;
    const noFoods = okOf(await callTool(mealsOnly, 'log_meal', { clientId: randomUUID(), text: 'Greek yogurt' }));
    expect(noFoods).toMatchObject({ calories: 150, proteinG: 9 });
    expect(noFoods.yourNumbers).toBeUndefined();
    const withFoods = (await issueGrant(u, { meals: 'write', foods: 'read' }, BOTH)).raw;
    const used = okOf(await callTool(withFoods, 'log_meal', { clientId: randomUUID(), text: 'Greek yogurt' }));
    expect(used).toMatchObject({ calories: 130, proteinG: 20, yourNumbers: [{ item: 1, from: 'food' }] });
    // With a hand edit too, a meals-only grant uses that one
    await pastMeal(u, [HAND_YOGURT]);
    const hand = okOf(await callTool(mealsOnly, 'log_meal', { clientId: randomUUID(), text: 'Greek yogurt' }));
    expect(hand).toMatchObject({ calories: 160, proteinG: 20, yourNumbers: [{ item: 1, from: 'edit' }] });
  });

  it('update_meal on a one-item meal fixes it by hand, and its undo restores the item; a two-item meal keeps its items', async () => {
    const u = await seedUser('Ivo Item');
    const raw = (await issueGrant(u, { meals: 'write' }, BOTH)).raw;
    const one = await pastMeal(u, [item('Banana', '1 piece', 100, 1, { quantity: 1, unit: 'piece' })], { localDate: today(), eatenAt: new Date().toISOString() });
    okOf(await callTool(raw, 'update_meal', { documentId: one.documentId, calories: 120 }));
    const row = (await q(MEAL).findOne({ where: { id: one.id } })) as { items: Array<Record<string, unknown>> };
    expect(row.items[0]).toMatchObject({ calories: 120, proteinG: 1, fixed: 'hand' });
    const [change] = (await request().get('/api/me/claude-changes').set(as(u.token))).body.changes.filter((c: { documentId: string }) => c.documentId === one.documentId);
    expect((await request().post(`/api/me/claude-changes/${change.id}/undo`).set(as(u.token))).status).toBe(200);
    const undone = (await q(MEAL).findOne({ where: { id: one.id } })) as { items: Array<Record<string, unknown>> };
    expect(undone.items[0]).toMatchObject({ calories: 100 });
    expect(undone.items[0].fixed).toBeUndefined();

    const two = await pastMeal(u, [item('Banana', '1 piece', 100, 1), item('Milk', '1 cup', 100, 8)], { localDate: today(), eatenAt: new Date().toISOString() });
    okOf(await callTool(raw, 'update_meal', { documentId: two.documentId, calories: 250 }));
    const kept = (await q(MEAL).findOne({ where: { id: two.id } })) as { items: Array<Record<string, unknown>> };
    expect(kept.items.map((i) => i.fixed ?? null)).toEqual([null, null]);
  });
});

describe('the note’s date (QA 2 via QA 3 on #877)', () => {
  it('is the source’s day in the owner’s zone: an evening fix west of UTC keeps its own day', async () => {
    const u = await seedUser('Chi Chicago', 'America/Chicago');
    const meal = await pastMeal(u, [HAND_YOGURT]);
    // 8:52 PM in Chicago on Dec 9 is 02:52 on Dec 10 in UTC
    await setUpdatedAt(MEAL, meal.id, new Date('2026-12-10T02:52:00Z'));
    expect((await logTyped(u)).body.data.items[0].memory).toMatchObject({ from: 'edit', date: '2026-12-09' });
  });
});

describe('the PM’s decisions on #857', () => {
  it('row identity: reordered rows drop their corrected and memory (same index and name key only)', async () => {
    const u = await seedUser('Rho Reorder');
    await pastMeal(u, [HAND_YOGURT]);
    modelItems = [item('Greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g' }), item('Toast', '2 slices', 160, 6)] as never;
    const created = await logTyped(u, 'Yogurt and toast');
    const id = created.body.data.documentId;
    await q(MEAL).update({ where: { documentId: id }, data: { items: [created.body.data.items[0], { ...created.body.data.items[1], corrected: true }] } });
    const stored = ((await q(MEAL).findOne({ where: { documentId: id } })) as { items: Array<Record<string, unknown>> }).items;
    const swapped = await request().put(`${MEALS}/${id}`).set(as(u.token)).send({ data: { items: [stored[1], stored[0]] } });
    expect(swapped.status).toBe(200);
    expect(swapped.body.data.items.map((i: Record<string, unknown>) => [i.name, i.memory ?? null, i.corrected ?? null])).toEqual([
      ['Toast', null, null],
      ['Greek yogurt', null, null],
    ]);
  });

  it('row identity holds even when two reordered rows have the same numbers', async () => {
    const u = await seedUser('Tia Twins');
    const note = { from: 'edit', date: today(), estimate: { calories: 150, proteinG: 9 } };
    const meal = await pastMeal(u, [item('Greek yogurt', '200 g', 160, 20, { quantity: 200, unit: 'g', memory: note }), item('Skyr', '200 g', 160, 20, { quantity: 200, unit: 'g', corrected: true })], { localDate: today(), eatenAt: new Date().toISOString() });
    const stored = ((await q(MEAL).findOne({ where: { id: meal.id } })) as { items: Array<Record<string, unknown>> }).items;
    const swapped = await request().put(`${MEALS}/${meal.documentId}`).set(as(u.token)).send({ data: { items: [stored[1], stored[0]] } });
    expect(swapped.status).toBe(200);
    expect(swapped.body.data.items.map((i: Record<string, unknown>) => [i.name, i.memory ?? null, i.corrected ?? null])).toEqual([
      ['Skyr', null, null],
      ['Greek yogurt', null, null],
    ]);
  });

  it('an update that leaves out memory keeps the stored note', async () => {
    const u = await seedUser('Kai Keepnote');
    await pastMeal(u, [HAND_YOGURT]);
    const created = await logTyped(u);
    const { memory: _m, ...row } = created.body.data.items[0];
    const res = await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(u.token)).send({ data: { items: [row] } });
    expect(res.body.data.items[0].memory).toEqual(created.body.data.items[0].memory);
  });

  it('memoryDeclined: other numbers are a hand edit; it sticks on a noted row; it’s dropped on a row that never had a note', async () => {
    const u = await seedUser('Dex Declined');
    await pastMeal(u, [HAND_YOGURT]);
    const a = await logTyped(u);
    const other = await request().put(`${MEALS}/${a.body.data.documentId}`).set(as(u.token)).send({ data: { items: [{ ...a.body.data.items[0], calories: 175, memoryDeclined: true }] } });
    expect(other.body.data.items[0]).toMatchObject({ calories: 175, fixed: 'hand', memoryDeclined: true });
    expect(other.body.data.items[0].memory).toBeUndefined();
    // Sticks: a later save that leaves it out keeps it
    const again = await request().put(`${MEALS}/${a.body.data.documentId}`).set(as(u.token)).send({ data: { items: [{ ...other.body.data.items[0], memoryDeclined: undefined }] } });
    expect(again.body.data.items[0].memoryDeclined).toBe(true);
    // A row that never had a note
    const plain = await request().post(MEALS).set(as(u.token)).send({ data: { clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Apple', calories: 50, proteinG: 0, items: [item('Apple', '1 piece', 50, 0)], source: 'manual' } });
    const sent = await request().put(`${MEALS}/${plain.body.data.documentId}`).set(as(u.token)).send({ data: { items: [{ ...plain.body.data.items[0], memoryDeclined: true }] } });
    expect(sent.body.data.items[0].memoryDeclined).toBeUndefined();
  });

  it('the photo save keeps the note its own preview signed, and drops a forged or moved one; the proof is never stored', async () => {
    const u = await seedUser('Fay Forged');
    await pastMeal(u, [HAND_YOGURT]);
    photoAnswer = { kind: 'meal', items: [item('Greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g' })], calories: 150, proteinG: 9, confidence: 'high', notes: null } as unknown as PhotoEstimate;
    const jpeg = await solidJpeg(64, 64);
    const preview = await request().post('/api/estimate/photo').set(as(u.token)).field('mode', 'meal').attach('image', jpeg, 'p.jpg');
    const reviewed = preview.body.data.items[0];
    expect(reviewed.memory.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const save = (items: unknown[], calories = 160, proteinG = 20) =>
      request()
        .post('/api/meal-entries/photo')
        .set(as(u.token))
        .field('mode', 'meal')
        .field('data', JSON.stringify({ clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Yogurt', calories, proteinG, items, source: 'photo' }))
        .attach('image', jpeg, 'p.jpg');
    const stored = async (res: { body: { data: { documentId: string } } }) => ((await q(MEAL).findOne({ where: { documentId: res.body.data.documentId } })) as { items: Array<Record<string, unknown>> }).items[0];
    const kept = await save([reviewed]);
    expect(kept.status).toBe(201);
    const { proof: _p, ...note } = reviewed.memory;
    expect((await stored(kept)).memory).toEqual(note);
    // Forged: any field changed, numbers changed, no proof, or another user's proof
    const other = await seedUser('Oz Otheruser');
    await pastMeal(other, [HAND_YOGURT]);
    const theirs = (await request().post('/api/estimate/photo').set(as(other.token)).field('mode', 'meal').attach('image', jpeg, 'p.jpg')).body.data.items[0];
    for (const [rowItems, kcal] of [
      [[{ ...reviewed, memory: { ...reviewed.memory, from: 'food' } }], 160],
      [[{ ...reviewed, memory: { ...reviewed.memory, estimate: { calories: 99, proteinG: 9 } } }], 160],
      [[{ ...reviewed, calories: 170 }], 170],
      [[{ ...reviewed, memory: note }], 160],
      [[theirs], 160],
    ] as Array<[unknown[], number]>) {
      const res = await save(rowItems, kcal);
      expect(res.status).toBe(201);
      expect((await stored(res)).memory).toBeUndefined();
    }
  });

  it('on an update a proof is ignored and adds no note; a malformed proof is a 400', async () => {
    const u = await seedUser('Pax Proof');
    await pastMeal(u, [HAND_YOGURT]);
    photoAnswer = { kind: 'meal', items: [item('Greek yogurt', '200 g', 150, 9, { quantity: 200, unit: 'g' })], calories: 150, proteinG: 9, confidence: 'high', notes: null } as unknown as PhotoEstimate;
    const signed = (await request().post('/api/estimate/photo').set(as(u.token)).field('mode', 'meal').attach('image', await solidJpeg(64, 64), 'p.jpg')).body.data.items[0];
    const plain = await request().post(MEALS).set(as(u.token)).send({ data: { clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Yogurt', calories: 160, proteinG: 20, items: [item('Greek yogurt', '200 g', 160, 20, { quantity: 200, unit: 'g' })], source: 'manual' } });
    const put = await request().put(`${MEALS}/${plain.body.data.documentId}`).set(as(u.token)).send({ data: { items: [signed] } });
    expect(put.status).toBe(200);
    expect(put.body.data.items[0].memory).toBeUndefined();
    const bad = await request().put(`${MEALS}/${plain.body.data.documentId}`).set(as(u.token)).send({ data: { items: [{ ...signed, memory: { ...signed.memory, proof: 'short' } }] } });
    expect(bad.status).toBe(400);
  });

  it('a JSON create’s forged note is dropped too', async () => {
    const u = await seedUser('Jo Json');
    await pastMeal(u, [HAND_YOGURT]);
    const res = await request().post(MEALS).set(as(u.token)).send({ data: { clientId: randomUUID(), eatenAt: new Date().toISOString(), localDate: today(), slot: 'lunch', description: 'Yogurt', calories: 160, proteinG: 20, items: [item('Greek yogurt', '200 g', 160, 20, { quantity: 200, unit: 'g', memory: { from: 'edit', date: today(), estimate: { calories: 150, proteinG: 9 } } })], source: 'manual' } });
    expect(res.status).toBe(201);
    expect(res.body.data.items[0].memory).toBeUndefined();
  });

  it('turning on the restaurant portion re-estimates with no memory, even with a matching hand-fixed source', async () => {
    const u = await seedUser('Ria Restaurant');
    const created = await logTyped(u);
    await pastMeal(u, [HAND_YOGURT]);
    const res = await request().put(`${MEALS}/${created.body.data.documentId}`).set(as(u.token)).send({ data: { restaurantPortion: true } });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({ calories: 150, proteinG: 9 });
    expect(res.body.data.items[0].memory).toBeUndefined();
  });

  it('update_meal on a one-item memory row drops the note and fixes it by hand', async () => {
    const u = await seedUser('Una Updated');
    await pastMeal(u, [HAND_YOGURT]);
    const created = await logTyped(u);
    const raw = (await issueGrant(u, { meals: 'write' }, BOTH)).raw;
    okOf(await callTool(raw, 'update_meal', { documentId: created.body.data.documentId, calories: 170 }));
    const row = (await q(MEAL).findOne({ where: { documentId: created.body.data.documentId } })) as { items: Array<Record<string, unknown>> };
    expect(row.items[0]).toMatchObject({ calories: 170, fixed: 'hand' });
    expect(row.items[0].memory).toBeUndefined();
  });

  it('the cap counts entries only: My foods take none of the 2,000, so the oldest entry still counts', async () => {
    const u = await seedUser('Cal Countsentries');
    // A My food of another name: under a cap that counted it, the oldest entry below would fall out
    await q(FOOD).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Oat bar', servingSize: '1 bar', kcalPerServing: 180, proteinPerServing: 4, source: 'manual' } });
    const oldest = await pastMeal(u, [HAND_YOGURT]);
    await setUpdatedAt(MEAL, oldest.id, new Date(Date.now() - 100 * DAY));
    await fillerMeals(u, 1999);
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ memory: { from: 'edit' } });
  }, 180_000);

  it('the cap: a My food older than 2,000 newer meal entries still wins (it’s read apart)', async () => {
    const u = await seedUser('Cap Capper');
    const food = (await q(FOOD).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Greek yogurt', servingSize: '200 g', kcalPerServing: 130, proteinPerServing: 20, source: 'manual' } })) as { id: number };
    await setUpdatedAt(FOOD, food.id, new Date(Date.now() - 170 * DAY));
    await fillerMeals(u, 2001);
    expect((await logTyped(u)).body.data.items[0]).toMatchObject({ calories: 130, proteinG: 20, memory: { from: 'food' } });
  }, 180_000);
});

describe('the loader’s gates and sources (mutation gaps)', () => {
  it('loadFoodMemory reads My foods only with foods, usuals only with usuals', async () => {
    const { loadFoodMemory } = await import('../../src/lib/food-memory');
    const u = await seedUser('Gil Gates');
    await q(FOOD).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Oat bar', servingSize: '1 bar', kcalPerServing: 180, proteinPerServing: 4, source: 'manual' } });
    await q(SAVED).create({ data: { owner: u.id, clientId: randomUUID(), name: 'Bowl', items: [item('Greek yogurt', '100 g', 90, 9, { quantity: 100, unit: 'g', fixed: 'hand' })], calories: 90, proteinG: 9, kind: 'usual' } });
    const keys = async (access: { foods: boolean; usuals: boolean }) => [...(await loadFoodMemory(getStrapi(), u.id, access)).keys()].sort();
    expect(await keys({ foods: true, usuals: true })).toEqual(['bar oat', 'greek yogurt']);
    expect(await keys({ foods: false, usuals: true })).toEqual(['greek yogurt']);
    expect(await keys({ foods: true, usuals: false })).toEqual(['bar oat']);
    expect(await keys({ foods: false, usuals: false })).toEqual([]);
  });

  it('a "Fix this" row whose numbers came from the memory is no source', async () => {
    const u = await seedUser('Mo Memoryfix');
    await pastMeal(u, [item('Greek yogurt', '100 g', 555, 55, { quantity: 100, unit: 'g', corrected: true, memory: { from: 'edit', date: '2026-01-01', estimate: { calories: 1, proteinG: 1 } } })]);
    expect((await logTyped(u)).body.data.items[0].memory).toBeUndefined();
  });
});
