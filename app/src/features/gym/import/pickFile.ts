/**
 * Picking an export (#955) with the system picker (no permission: Android's document picker). Per
 * Security's pre-check: CSV or text types only; the size is checked before anything is read; the
 * picker's cache copy is deleted when we're done, and a copy left by a crash is deleted at the next
 * start. Nothing from the file is logged.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import Storage from 'expo-sqlite/kv-store';

import { MAX_FILE_BYTES } from './group';

export const PICK_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv', 'text/plain'];
const PENDING_KEY = 'gym.importPending';

export type Picked = { text: string } | { error: 'too_large' | 'unreadable' } | null;

function drop(uri: string): void {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone
  }
  try {
    Storage.removeItemSync(PENDING_KEY);
  } catch {
    // Only the next start's sweep is affected
  }
}

/** At start: the picker copy a crash left behind, if any. */
export function sweepPickedCopy(): void {
  let uri: string | null = null;
  try {
    uri = Storage.getItemSync(PENDING_KEY);
  } catch {
    return;
  }
  if (uri) drop(uri);
}

/** Opens the picker; null when the user backs out. */
export async function pickExportFile(): Promise<Picked> {
  const res = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.[0]) return null;
  const { uri, size } = res.assets[0];
  try {
    Storage.setItemSync(PENDING_KEY, uri);
  } catch {
    // The finally below still deletes it
  }
  try {
    const file = new File(uri);
    const bytes = size ?? file.size ?? 0;
    if (bytes > MAX_FILE_BYTES) return { error: 'too_large' };
    const text = await file.text();
    return text.length > MAX_FILE_BYTES ? { error: 'too_large' } : { text };
  } catch {
    return { error: 'unreadable' };
  } finally {
    drop(uri);
  }
}
