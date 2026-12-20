/**
 * #1028: the phone-only part joins the checked export zip on disk. Normally it's merged into a new
 * zip (`…-with-phone.zip`); when the server zip is ZIP64 or near the format's limits, or there's no
 * room on the phone for a merged copy, it's a sibling `…-phone-only.zip` shared after the export (PM).
 * Any failure shares the server zip as it is and says so; nothing is retried by itself. The files live
 * in the share folder only until their share sheet closes.
 */
import { File, Paths, type Directory } from 'expo-file-system';

import { isCompleteZipParts, ZIP_TAIL_BYTES } from '../zipCheck';
import { entriesBytes, mergeInto, readEnd, roomFor, writeZip, type Entry, type Handle } from './zipWrite';

export type PhoneOnlyOutcome = 'added' | 'sibling' | 'skipped';

/** Room kept free on the phone beyond what the new file needs. */
const SPARE_BYTES = 50 * 1024 * 1024;

const tailOf = async (h: Handle): Promise<{ total: number; tail: Uint8Array; head: Uint8Array }> => {
  const total = h.size ?? 0;
  h.offset = 0;
  const head = await h.readBytes(2);
  h.offset = Math.max(0, total - ZIP_TAIL_BYTES);
  const tail = await h.readBytes(Math.min(total, ZIP_TAIL_BYTES));
  return { total, tail, head };
};

function fresh(dir: Directory, name: string): File {
  const f = new File(dir, name);
  if (f.exists) f.delete();
  f.create();
  return f;
}

const drop = (f: File | null) => {
  try {
    if (f?.exists) f.delete();
  } catch {
    // The start-up sweep deletes it
  }
};

/**
 * The files to share, in order, for `server` (a checked export zip in `dir`) plus `entries`. The
 * server file is in the list unless the merged one replaces it.
 */
export async function addPhoneOnly(
  server: File,
  dir: Directory,
  baseName: string,
  entries: readonly Entry[],
  free: () => number = () => Paths.availableDiskSpace,
): Promise<{ files: File[]; outcome: PhoneOnlyOutcome }> {
  const stem = baseName.replace(/\.zip$/, '');
  let out: File | null = null;
  const sh = server.open();
  try {
    const { total, tail } = await tailOf(sh);
    const end = readEnd(tail, total);
    if (end === null) return { files: [server], outcome: 'skipped' };
    const adds = entriesBytes(entries);
    const merge = end !== 'zip64' && roomFor(end, entries.length, adds) && free() > total + adds + SPARE_BYTES;
    if (merge) {
      out = fresh(dir, `${stem}-with-phone.zip`);
      const oh = out.open();
      try {
        await mergeInto(sh, end, entries, oh);
      } finally {
        oh.close();
      }
      if (!(await isWholeZip(out))) throw new Error('zip: merged file failed its check');
      return { files: [out], outcome: 'added' };
    }
    if (free() <= adds + SPARE_BYTES) return { files: [server], outcome: 'skipped' };
    out = fresh(dir, `${stem}-phone-only.zip`);
    const oh = out.open();
    try {
      await writeZip(entries, oh);
    } finally {
      oh.close();
    }
    if (!(await isWholeZip(out))) throw new Error('zip: sibling file failed its check');
    return { files: [server, out], outcome: 'sibling' };
  } catch (e) {
    console.warn('export: the phone-only part could not be added', e instanceof Error ? e.name : 'error');
    drop(out);
    return { files: [server], outcome: 'skipped' };
  } finally {
    sh.close();
  }
}

async function isWholeZip(f: File): Promise<boolean> {
  const h = f.open();
  try {
    const { total, tail, head } = await tailOf(h);
    return isCompleteZipParts(head, tail, total);
  } finally {
    h.close();
  }
}
