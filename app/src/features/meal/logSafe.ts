/**
 * What the food screens log about a failure (Security on #563): a kind, a status and a code, never
 * an error's message. A message can carry what the user typed, a food's name or a server's text.
 */
import { ApiError } from '@/api/client';

export function errorKind(e: unknown): string {
  if (e instanceof ApiError) return [e.kind, e.status, e.code].filter((p) => p != null && p !== '').join(' ');
  if (e instanceof Error) return e.name || 'Error';
  return 'error';
}
