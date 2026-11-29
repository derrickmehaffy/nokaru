/**
 * What every gym editor shares: Save writes one local update (row plus outbox op, never
 * awaiting the network) and closes; a refusal (a 400 the local checks didn't catch)
 * keeps the form open with gyms.saveFailed.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts } from '@/theme/type';
import { gymsCopy } from '../copy';
import { updateGym, type GymPatch } from '../data';
import type { GymRow } from '../schema';

export interface EditorProps {
  gym: GymRow;
  /** Close the editor (after a save, or Back). */
  onDone: () => void;
}

/** Saves a patch; returns the field the server named, or a general problem, on refusal. */
export function useGymSave(gym: GymRow, onDone: () => void) {
  const db = useDb();
  const [failed, setFailed] = useState<{ path: string | null } | null>(null);
  const save = (patch: GymPatch) => {
    try {
      updateGym(db, gym.clientId, patch);
    } catch (e) {
      const issue = e instanceof ApiError ? (e.issues ?? [])[0] : undefined;
      const path = (issue as { path?: unknown[] } | undefined)?.path?.[0];
      setFailed({ path: typeof path === 'string' ? path : null });
      return;
    }
    setFailed(null);
    onDone();
  };
  return { save, failed, clearFailed: () => setFailed(null) };
}

export function SaveFailed({ message = gymsCopy['gyms.saveFailed'] }: { message?: string }) {
  const { t } = useTheme();
  return (
    <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
      {message}
    </Text>
  );
}

export function SaveButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  return <Button title={gymsCopy['gyms.save']} onPress={onPress} disabled={disabled} />;
}

/** Trimmed text, or null for blank. */
export const textOrNull = (v: string): string | null => (v.trim().length > 0 ? v.trim() : null);
