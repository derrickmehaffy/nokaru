/**
 * "Export my data" (docs/contracts/export.md §1, §4; #953): the signed-in user's export as a zip,
 * from `POST /api/me/export[?photos=1]`, handed to the system share sheet.
 *
 * - The app's JWT only (apiFetch), with this call's own 180 s timeout (export.md: under 120 s at
 *   worst), not the client's 20 s.
 * - The bytes are checked for the zip's end-of-central-directory record: a body cut partway (the
 *   server aborts the connection on any failure after the first byte) is a failed export and is
 *   never shared.
 * - Written to the cache's `share/` folder, the only folder the share provider serves (read-only
 *   grant), and deleted when the sheet closes, cancel included; the start-up sweep catches a crash.
 * - Logs only an error's name: never the path, the size or anything in the file.
 */
import { File } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';

import { ApiError, apiFetch } from '@/api/client';
import { now } from '@/data/clock';
import { shareDirectory } from '@/features/share/shareCard';

/** export.md §1: the worst case is under 120 s; the app waits a little longer. */
export const EXPORT_TIMEOUT_MS = 180_000;

export type ExportResult =
  | { kind: 'shared' }
  | { kind: 'rateLimited'; hours: number }
  | { kind: 'inProgress' }
  | { kind: 'tooLarge' }
  | { kind: 'failed' };

const EOCD = [0x50, 0x4b, 0x05, 0x06];
/** The record is 22 bytes plus a comment of at most 65,535. */
const EOCD_MIN = 22;
const EOCD_SPAN = EOCD_MIN + 0xffff;

/**
 * Whether `bytes` ends with a zip's end-of-central-directory record, and the central directory it
 * points at lies inside the file: a stream cut before the end has neither.
 */
export function isCompleteZip(bytes: Uint8Array): boolean {
  if (bytes.length < EOCD_MIN || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  const stop = Math.max(0, bytes.length - EOCD_SPAN);
  for (let i = bytes.length - EOCD_MIN; i >= stop; i--) {
    if (bytes[i] !== EOCD[0] || bytes[i + 1] !== EOCD[1] || bytes[i + 2] !== EOCD[2] || bytes[i + 3] !== EOCD[3]) continue;
    const u32 = (o: number) => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) + bytes[o + 3] * 0x1000000;
    const comment = bytes[i + 20] | (bytes[i + 21] << 8);
    const size = u32(i + 12);
    const offset = u32(i + 16);
    return i + EOCD_MIN + comment === bytes.length && offset + size <= i;
  }
  return false;
}

const codeOf = (e: ApiError): string | null => {
  const details = (e.body as { error?: { details?: { code?: unknown } } } | undefined)?.error?.details;
  return typeof details?.code === 'string' ? details.code : null;
};
const retryHours = (e: ApiError): number => {
  const v = (e.body as { error?: { details?: { retryAfter?: unknown } } } | undefined)?.error?.details?.retryAfter;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.max(1, Math.ceil(v / 3600)) : 1;
};

/** What an error answer means for the user (export.md §1). */
export function exportErrorOf(e: unknown): ExportResult {
  if (!(e instanceof ApiError)) return { kind: 'failed' };
  const code = codeOf(e);
  if (e.status === 429 || code === 'export_rate_limited') return { kind: 'rateLimited', hours: retryHours(e) };
  if (e.status === 409 || code === 'export_in_progress') return { kind: 'inProgress' };
  if (e.status === 413 || code === 'export_too_large') return { kind: 'tooLarge' };
  return { kind: 'failed' };
}

/** Makes the export and opens the share sheet; resolves once the sheet closes. */
export async function exportMyData(a: { photos: boolean; dialogTitle: string }): Promise<ExportResult> {
  let bytes: Uint8Array;
  try {
    bytes = await apiFetch<Uint8Array>(`/api/me/export${a.photos ? '?photos=1' : ''}`, { method: 'POST', responseAs: 'bytes', timeoutMs: EXPORT_TIMEOUT_MS });
  } catch (e) {
    console.warn('export: the export could not be made', e instanceof Error ? e.name : 'error');
    return exportErrorOf(e);
  }
  if (!isCompleteZip(bytes)) return { kind: 'failed' };
  let file: File | null = null;
  try {
    const dir = shareDirectory();
    dir.create({ idempotent: true, intermediates: true });
    file = new File(dir, `nokaru-export-${new Date(now()).toISOString().slice(0, 10)}.zip`);
    if (file.exists) file.delete();
    file.create();
    file.write(bytes);
    await shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle: a.dialogTitle });
    return { kind: 'shared' };
  } catch (e) {
    console.warn('export: the file could not be shared', e instanceof Error ? e.name : 'error');
    return { kind: 'failed' };
  } finally {
    try {
      if (file?.exists) file.delete();
    } catch {
      // The start-up sweep deletes it
    }
  }
}
