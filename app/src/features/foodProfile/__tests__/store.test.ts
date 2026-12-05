import Storage from 'expo-sqlite/kv-store';

import { ApiError } from '@/api/client';
import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import type { Api } from '@/data/sync';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useSession } from '@/state/session';
import { plainText, avoidKey, readFoodProfile, withPicked, withRated, CUISINES, PROTEINS } from '../schema';
import {
  clearFoodProfile,
  clearFoodProfileLocal,
  FOOD_PROFILE_COPY_KEY,
  FOOD_PROFILE_PATCH_KEY,
  flushFoodProfile,
  flushFoodProfileIfOn,
  queueFoodProfilePatch,
  refreshFoodProfile,
  shownProfile,
  useFoodProfile,
} from '../store';

interface Req {
  method: string;
  path: string;
  body: unknown;
}

/** A fake server holding one food-profile row. `fail` makes the next matching call throw. */
function fakeServer(initial: Record<string, unknown> | null = null) {
  const state = {
    row: initial as Record<string, unknown> | null,
    reqs: [] as Req[],
    fail: null as null | { method?: string; error: ApiError },
    onPatch: null as null | (() => void),
  };
  const api = (async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.reqs.push({ method, path, body });
    if (state.fail && (!state.fail.method || state.fail.method === method)) {
      const { error } = state.fail;
      state.fail = null;
      throw error;
    }
    if (method === 'GET') return { data: state.row };
    if (method === 'DELETE') {
      state.row = null;
      return undefined;
    }
    state.onPatch?.();
    const { finished, ...fields } = (body as { data: Record<string, unknown> }).data;
    state.row = { ...(state.row ?? {}), ...fields, updatedAt: '2026-12-10T09:00:00.000Z', ...(finished ? { answeredAt: '2026-12-10T09:00:00.000Z' } : {}) };
    return { data: state.row };
  }) as Api;
  return { state, api };
}

beforeEach(() => {
  clearFoodProfileLocal();
  useAppConfig.setState({ foodProfile: true });
});

describe('queue and show', () => {
  it('shows a queued answer at once and keeps it across a restart (kv)', () => {
    queueFoodProfilePatch({ spice: 'mild' });
    expect(shownProfile(useFoodProfile.getState())?.spice).toBe('mild');
    expect(JSON.parse(Storage.getItemSync(FOOD_PROFILE_PATCH_KEY) as string).patch).toEqual({ spice: 'mild' });
  });

  it('coalesces: newer fields win, and finished sticks once set', () => {
    queueFoodProfilePatch({ spice: 'mild', cuisines: ['thai'] });
    queueFoodProfilePatch({ spice: 'hot' }, { finished: true });
    queueFoodProfilePatch({ notes: null });
    const rec = useFoodProfile.getState().record;
    expect(rec?.patch).toEqual({ spice: 'hot', cuisines: ['thai'], notes: null });
    expect(rec?.finished).toBe(true);
  });
});

