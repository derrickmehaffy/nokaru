/**
 * The signed-in user's data, as the server's own rows (sync.md), held in TanStack Query's cache:
 * one query per per-user collection (`['rows', type]`), plus `['me']` and `['app-config']`.
 *
 * Writes follow sync.md exactly and are optimistic (applied to the cache at once, rolled back if the
 * server refuses):
 * - create: `POST /api/<type>` with a fresh v4 `clientId`; a 409 means the row exists, so it's
 *   fetched by clientId and kept;
 * - update: `PUT /api/<type>/:documentId` with a partial;
 * - remove: a tombstone, `PUT … { deletedAt }` (there's no DELETE).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@nokaru/shared/schemas';
import { api, AuthError, hasWebSession, mightBeSignedIn, pullAll, signIn as apiSignIn, signOut as apiSignOut, verifyTwoStep as apiVerifyTwoStep, type Row } from './api';
import { localToday } from './dates';
import { clearLocalAppData } from './localData';

/** The per-user collections the web reads and writes (all under /api, Bearer, role Member). */
export const COLLECTIONS = [
  'meal-entries',
  'weight-entries',
  'daily-steps',
  'water-entries',
  'workout-sessions',
  'day-offs',
  'gyms',
  'saved-meals',
  'kept-lifts',
  'user-recipes',
  'my-foods',
  'check-ins',
  'activity-sessions',
  'body-measurements',
  'sleep-nights',
] as const;
export type Collection = (typeof COLLECTIONS)[number];

/** The capability flags the app reads from app-config (a literal `true` turns a feature on). */
export type AppConfig = Record<string, unknown>;

export type Status = 'signed-out' | 'loading' | 'ready' | 'error';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: true,
      retry: (n, e) => !(e instanceof AuthError) && n < 2,
    },
    mutations: { retry: 0 },
  },
});

const rowsKey = (type: Collection) => ['rows', type] as const;

interface Session {
  signedIn: boolean;
  /** Cookie mode, on load: still asking the server whether the web cookie is a live session. */
  checking: boolean;
  /** `'code'`: two-step sign-in is on; finish with `verifyTwoStep`. */
  signIn: (email: string, password: string) => Promise<'done' | 'code'>;
  verifyTwoStep: (code: string, kind: 'totp' | 'backup') => Promise<void>;
  /** Signs out and clears this browser's app data; `keepGymDraft` keeps an open gym session here. */
  signOut: (opts?: { keepGymDraft?: boolean }) => Promise<void>;
  today: string;
}
const SessionCtx = createContext<Session | null>(null);

function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [signedIn, setSignedIn] = useState(mightBeSignedIn);
  const [checking, setChecking] = useState(!__NOKARU_TOKEN_AUTH__);
  useEffect(() => {
    if (__NOKARU_TOKEN_AUTH__) return;
    let live = true;
    hasWebSession()
      // Unreachable or a 5xx: try the data anyway, so the page shows the error and its Retry.
      .then((yes) => live && setSignedIn((was) => was || yes), () => live && setSignedIn(true))
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, []);
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const id = window.setInterval(() => setToday(localToday()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // Any 401 anywhere signs the tab out.
  useEffect(
    () =>
      qc.getQueryCache().subscribe((ev) => {
        if (ev.type === 'updated' && ev.query.state.error instanceof AuthError) setSignedIn(false);
      }),
    [qc],
  );
  const signIn = useCallback(
    async (email: string, password: string) => {
      const r = await apiSignIn(email, password);
      if (r === 'done') {
        qc.clear();
        setSignedIn(true);
      }
      return r;
    },
    [qc],
  );
  const verifyTwoStep = useCallback(
    async (code: string, kind: 'totp' | 'backup') => {
      await apiVerifyTwoStep(code, kind);
      qc.clear();
      setSignedIn(true);
    },
    [qc],
  );
  const signOut = useCallback(async (opts: { keepGymDraft?: boolean } = {}) => {
    const userId = qc.getQueryData<MeResponse>(['me'])?.user.documentId;
    await apiSignOut(); // throws if the server didn't end the session: then nothing is cleared
    clearLocalAppData({ keepGymDraftFor: opts.keepGymDraft ? userId : undefined });
    qc.clear();
    setSignedIn(false);
  }, [qc]);
  const value = useMemo(() => ({ signedIn, checking, signIn, verifyTwoStep, signOut, today }), [signedIn, checking, signIn, verifyTwoStep, signOut, today]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>{children}</SessionProvider>
    </QueryClientProvider>
  );
}

export function useSession(): Session {
  const v = useContext(SessionCtx);
  if (!v) throw new Error('useSession outside StoreProvider');
  return v;
}

export function useMe() {
  const { signedIn } = useSession();
  return useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('GET', '/api/me'), enabled: signedIn });
}

export function useAppConfig(): AppConfig {
  const { signedIn } = useSession();
  return useQuery({
    queryKey: ['app-config'],
    queryFn: () => api<AppConfig>('GET', '/api/app-config', undefined, { auth: false }).catch(() => ({}) as AppConfig),
    enabled: signedIn,
    staleTime: 10 * 60_000,
  }).data ?? {};
}

