/**
 * The push-up rung's sync (profile.md `pushupRung`, #694), app side. Behind app-config `pushupRung:
 * true`: without it the rung stays on the phone only, as #689 built it. With it the server's value is
 * the rung and kv is the offline cache; a pick or an answer sends one PATCH with only `pushupRung`;
 * the first time the flag is seen, a phone rung seeds a server null, and otherwise the server wins.
 */
import Storage from 'expo-sqlite/kv-store';

import { ApiError } from '@/api/client';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { clearGymAccountState } from '../accountState';
import { loadRung, PUSHUP_RUNG_KEY, saveRung } from '../pushupLadder';
import { applyServerRung, changeRung, flushRung, rungByClaude, RUNG_BY_CLAUDE_KEY, RUNG_PENDING_KEY, RUNG_SEEDED_KEY } from '../rungSync';

type Call = { path: string; method: string; body: unknown };
let calls: Call[];
let answer: (body: Record<string, unknown>) => unknown;
const api = (async (path: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ path, method: init?.method ?? 'GET', body });
  return answer(body);
}) as never;

const KEYS = [PUSHUP_RUNG_KEY, RUNG_PENDING_KEY, RUNG_SEEDED_KEY, RUNG_BY_CLAUDE_KEY];
beforeEach(() => {
  for (const k of KEYS) Storage.removeItemSync(k);
  calls = [];
  answer = (b) => ({ pushupRung: b.pushupRung, pushupRungBy: null });
  useAppConfig.setState({ pushupRung: true });
  useNetwork.getState().setOnline(true);
});
afterEach(() => {
  useAppConfig.setState({ pushupRung: false });
  useNetwork.getState().setOnline(null);
});

describe('without the flag (an older server)', () => {
  beforeEach(() => useAppConfig.setState({ pushupRung: false }));

  it('a change stays on the phone: nothing queued, nothing sent', async () => {
    changeRung('desk', api);
    await flushRung(api);
    expect(loadRung()).toBe('desk');
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("the server's profile is ignored", () => {
    saveRung('counter');
    applyServerRung({ pushupRung: 'floor', pushupRungBy: 'mcp' }, api);
    expect(loadRung()).toBe('counter');
    expect(rungByClaude()).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('with the flag', () => {
  it('a pick sends one PATCH with only pushupRung, then nothing waits', async () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    changeRung('desk', api);
    await flushRung(api);
    expect(calls).toEqual([{ path: '/api/me/profile', method: 'PATCH', body: { pushupRung: 'desk' } }]);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
    expect(loadRung()).toBe('desk');
  });

  it('offline: kept, and sent on the next flush', async () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    answer = () => {
      throw new ApiError('offline');
    };
    changeRung('bench', api);
    await flushRung(api);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBe('1');
    answer = (b) => ({ pushupRung: b.pushupRung, pushupRungBy: null });
    calls = [];
    await flushRung(api);
    expect(calls).toEqual([{ path: '/api/me/profile', method: 'PATCH', body: { pushupRung: 'bench' } }]);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
  });

  it('a 400 drops the change and keeps the phone rung', async () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer = () => {
      throw new ApiError('invalid', { status: 400 });
    };
    changeRung('knees', api);
    await flushRung(api);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
    expect(loadRung()).toBe('knees');
    warn.mockRestore();
  });

  it('a 409 (no profile yet) drops the change too, so it is not resent on every sync (QA 1 on #699, M22)', async () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer = () => {
      throw new ApiError('server', { status: 409 });
    };
    changeRung('knees', api);
    await flushRung(api);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
    calls = [];
    await flushRung(api);
    expect(calls).toEqual([]);
    warn.mockRestore();
  });

  it('a change made while the PATCH is in flight still waits, and goes on the next flush (QA 1 on #699, M12)', async () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    let release!: () => void;
    answer = (b) => {
      // The user picks again before the first answer is back
      changeRung('floor');
      return new Promise((r) => (release = () => r({ pushupRung: b.pushupRung, pushupRungBy: null })));
    };
    changeRung('bench', api);
    const first = flushRung(api);
    await Promise.resolve();
    release();
    await first;
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBe('1');
    answer = (b) => ({ pushupRung: b.pushupRung, pushupRungBy: null });
    calls = [];
    await flushRung(api);
    expect(calls).toEqual([{ path: '/api/me/profile', method: 'PATCH', body: { pushupRung: 'floor' } }]);
    expect(Storage.getItemSync(RUNG_PENDING_KEY)).toBeNull();
  });

  it('a change waiting to be sent wins over the pulled profile', () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    saveRung('desk');
    Storage.setItemSync(RUNG_PENDING_KEY, '1');
    applyServerRung({ pushupRung: 'wall', pushupRungBy: null }, api);
    expect(loadRung()).toBe('desk');
  });

  it("after the first time, the server's rung is the rung (another phone, or Claude)", () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    saveRung('counter');
    applyServerRung({ pushupRung: 'floor', pushupRungBy: null }, api);
    expect(loadRung()).toBe('floor');
  });

  it('a server null (an undo back to not chosen) puts the phone back on the wall', () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    saveRung('desk');
    applyServerRung({ pushupRung: null, pushupRungBy: null }, api);
    expect(loadRung()).toBe('wall');
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBeNull();
  });

  it('an unknown server value is ignored', () => {
    Storage.setItemSync(RUNG_SEEDED_KEY, '1');
    saveRung('desk');
    applyServerRung({ pushupRung: 'trampoline', pushupRungBy: 'mcp' }, api);
    expect(loadRung()).toBe('desk');
    expect(rungByClaude()).toBe(false);
  });
});

