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
import { localDateOf } from '@nokaru/shared';
import { File } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';

import { ApiError, apiFetch, authorizedUrl } from '@/api/client';
import { serverHasExportStream } from '@/features/appConfig/appConfig';
import { now } from '@/data/clock';
import { deviceTimeZone } from '@/setup/profile';
import { shareDirectory } from '@/features/share/shareCard';

import type { Db } from '@/data/db';

import { addPhoneOnly, type PhoneOnlyOutcome } from './phoneOnly/add';
import { phoneOnlyEntries } from './phoneOnly/sources';
import { isCompleteZip, isCompleteZipParts, ZIP_TAIL_BYTES } from './zipCheck';

export { isCompleteZip, isCompleteZipParts, ZIP_TAIL_BYTES };

/** export.md §1: the worst case is under 120 s; the app waits a little longer. */
export const EXPORT_TIMEOUT_MS = 180_000;

export type ExportResult =
  /** `phoneOnly` (#1028): how the phone-only part went, when it was asked for. */
  | { kind: 'shared'; phoneOnly?: PhoneOnlyOutcome }
  /** `hours` null: the streamed path can't read Retry-After (a refused download has no body). */
  | { kind: 'rateLimited'; hours: number | null }
  | { kind: 'inProgress' }
  | { kind: 'tooLarge' }
  | { kind: 'failed' };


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

/** The file's name, with the phone's own date: not UTC's, which is already tomorrow on an evening in the Americas. */
export const exportFileName = (at: number = now(), tz: string = deviceTimeZone()) => `nokaru-export-${localDateOf(new Date(at), tz)}.zip`;
const fileName = () => exportFileName();

/** What `exportMyData` is asked for. `phoneOnly` (#1028): add what lives only on this phone. */
export type ExportOptions = { photos: boolean; dialogTitle: string; phoneOnlyTitle?: string; phoneOnly?: { db: Db; photos: boolean } };

/**
 * Shares the checked export `file` (with the phone-only part when asked: merged in, or a sibling
 * shared after it), then deletes every file it made, when the sheets close (cancel included).
 */
async function shareAndDelete(file: File, a: ExportOptions): Promise<ExportResult> {
  let files: File[] = [file];
  let phoneOnly: PhoneOnlyOutcome | undefined;
  try {
    if (a.phoneOnly) {
      const added = await addPhoneOnly(file, shareDirectory(), fileName(), phoneOnlyEntries(a.phoneOnly.db, { photos: a.phoneOnly.photos }));
      files = added.files;
      phoneOnly = added.outcome;
    }
    await shareAsync(files[0]!.uri, { mimeType: 'application/zip', dialogTitle: a.dialogTitle });
    // A sibling phone-only file: its own sheet once the export's closes
    if (files[1]) await shareAsync(files[1].uri, { mimeType: 'application/zip', dialogTitle: a.phoneOnlyTitle ?? a.dialogTitle });
    return phoneOnly ? { kind: 'shared', phoneOnly } : { kind: 'shared' };
  } catch (e) {
    console.warn('export: the file could not be shared', e instanceof Error ? e.name : 'error');
    return { kind: 'failed' };
  } finally {
    for (const f of new Set([file, ...files])) deleteQuietly(f);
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
async function exportStreamed(a: ExportOptions): Promise<ExportResult> {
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
  return shareAndDelete(file, a);
}

/** Makes the export and opens the share sheet; resolves once the sheet closes. Tried once, never again by itself. */
export async function exportMyData(a: ExportOptions): Promise<ExportResult> {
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
  } catch (e) {
    console.warn('export: the file could not be written', e instanceof Error ? e.name : 'error');
    deleteQuietly(file);
    return { kind: 'failed' };
  }
  return shareAndDelete(file, a);
}
