/**
 * Test helpers for live gym logging (not a suite: it lives outside __tests__). A draft as the gym day
 * starts it, with its warm-up rows as the screen syncs them, and an in-memory server that follows
 * the contract's rules for the app's four endpoints (mcp-live-gym.md §2–§3).
 */
import { ApiError } from '@/api/client';
import { LiveCommandResult, LiveSnapshot, PRESETS, type LiveCommand } from '@nokaru/shared';

import { createDraft, type GymDraft } from '../draft';
import type { GymRow } from '@/features/gyms/schema';
import type { SlotId } from '../library';
import { syncWarmups } from '../warmupSync';
import type { LiveApi } from './api';
import { stampLiveKeys } from './snapshot';

export const T0 = Date.parse('2026-12-02T18:00:00.000Z');
export const SESSION = 'c0000000-0000-4000-8000-000000000001';
export const OTHER_SESSION = 'c0000000-0000-4000-8000-000000000002';
export const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const NO_LAST_USED: Record<SlotId, string | null> = {
  'leg-press': null,
  'chest-press': null,
  'seated-row': null,
  'lat-pulldown': null,
  'seated-leg-curl': null,
  'shoulder-press': null,
};

export const bigBox = (): GymRow => ({ clientId: 'g-big', equipment: PRESETS['big-box'] }) as unknown as GymRow;

/** Session 4 (plan week 2: two working sets a lift) at the big-box gym, every lift at `weight` lb (leg press 100), warm-ups synced (auto), keys stamped. */
export function liveDraft(o: { weight?: Partial<Record<SlotId, string>>; clientId?: string } = {}): GymDraft {
  const d = createDraft({ clientId: o.clientId ?? SESSION, sequenceNo: 4, localDate: '2026-12-02', now: T0, gym: bigBox(), lastUsed: NO_LAST_USED, last: {} });
  const weights: Record<string, string> = { 'leg-press': '100', 'chest-press': '50', 'seated-row': '60', 'lat-pulldown': '70', 'seated-leg-curl': '40', 'shoulder-press': '30', ...o.weight };
  const exercises = { ...d.exercises };
  for (const slot of Object.keys(exercises) as SlotId[]) exercises[slot] = { ...exercises[slot], weightText: weights[slot] ?? '' };
  // As published once: every row has its live key (snapshot.ts stampLiveKeys)
  return stampLiveKeys(syncWarmups({ ...d, exercises }, { mode: 'auto' }));
}

/** A set_done command as the server stores it. */
export function setDone(n: number, ref: { exerciseId: string; setIndex: number }, o: Partial<LiveCommand> = {}): LiveCommand {
  return { clientId: uuid(n), sessionClientId: SESSION, kind: 'set_done', expectedSet: ref, reps: 8, weight: 100, unit: 'lb', undoes: null, at: new Date(T0 + 10 * 60_000).toISOString(), ...o };
}
export function doLaterCmd(n: number, o: Partial<LiveCommand> = {}): LiveCommand {
  return { clientId: uuid(n), sessionClientId: SESSION, kind: 'do_later', expectedSet: null, reps: null, weight: null, unit: null, undoes: null, at: new Date(T0 + 10 * 60_000).toISOString(), ...o };
}
export function undoCmd(n: number, undoes: string, o: Partial<LiveCommand> = {}): LiveCommand {
  return { clientId: uuid(n), sessionClientId: SESSION, kind: 'undo', expectedSet: null, reps: null, weight: null, unit: null, undoes, at: new Date(T0 + 10 * 60_000).toISOString(), ...o };
}

const base = (n: number, kind: LiveCommand['kind']) => ({
  clientId: uuid(n),
  sessionClientId: SESSION,
  kind,
  expectedSet: null,
  reps: null,
  weight: null,
  unit: null,
  undoes: null,
  at: new Date(T0 + 10 * 60_000).toISOString(),
});
/** skip_lift for the lift the snapshot named current (mcp-voice-control.md §5). */
export function skipCmd(n: number, expectedExercise: string, o: Partial<LiveCommand> = {}): LiveCommand {
  return { ...base(n, 'skip_lift'), expectedExercise, ...o } as LiveCommand;
}
/** set_weight for the current lift (§6). */
export function setWeightCmd(n: number, expectedExercise: string, weight: number, unit: 'lb' | 'kg' = 'lb', o: Partial<LiveCommand> = {}): LiveCommand {
  return { ...base(n, 'set_weight'), expectedExercise, weight, unit, ...o } as LiveCommand;
}
/** add_lift of a catalogue lift (§7). */
export function addLiftCmd(n: number, addExercise: string, o: Partial<LiveCommand> = {}): LiveCommand {
  return { ...base(n, 'add_lift'), addExercise, ...o } as LiveCommand;
}
/** finish (§4). */
export function finishCmd(n: number, o: Partial<LiveCommand> = {}): LiveCommand {
  return { ...base(n, 'finish'), ...o } as LiveCommand;
}