const NO_ROWS: Row[] = [];

/** Live rows of one type, in the server's own shape. Empty while loading. */
export function useRows<T = Record<string, unknown>>(type: Collection): (T & Row)[] {
  const { signedIn } = useSession();
  const q = useQuery({ queryKey: rowsKey(type), queryFn: () => pullAll(type), enabled: signedIn });
  return (q.data ?? NO_ROWS) as (T & Row)[];
}

/** Whether the first load of these collections (and `me`) is still running, or failed. */
export function useLoadState(types: readonly Collection[] = COLLECTIONS): { status: Status; error: string | null; retry: () => void } {
  const { signedIn, checking } = useSession();
  const qc = useQueryClient();
  const me = useMe();
  const qs = useQueries({ queries: types.map((t) => ({ queryKey: rowsKey(t), queryFn: () => pullAll(t), enabled: signedIn })) });
  const retry = () => void qc.invalidateQueries();
  if (checking && !signedIn) return { status: 'loading', error: null, retry };
  if (!signedIn) return { status: 'signed-out', error: null, retry };
  const err = me.error ?? qs.find((q) => q.error)?.error ?? null;
  if (err) return { status: 'error', error: err instanceof Error ? err.message : String(err), retry };
  if (me.isPending || qs.some((q) => q.isPending)) return { status: 'loading', error: null, retry };
  return { status: 'ready', error: null, retry };
}

/**
 * A v4 uuid for `clientId`. `crypto.randomUUID` exists only in secure contexts (https or localhost),
 * and the LAN preview is plain http on a LAN address, so fall back to `getRandomValues`, which works
 * everywhere.
 */
export const uuid = (): string => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const put = (list: Row[] | undefined, row: Row): Row[] => {
  const rest = (list ?? []).filter((x) => x.documentId !== row.documentId && (!row.clientId || x.clientId !== row.clientId));
  return row.deletedAt ? rest : [...rest, row];
};

/** Create, update and remove rows, optimistic with rollback. Each returns the server's row. */
export function useWrites() {
  const qc = useQueryClient();
  return useMemo(() => {
    const snapshot = async (type: Collection) => {
      await qc.cancelQueries({ queryKey: rowsKey(type) });
      return qc.getQueryData<Row[]>(rowsKey(type));
    };
    const set = (type: Collection, fn: (l: Row[] | undefined) => Row[]) => qc.setQueryData<Row[]>(rowsKey(type), fn);

    async function create(type: Collection, data: Record<string, unknown>): Promise<Row> {
      const clientId = (data.clientId as string | undefined) ?? uuid();
      const body = { ...data, clientId };
      const before = await snapshot(type);
      set(type, (l) => put(l, { ...body, documentId: `pending:${clientId}`, updatedAt: new Date().toISOString(), deletedAt: null }));
      try {
        const res = await api<{ data: Row }>('POST', `/api/${type}`, { data: body });
        set(type, (l) => put(l, res.data));
        return res.data;
      } catch (e) {
        if ((e as { status?: number }).status === 409) {
          const found = await api<{ data: Row[] }>('GET', `/api/${type}?filters[clientId][$eq]=${encodeURIComponent(clientId)}`);
          if (found.data[0]) {
            set(type, (l) => put(l, found.data[0]));
            return found.data[0];
          }
        }
        set(type, () => before ?? []);
        throw e;
      }
    }

    async function update(type: Collection, documentId: string, patch: Record<string, unknown>): Promise<Row> {
      const before = await snapshot(type);
      const row = before?.find((x) => x.documentId === documentId);
      if (row) set(type, (l) => put(l, { ...row, ...patch } as Row));
      try {
        const res = await api<{ data: Row }>('PUT', `/api/${type}/${documentId}`, { data: patch });
        set(type, (l) => put(l, res.data));
        return res.data;
      } catch (e) {
        set(type, () => before ?? []);
        throw e;
      }
    }

    async function remove(type: Collection, documentId: string): Promise<void> {
      const before = await snapshot(type);
      set(type, (l) => (l ?? []).filter((x) => x.documentId !== documentId));
      try {
        await api('PUT', `/api/${type}/${documentId}`, { data: { deletedAt: new Date().toISOString() } });
      } catch (e) {
        set(type, () => before ?? []);
        throw e;
      }
    }

    /** Bring a tombstoned row back (Undo after a remove). */
    async function restore(type: Collection, row: Row): Promise<Row> {
      const res = await api<{ data: Row }>('PUT', `/api/${type}/${row.documentId}`, { data: { deletedAt: null } });
      set(type, (l) => put(l, res.data));
      return res.data;
    }

    const reload = (type?: Collection) => qc.invalidateQueries({ queryKey: type ? rowsKey(type) : undefined });
    const setMe = (me: MeResponse) => qc.setQueryData(['me'], me);
    return { create, update, remove, restore, reload, setMe };
  }, [qc]);
}

/** The user's zone, for rows that carry one. */
export function userTimeZone(me: MeResponse | null | undefined): string {
  return me?.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}