describe('flush', () => {
  it('sends only the changed fields with finished, then keeps the saved copy as synced', async () => {
    const { state, api } = fakeServer({ spice: 'none', cuisines: ['italian'] });
    queueFoodProfilePatch({ spice: 'mild' }, { finished: true });
    expect((await flushFoodProfile(api)).result).toBe('sent');
    const patch = state.reqs.find((r) => r.method === 'PATCH');
    expect(patch?.path).toBe('/api/me/food-profile');
    expect(patch?.body).toEqual({ data: { spice: 'mild', finished: true } });
    expect(useFoodProfile.getState().record).toBeNull();
    expect(useFoodProfile.getState().copy).toMatchObject({ synced: true, profile: { spice: 'mild', cuisines: ['italian'] } });
    expect(Storage.getItemSync(FOOD_PROFILE_COPY_KEY)).not.toBeNull();
  });

  it('keeps the patch when offline, on a 5xx and on a server without the type (404)', async () => {
    const { state, api } = fakeServer();
    queueFoodProfilePatch({ spice: 'mild' });
    for (const error of [new ApiError('offline'), new ApiError('server', { status: 503 }), new ApiError('server', { status: 404 })]) {
      state.fail = { error };
      expect((await flushFoodProfile(api)).result).toBe('offline');
      expect(useFoodProfile.getState().record?.patch).toEqual({ spice: 'mild' });
    }
    expect(state.reqs.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('a 400 drops what was sent and keeps the issues; a change queued meanwhile survives', async () => {
    const { state, api } = fakeServer();
    queueFoodProfilePatch({ spice: 'mild', notes: 'x' });
    state.fail = { method: 'PATCH', error: new ApiError('invalid', { status: 400, issues: [{ path: ['notes'] }] }) };
    // The user changes another answer while the refused PATCH is on the wire
    const realApi = api;
    const racing = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') queueFoodProfilePatch({ lunchRepeat: 'same' });
      return realApi(path, init);
    }) as Api;
    const r = await flushFoodProfile(racing);
    expect(r.result).toBe('invalid');
    expect(useFoodProfile.getState().rejected).toEqual([{ path: ['notes'] }]);
    expect(useFoodProfile.getState().record?.patch).toEqual({ lunchRepeat: 'same' });
  });

  it('a 400: a new value for a field that was sent, queued meanwhile, survives', async () => {
    const { state, api } = fakeServer();
    queueFoodProfilePatch({ spice: 'mild', notes: 'x' });
    state.fail = { method: 'PATCH', error: new ApiError('invalid', { status: 400, issues: [{ path: ['notes'] }] }) };
    const racing = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') queueFoodProfilePatch({ notes: 'y' });
      return api(path, init);
    }) as Api;
    expect((await flushFoodProfile(racing)).result).toBe('invalid');
    expect(useFoodProfile.getState().record?.patch).toEqual({ notes: 'y' });
  });

  it('a 401 marks the session expired and keeps the patch', async () => {
    const { state, api } = fakeServer();
    useSession.setState({ expired: false });
    queueFoodProfilePatch({ spice: 'mild' });
    state.fail = { method: 'PATCH', error: new ApiError('unauthorized', { status: 401 }) };
    expect((await flushFoodProfile(api)).result).toBe('offline');
    expect(useSession.getState().expired).toBe(true);
    expect(useFoodProfile.getState().record?.patch).toEqual({ spice: 'mild' });
    useSession.setState({ expired: false });
  });

  it('refreshing with nothing pending and no profile on the server forgets the local copy', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    expect(await refreshFoodProfile(api)).toBe(true);
    expect(useFoodProfile.getState().copy.profile?.spice).toBe('hot');
    state.row = null;
    expect(await refreshFoodProfile(api)).toBe(true);
    expect(useFoodProfile.getState().copy.profile).toBeNull();
    expect(shownProfile(useFoodProfile.getState())).toBeNull();
  });

  it('after "Clear my answers" elsewhere: drops the pending answers and the copy, sends nothing (§8.3)', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    await refreshFoodProfile(api);
    expect(useFoodProfile.getState().copy.synced).toBe(true);
    queueFoodProfilePatch({ lunchRepeat: 'varied' });
    state.row = null; // another device cleared
    expect((await flushFoodProfile(api)).result).toBe('cleared');
    expect(state.reqs.some((r) => r.method === 'PATCH')).toBe(false);
    expect(state.row).toBeNull();
    expect(useFoodProfile.getState().record).toBeNull();
    expect(useFoodProfile.getState().copy).toEqual({ profile: null, synced: false });
  });

  it('a device that never synced a profile creates it with its first patch', async () => {
    const { state, api } = fakeServer(null);
    queueFoodProfilePatch({ spice: 'medium' });
    expect((await flushFoodProfile(api)).result).toBe('sent');
    expect(state.row).toMatchObject({ spice: 'medium' });
  });

  it('the sync step sends nothing while app-config has no foodProfile flag', async () => {
    const { state, api } = fakeServer();
    useAppConfig.setState({ foodProfile: false });
    queueFoodProfilePatch({ spice: 'mild' });
    expect((await flushFoodProfileIfOn(api)).result).toBe('none');
    expect(state.reqs).toEqual([]);
    expect(useFoodProfile.getState().record).not.toBeNull();
  });
});

