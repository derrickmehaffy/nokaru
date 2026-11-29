import * as SecureStore from 'expo-secure-store';
import type { ZodType } from 'zod';
import { getServerUrl } from '../state/serverUrl';
import { isAllowedServerUrl } from './guardUrl';

export const AUTH_TOKEN_KEY = 'auth.token';
export const REQUEST_TIMEOUT_MS = 20_000;

export type ApiErrorKind =
  | 'offline'
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'invalid'
  | 'server';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly issues?: unknown[];
  readonly body?: unknown;

  constructor(
    kind: ApiErrorKind,
    opts: { status?: number; issues?: unknown[]; body?: unknown; message?: string } = {},
  ) {
    super(opts.message ?? `API error: ${kind}${opts.status ? ` (${opts.status})` : ''}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.issues = opts.issues;
    this.body = opts.body;
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
const forbiddenListeners = new Set<Listener>();
let unauthorizedFired = false;

/** Fires once per session on the first 401, until resetUnauthorized(). Returns unsubscribe. */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => void unauthorizedListeners.delete(listener);
}

/** Fires on every 403. Returns unsubscribe. */
export function onForbidden(listener: Listener): () => void {
  forbiddenListeners.add(listener);
  return () => void forbiddenListeners.delete(listener);
}

/** Call after a successful sign-in so the next 401 fires onUnauthorized again. */
export function resetUnauthorized(): void {
  unauthorizedFired = false;
}

function emit(listeners: Set<Listener>): void {
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // a faulty listener must not break request handling
    }
  }
}

function baseUrl(): string {
  const raw = getServerUrl() ?? process.env.EXPO_PUBLIC_SERVER_URL ?? '';
  return raw.replace(/\/+$/, '');
}

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractIssues(body: unknown): unknown[] | undefined {
  const issues = (body as { error?: { details?: { issues?: unknown } } } | undefined)?.error
    ?.details?.issues;
  return Array.isArray(issues) ? issues : undefined;
}

/**
 * JSON fetch against the configured server. Throws ApiError:
 * a base URL failing isAllowedServerUrl (or missing) → kind 'invalid' without any network call.
 * Never clears the token; sign-out is owned by the caller reacting to onUnauthorized.
 */
export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit & { schema?: ZodType<T> } = {},
): Promise<T> {
  const { schema, headers: initHeaders, signal: callerSignal, ...rest } = init;
  const base = baseUrl();
  if (!base || !isAllowedServerUrl(base)) {
    throw new ApiError('invalid', { message: 'Server URL is missing or not allowed' });
  }

  const headers = new Headers(initHeaders);
  headers.set('Accept', 'application/json');
  if (rest.body != null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  callerSignal?.addEventListener('abort', () => controller.abort());

  let res: Response;
  let body: unknown;
  try {
    res = await fetch(`${base}${path.startsWith('/') ? path : `/${path}`}`, {
      ...rest,
      headers,
      signal: controller.signal,
    });
    body = await parseBody(res);
  } catch {
    // TypeError (network failure) or AbortError (timeout / caller abort)
    throw new ApiError('offline');
  } finally {
    clearTimeout(timer);
  }

  if (res.ok) {
    if (!schema) return body as T;
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('invalid', {
        status: res.status,
        issues: parsed.error.issues,
        body,
        message: 'Response failed schema validation',
      });
    }
    return parsed.data;
  }

  const status = res.status;
  if (status === 401) {
    if (!unauthorizedFired) {
      unauthorizedFired = true;
      emit(unauthorizedListeners);
    }
    throw new ApiError('unauthorized', { status, body });
  }
  if (status === 403) {
    emit(forbiddenListeners);
    throw new ApiError('forbidden', { status, body });
  }
  if (status === 409) throw new ApiError('conflict', { status, body });
  if (status === 400) throw new ApiError('invalid', { status, body, issues: extractIssues(body) });
  throw new ApiError('server', { status, body });
}