describe('the first time the flag is seen', () => {
  it('server null and a phone rung: the phone rung is sent once', async () => {
    saveRung('counter');
    applyServerRung({ pushupRung: null, pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toEqual([{ path: '/api/me/profile', method: 'PATCH', body: { pushupRung: 'counter' } }]);
    expect(loadRung()).toBe('counter');
    // Once: the next pull doesn't send it again
    calls = [];
    applyServerRung({ pushupRung: 'counter', pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toEqual([]);
  });

  it('the seed happens once: a later server null (an undo) clears the phone to the wall (QA 1 on #699, M5)', async () => {
    saveRung('counter');
    applyServerRung({ pushupRung: null, pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toHaveLength(1);
    calls = [];
    applyServerRung({ pushupRung: null, pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toEqual([]);
    expect(loadRung()).toBe('wall');
    expect(Storage.getItemSync(PUSHUP_RUNG_KEY)).toBeNull();
  });

  it('server null and no phone rung: nothing is sent', async () => {
    applyServerRung({ pushupRung: null, pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toEqual([]);
    expect(loadRung()).toBe('wall');
  });

  it("the server already has one: it wins over the phone's", async () => {
    saveRung('counter');
    applyServerRung({ pushupRung: 'bench', pushupRungBy: null }, api);
    await flushRung(api);
    expect(calls).toEqual([]);
    expect(loadRung()).toBe('bench');
  });
});

describe('Changed by Claude', () => {
  beforeEach(() => Storage.setItemSync(RUNG_SEEDED_KEY, '1'));

  it("shows when the server's marker is mcp, and goes with the user's next pick or answer", async () => {
    applyServerRung({ pushupRung: 'desk', pushupRungBy: 'mcp' }, api);
    expect(rungByClaude()).toBe(true);
    changeRung('bench', api);
    expect(rungByClaude()).toBe(false);
    await flushRung(api);
    expect(rungByClaude()).toBe(false);
  });

  it('goes when the server clears it (an app write elsewhere, or an undo)', () => {
    applyServerRung({ pushupRung: 'desk', pushupRungBy: 'mcp' }, api);
    applyServerRung({ pushupRung: 'counter', pushupRungBy: null }, api);
    expect(rungByClaude()).toBe(false);
  });

  it('the app never sends the marker', async () => {
    changeRung('desk', api);
    await flushRung(api);
    expect(calls.every((c) => !('pushupRungBy' in (c.body as object)))).toBe(true);
  });
});

it('everything goes with the account (the account guard), the seed flag included', () => {
  saveRung('knees');
  for (const k of [RUNG_PENDING_KEY, RUNG_SEEDED_KEY, RUNG_BY_CLAUDE_KEY]) Storage.setItemSync(k, '1');
  clearGymAccountState();
  for (const k of KEYS) expect(Storage.getItemSync(k)).toBeNull();
});
