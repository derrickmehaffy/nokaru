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
 *
 * #1039: with app-config `exportStream`, the same export comes from `GET /api/me/export` straight
 * into the file on the native side (`File.downloadFileAsync`, the JWT in the header, never in the
 * URL), so the zip never sits in JS memory; only its first 2 and last 64 KB are read for the check.
 * A refused GET writes no file and rejects with its status. Never retried by the app: each try is a
 * new export, and a finished one counts against the day's 3 (export.md §1, QA 3).
 */
import { File } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';

import { ApiError, apiFetch, authorizedUrl } from '@/api/client';
import { serverHasExportStream } from '@/features/appConfig/appConfig';
import { now } from '@/data/clock';
import { shareDirectory } from '@/features/share/shareCard';

/** export.md §1: the worst case is under 120 s; the app waits a little longer. */
export const EXPORT_TIMEOUT_MS = 180_000;

export type ExportResult =
  | { kind: 'shared' }
  /** `hours` null: the streamed path can't read Retry-After (a refused download has no body). */
  | { kind: 'rateLimited'; hours: number | null }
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
  return isCompleteZipParts(bytes.subarray(0, 2), bytes.subarray(Math.max(0, bytes.length - EOCD_SPAN)), bytes.length);
}

/** The bytes of a file's end that the check reads: the record plus its longest comment. */
export const ZIP_TAIL_BYTES = EOCD_SPAN;

/**
 * The same check from a file's first 2 bytes, its last `tail.length` bytes (up to ZIP_TAIL_BYTES),
 * and its size, so a streamed export is checked without reading it all.
 */
export function isCompleteZipParts(head: Uint8Array, tail: Uint8Array, total: number): boolean {
  if (total < EOCD_MIN || head.length < 2 || head[0] !== 0x50 || head[1] !== 0x4b || tail.length > total) return false;
  const at = total - tail.length; // the tail's first byte, in the file
  for (let j = tail.length - EOCD_MIN; j >= 0; j--) {
    if (tail[j] !== EOCD[0] || tail[j + 1] !== EOCD[1] || tail[j + 2] !== EOCD[2] || tail[j + 3] !== EOCD[3]) continue;
    const u32 = (o: number) => (tail[o] | (tail[o + 1] << 8) | (tail[o + 2] << 16)) + tail[o + 3] * 0x1000000;
    const comment = tail[j + 20] | (tail[j + 21] << 8);
    const size = u32(j + 12);
    const offset = u32(j + 16);
    const i = at + j;
    return i + EOCD_MIN + comment === total && offset + size <= i;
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

/** A refused streamed download: its status, from the native error's message (no body is kept). */
export function streamErrorOf(e: unknown): ExportResult {
  const status = Number(/\b([45]\d\d)\b/.exec(e instanceof Error ? e.message : '')?.[1] ?? NaN);
  if (status === 429) return { kind: 'rateLimited', hours: null };
  if (status === 409) return { kind: 'inProgress' };
  if (status === 413) return { kind: 'tooLarge' };
  return { kind: 'failed' };
}

const fileName = () => `nokaru-export-${new Date(now()).toISOString().slice(0, 10)}.zip`;

/** Shares `file` and deletes it when the sheet closes (cancel included). */
async function shareAndDelete(file: File, dialogTitle: string): Promise<ExportResult> {
  try {
    await shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle });
    return { kind: 'shared' };
  } catch (e) {
    console.warn('export: the file could not be shared', e instanceof Error ? e.name : 'error');
    return { kind: 'failed' };
  } finally {
    deleteQuietly(file);
  }
}

function deleteQuietly(file: File | null): void {
  try {
    if (file?.exists) file.delete();
  } catch {
    // The start-up sweep deletes it
  }
}

/** Whether the file on disk is a whole zip, reading only its first 2 and last ZIP_TAIL_BYTES bytes. */
async function fileIsCompleteZip(file: File): Promise<boolean> {
  const h = file.open();
  try {
    const total = h.size ?? 0;
    const head = await h.readBytes(2);
    h.offset = Math.max(0, total - ZIP_TAIL_BYTES);
    const tail = await h.readBytes(Math.min(total, ZIP_TAIL_BYTES));
    return isCompleteZipParts(head, tail, total);
  } finally {
    h.close();
  }
}

/** #1039: the export streamed to the file natively (`GET`), checked, shared and deleted. */
async function exportStreamed(a: { photos: boolean; dialogTitle: string }): Promise<ExportResult> {
  const target = await authorizedUrl(`/api/me/export${a.photos ? '?photos=1' : ''}`);
  if (!target) return { kind: 'failed' };
  const dir = shareDirectory();
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, fileName());
  deleteQuietly(file);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), EXPORT_TIMEOUT_MS);
  try {
    await File.downloadFileAsync(target.uri, file, { headers: { ...target.headers, Accept: 'application/zip, application/json' }, signal: abort.signal });
  } catch (e) {
    console.warn('export: the export could not be made', e instanceof Error ? e.name : 'error');
    deleteQuietly(file);
    return streamErrorOf(e);
  } finally {
    clearTimeout(timer);
  }
  try {
    if (!(await fileIsCompleteZip(file))) {
      deleteQuietly(file);
      return { kind: 'failed' };
    }
  } catch (e) {
    console.warn('export: the file could not be checked', e instanceof Error ? e.name : 'error');
    deleteQuietly(file);
    return { kind: 'failed' };
  }
  return shareAndDelete(file, a.dialogTitle);
}

/** Makes the export and opens the share sheet; resolves once the sheet closes. Tried once, never again by itself. */
export async function exportMyData(a: { photos: boolean; dialogTitle: string }): Promise<ExportResult> {
  if (serverHasExportStream()) return exportStreamed(a);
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
    file = new File(dir, fileName());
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