interface StoredCommand {
  command: unknown;
  sessionClientId: string;
  clientId: string;
  status: 'pending' | 'applied' | 'refused';
  refusal: string | null;
}

/** An in-memory server for the four endpoints, as the contract says they answer. */
export function createFakeLiveServer() {
  const s = {
    offline: false,
    voice: true,
    snapshot: null as LiveSnapshot | null,
    commands: [] as StoredCommand[],
    calls: [] as { method: string; path: string; body?: unknown }[],
    /** The next request fails with this (then it clears). */
    failNext: null as ApiError | null,
    /** While set, the pending GET waits for it (a slow poll). */
    pendingHold: null as Promise<void> | null,
  };
  const gate = (method: string, path: string, body?: unknown) => {
    s.calls.push({ method, path, body });
    if (s.offline) throw new ApiError('offline');
    if (s.failNext) {
      const e = s.failNext;
      s.failNext = null;
      throw e;
    }
  };
  const conflict = (code: string) => new ApiError('conflict', { status: 409, body: { error: { details: { code } } } });
  const api: LiveApi = {
    async put(snapshot) {
      gate('PUT', '/api/me/live-session', snapshot);
      const parsed = LiveSnapshot.parse(snapshot);
      const held = s.snapshot;
      if (held && held.sessionClientId === parsed.sessionClientId) {
        if (parsed.version < held.version) throw conflict('stale_snapshot');
      } else if (held && Date.parse(parsed.openedAt) <= Date.parse(held.openedAt)) {
        throw conflict('held_by_other_session');
      } else if (held) {
        for (const c of s.commands) if (c.sessionClientId === held.sessionClientId && c.status === 'pending') Object.assign(c, { status: 'refused', refusal: 'not_this_session' });
      }
      s.snapshot = parsed;
      return { voice: s.voice };
    },
    async remove(session) {
      gate('DELETE', `/api/me/live-session?session=${session}`);
      if (!s.snapshot || s.snapshot.sessionClientId !== session) return;
      s.snapshot = null;
      for (const c of s.commands) if (c.sessionClientId === session && c.status === 'pending') Object.assign(c, { status: 'refused', refusal: 'session_closed' });
    },
    async pending(session) {
      gate('GET', `/api/me/live-commands?session=${session}&status=pending`);
      if (s.pendingHold) await s.pendingHold;
      return s.commands.filter((c) => c.sessionClientId === session && c.status === 'pending').map((c) => c.command);
    },
    async result(clientId, result) {
      gate('POST', `/api/me/live-commands/${clientId}/result`, result);
      LiveCommandResult.parse(result);
      const c = s.commands.find((x) => x.clientId === clientId);
      if (!c) throw new ApiError('server', { status: 404 });
      if (c.status === 'pending') Object.assign(c, { status: result.status, refusal: result.refusal ?? null });
    },
  };
  return {
    state: s,
    api,
    /** Append a command as the connector would (raw: a malformed one is stored as given). */
    add(command: unknown, sessionClientId = SESSION) {
      const clientId = (command as { clientId?: unknown })?.clientId;
      s.commands.push({ command, sessionClientId, clientId: typeof clientId === 'string' ? clientId : `raw-${s.commands.length}`, status: 'pending', refusal: null });
    },
    statusOf(clientId: string) {
      const c = s.commands.find((x) => x.clientId === clientId);
      return c ? { status: c.status, refusal: c.refusal } : null;
    },
    count(method: string, pathStart = '') {
      return s.calls.filter((c) => c.method === method && c.path.startsWith(pathStart)).length;
    },
  };
}
export type FakeLiveServer = ReturnType<typeof createFakeLiveServer>;
