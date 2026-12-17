/**
 * The session review's card for an Edit sets save the server refused as stale (staleEdits.ts,
 * gym.md workout-sessions `setsRev`): the sets changed after the edit was opened (Claude, or another
 * phone), so the user's changes weren't saved and the screen shows the newer sets. It never writes
 * over them on its own:
 *  - **Edit sets:** opens the edit on the newer sets, to redo the change there (saving it clears this);
 *  - **Keep mine:** sends the user's sets again, on the newer revision: their explicit choice;
 *  - **Dismiss:** forgets the edit; the newer sets stay.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { serverHasSetsPrecondition } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { copy, fmt } from './copy';
import { notifySessionsChanged } from './data';
import { clockLabel } from './review';
import type { WorkoutSessionRow } from './schema';
import { dropStaleEdit, useStaleEdit } from './staleEdits';
import { GymButton } from './ui';

export function StaleEditCard({
  db,
  row,
  tz,
  h24,
  onEdit,
}: {
  db: Db;
  row: Pick<WorkoutSessionRow, 'clientId' | 'documentId' | 'setsRev'>;
  tz: string;
  h24: boolean;
  /** Edit sets on the newer sets. */
  onEdit: () => void;
}) {
  const { t } = useTheme();
  const stale = useStaleEdit(row.clientId);
  const [failed, setFailed] = useState(false);
  if (!stale) return null;

  const keepMine = async () => {
    try {
      // On the revision the phone now has: the user chose to replace the newer sets
      // Null is the server's 0, as Edit sets sends it (sessionEdit.ts)
      const base = serverHasSetsPrecondition() && row.documentId ? { ifSetsRev: row.setsRev ?? 0 } : {};
      await enqueue(db, { entity: 'workout_sessions', clientId: row.clientId, op: 'update', payload: { sets: stale.sets, ...base } });
      dropStaleEdit(row.clientId);
      notifySessionsChanged();
    } catch {
      setFailed(true);
    }
  };

  return (
    <View testID="stale-edit" accessibilityLiveRegion="polite" style={[styles.card, { backgroundColor: t.surface, borderColor: t.accent }]}>
      <Text accessibilityRole="header" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {copy['edit.stale.title']}
      </Text>
      <Text style={[body, { color: t.text }]}>{fmt('edit.stale.body', { time: clockLabel(stale.at, tz, h24) })}</Text>
      {failed ? (
        <Text testID="stale-edit-failed" style={[body, { color: t.text }]}>
          {copy['edit.stale.failed']}
        </Text>
      ) : null}
      <GymButton testID="stale-edit-review" icon="edit" label={copy['edit.open']} accessibilityHint={copy['edit.stale.review.hint']} onPress={onEdit} />
      <GymButton testID="stale-edit-keep" label={copy['edit.stale.keep']} accessibilityHint={copy['edit.stale.keep.hint']} onPress={() => void keepMine()} />
      <GymButton testID="stale-edit-dismiss" label={copy['edit.stale.dismiss']} accessibilityHint={copy['edit.stale.dismiss.hint']} onPress={() => dropStaleEdit(row.clientId)} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 14, gap: 8, borderWidth: 1 },
});