describe('clear', () => {
  it('"Clear my answers" deletes on the server, then forgets the copy and any pending answer', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    await refreshFoodProfile(api);
    queueFoodProfilePatch({ notes: 'later' });
    expect(await clearFoodProfile(api)).toBe(true);
    expect(state.reqs.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/me/food-profile' });
    expect(useFoodProfile.getState()).toMatchObject({ copy: { profile: null, synced: false }, record: null });
    expect(Storage.getItemSync(FOOD_PROFILE_COPY_KEY)).toBeNull();
  });

  it('offline, nothing changes and it says so', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    await refreshFoodProfile(api);
    state.fail = { method: 'DELETE', error: new ApiError('offline') };
    expect(await clearFoodProfile(api)).toBe(false);
    expect(useFoodProfile.getState().copy.profile?.spice).toBe('hot');
  });

  /** Holds every `method` request until `open()`: a request still on its way. */
  function gated(api: Api, method: string) {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const slow = (async (path: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === method) await gate;
      return api(path, init);
    }) as Api;
    return { slow, open };
  }

  it('Done then a quick Clear: the PATCH on its way lands first, so nothing comes back after the DELETE', async () => {
    const { state, api } = fakeServer(null);
    const { slow, open } = gated(api, 'PATCH');
    queueFoodProfilePatch({ spice: 'mild' }, { finished: true });
    const flushing = flushFoodProfile(slow);
    const clearing = clearFoodProfile(slow);
    await new Promise((r) => setTimeout(r, 0));
    expect(state.reqs.map((r) => r.method)).toEqual(['GET']); // the DELETE waits for the PATCH
    open();
    await flushing;
    expect(await clearing).toBe(true);
    expect(state.reqs.map((r) => r.method)).toEqual(['GET', 'PATCH', 'DELETE']);
    expect(state.row).toBeNull();
    expect(useFoodProfile.getState()).toMatchObject({ copy: { profile: null }, record: null });
  });

  it('a sync during a Clear waits for it, then has nothing to send', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    await refreshFoodProfile(api);
    queueFoodProfilePatch({ notes: 'later' });
    const { slow, open } = gated(api, 'DELETE');
    const clearing = clearFoodProfile(slow);
    const flushing = flushFoodProfile(slow);
    await new Promise((r) => setTimeout(r, 0));
    open();
    expect(await clearing).toBe(true);
    expect(await flushing).toEqual({ result: 'none' });
    expect(state.reqs.map((r) => r.method)).toEqual(['GET', 'DELETE']);
    expect(state.row).toBeNull();
  });

  it('a sync during a Clear that fails offline still sends the answers after it', async () => {
    const { state, api } = fakeServer({ spice: 'hot' });
    await refreshFoodProfile(api);
    queueFoodProfilePatch({ notes: 'later' });
    state.fail = { method: 'DELETE', error: new ApiError('offline') };
    const clearing = clearFoodProfile(api);
    const flushing = flushFoodProfile(api);
    expect(await clearing).toBe(false);
    expect(await flushing).toMatchObject({ result: 'sent' });
    expect(state.row).toMatchObject({ spice: 'hot', notes: 'later' });
  });

  it('every account wipe clears it (accountDeviceState)', () => {
    queueFoodProfilePatch({ spice: 'mild' });
    clearAccountDeviceState();
    expect(useFoodProfile.getState().record).toBeNull();
    expect(Storage.getItemSync(FOOD_PROFILE_PATCH_KEY)).toBeNull();
  });
});

describe('lenient read and editing (§2)', () => {
  it('keeps a closed-set value it does not know, and reads a malformed field as skipped', () => {
    const p = readFoodProfile({ data: { cuisines: ['thai', 'peruvian', 7], spice: 42, proteins: [{ item: 'tofu', rating: 'love' }, { item: 'x' }], avoid: 'nope' } });
    expect(p?.cuisines).toEqual(['thai', 'peruvian']);
    expect(p?.spice).toBeNull();
    expect(p?.proteins).toEqual([{ item: 'tofu', rating: 'love' }]);
    expect(p?.avoid).toBeNull();
    expect(readFoodProfile({ data: null })).toBeNull();
  });

  it('editing a list sends back values the app does not know, unchanged', () => {
    expect(withPicked(['peruvian', 'thai'], CUISINES, ['korean'])).toEqual(['korean', 'peruvian']);
    expect(withPicked(null, CUISINES, [])).toEqual([]);
    const stored = [{ item: 'tofu', rating: 'love' }, { item: 'seitan', rating: 'like' }, { item: 'beef', rating: 'sometimes' }];
    expect(withRated(stored, PROTEINS, { tofu: 'like' })).toEqual([{ item: 'tofu', rating: 'like' }, { item: 'seitan', rating: 'like' }, { item: 'beef', rating: 'sometimes' }]);
    expect(withRated(stored, PROTEINS, { beef: 'avoid' })).toEqual([{ item: 'beef', rating: 'avoid' }, { item: 'seitan', rating: 'like' }]);
  });

  it('plain text: control characters, bidi overrides and line separators go; duplicates compare folded', () => {
    expect(plainText('  Okra\u0007 \u202Eand\u2028 celery\n ')).toBe('Okra and celery');
    expect(plainText('Ok\u200Bra\uFEFF')).toBe('Ok ra'); // the shared UNSAFE_TEXT set, zero-width included
    expect(avoidKey(' OKRA ')).toBe(avoidKey('okra'));
  });
});
