/** The import step (#955): payloads, the overlap rule, and sending in batches with resumable stops. Synthetic data. */
import { ApiError } from '@/api/client';
import type { Api } from '@/data/sync';

import { LIBRARY_EXERCISES } from '../../library';
import type { ImportSession } from '../group';
import { IMPORT_BATCH, effortOfRpe, overlapsNokaru, sendImport, toPayload, type ImportPayload } from '../send';

const main = LIBRARY_EXERCISES.find((e) => e.isMain)!;
const swap = LIBRARY_EXERCISES.find((e) => !e.isMain && e.slot !== main.slot)!;

const session = (over: Partial<ImportSession> = {}): ImportSession => ({
  clientId: 'c0000000-0000-4000-8000-000000000001',
  localDate: '2025-03-04',
  startedAt: '2025-03-04T18:02:00.000-06:00',
  endedAt: '2025-03-04T19:07:00.000-06:00',
  title: 'Leg day',
  source: 'strong',
  lifts: [
    { name: 'A', sets: [{ warmup: true, tag: null, weight: 20, unit: 'kg', reps: 12, rpe: 6 }, { warmup: false, tag: null, weight: 27.9, unit: 'kg', reps: 10, rpe: 9.5 }] },
    { name: 'B', sets: [{ warmup: false, tag: 'drop', weight: 18.2, unit: 'kg', reps: 12, rpe: null }] },
    { name: 'C', sets: [{ warmup: false, tag: null, weight: 5, unit: 'kg', reps: 5, rpe: null }] },
  ],
  ...over,
});

it('RPE to three words', () => {
  expect([effortOfRpe(10), effortOfRpe(9.5), effortOfRpe(9), effortOfRpe(8), effortOfRpe(7.5), effortOfRpe(null)]).toEqual(['hard', 'hard', 'ok', 'ok', 'easy', null]);
});

it('a payload: placeholders, done sets, a swap saved under its slot, skipped names left out, no effort on a warm-up', () => {
  const p = toPayload(session(), (n) => (n === 'A' ? main.id : n === 'B' ? swap.id : 'skip'))!;
  expect(p).toMatchObject({ sequenceNo: 1, planWeek: 1, gymId: null, cardio: [], notes: null, importedFrom: 'strong' });
  expect(p.sets.map((s) => [s.exerciseId, s.swapId, s.setIndex, s.warmup, s.done, s.effort ?? null, s.tag ?? null])).toEqual([
    [main.id, null, 0, true, true, null, null],
    [main.id, null, 1, false, true, 'hard', null],
    [swap.slot, swap.id, 0, false, true, null, 'drop'],
  ]);
});

it('nothing left to import is null', () => {
  expect(toPayload(session(), () => null)).toBeNull();
});

it('the overlap rule: within 10 minutes of a Nokaru session', () => {
  const t = Date.parse('2025-03-04T18:02:00.000-06:00');
  expect(overlapsNokaru('2025-03-04T18:02:00.000-06:00', [t + 9 * 60_000])).toBe(true);
  expect(overlapsNokaru('2025-03-04T18:02:00.000-06:00', [t + 10 * 60_000])).toBe(false);
});

const payloads = (n: number): ImportPayload[] => Array.from({ length: n }, (_, i) => ({ ...toPayload(session(), () => main.id)!, clientId: `c${i}` }));

it('sends in batches of 100, counting created, restored and exists', async () => {
  const calls: number[] = [];
  const api = (async (_p: string, init?: RequestInit) => {
    const { sessions } = JSON.parse(init!.body as string) as { sessions: ImportPayload[] };
    calls.push(sessions.length);
    return { results: sessions.map((s, i) => ({ clientId: s.clientId, status: i === 0 ? 'exists' : i === 1 ? 'restored' : 'created', documentId: 'd' })) };
  }) as Api;
  const progress: number[] = [];
  const out = await sendImport(api, payloads(IMPORT_BATCH + 5), { onProgress: (d) => progress.push(d) });
  expect(calls).toEqual([100, 5]);
  expect(progress).toEqual([100, 105]);
  expect(out).toEqual({ created: 103, exists: 2, sent: 105, stop: null });
});

it('stops at a refusal, with the session index across batches and the daily cap\'s wait', async () => {
  let n = 0;
  const failing = (e: ApiError) =>
    (async (_p: string, init?: RequestInit) => {
      if (n++ === 1) throw e;
      const { sessions } = JSON.parse(init!.body as string) as { sessions: ImportPayload[] };
      return { results: sessions.map((s) => ({ clientId: s.clientId, status: 'created', documentId: 'd' })) };
    }) as Api;
  const invalid = new ApiError('invalid', { status: 400, body: { error: { details: { code: 'invalid_import', index: 7 } } } });
  expect(await sendImport(failing(invalid), payloads(150))).toEqual({ created: 100, exists: 0, sent: 100, stop: { kind: 'invalid', index: 107 } });
  n = 0;
  const cap = new ApiError('server', { status: 429, body: { error: { details: { code: 'import_daily_limit', retryAfter: 3600 } } } });
  expect((await sendImport(failing(cap), payloads(150))).stop).toEqual({ kind: 'daily_limit', retryAfterS: 3600 });
  n = 0;
  expect((await sendImport(failing(new ApiError('offline')), payloads(150))).stop).toEqual({ kind: 'offline' });
});

it('cancel is checked between batches', async () => {
  let sent = 0;
  const api = (async (_p: string, init?: RequestInit) => {
    const { sessions } = JSON.parse(init!.body as string) as { sessions: ImportPayload[] };
    sent += sessions.length;
    return { results: [] };
  }) as Api;
  const out = await sendImport(api, payloads(250), { cancelled: () => sent >= 100 });
  expect(sent).toBe(100);
  expect(out.stop).toEqual({ kind: 'cancelled' });
});
