/**
 * Delete a gym (brief §6.1), from the list's menu or the detail screen. It asks first:
 *  - gyms.delete.confirm normally;
 *  - gyms.delete.inUse when the open session is at this gym. The session keeps its
 *    gymId and saves normally (the contract keeps a dangling gymId as sent).
 *
 * "In use" means the open session's draft names this gym, by clientId or documentId.
 * The draft carries a gym from group G on; until then nothing sets it, so this always
 * asks gyms.delete.confirm in practice.
 *
 * The confirm is the primary button, so it is the clear choice in the sheet; there is
 * no red and no warning icon (spec §15).
 */
import { Text } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { openSessionGymRef } from '@/features/gym/draft';
import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { gfmt, gymsCopy } from './copy';
import { deleteGym } from './data';
import { noticeDefaultMoved } from './notice';
import type { GymRow } from './schema';

/** Whether the open session is at this gym. */
export function gymInUse(gym: Pick<GymRow, 'clientId' | 'documentId'>): boolean {
  const ref = openSessionGymRef();
  return ref !== null && (ref === gym.clientId || (gym.documentId !== null && ref === gym.documentId));
}

export function DeleteGymSheet({
  gym,
  anchor,
  inner,
  onClose,
  onDeleted,
}: {
  /** The gym to delete; null keeps the sheet closed. */
  gym: GymRow | null;
  anchor?: { x: number; y: number };
  inner: 'anchored' | 'side';
  onClose: () => void;
  /** After the tombstone is written (navigation is the caller's). */
  onDeleted: (gym: GymRow) => void;
}) {
  const { t } = useTheme();
  const db = useDb();
  const inUse = gym ? gymInUse(gym) : false;
  const question = gym ? gfmt(inUse ? 'gyms.delete.inUse' : 'gyms.delete.confirm', { gym: gym.name }) : '';
  const remove = () => {
    if (!gym) return;
    const { promoted } = deleteGym(db, gym.clientId);
    onClose();
    noticeDefaultMoved(promoted);
    onDeleted(gym);
  };
  return (
    <AdaptiveSheet open={!!gym} onClose={onClose} cover="bottom" inner={inner} anchor={anchor} title={gym?.name ?? ''} testID="gym-delete">
      {gym ? (
        <>
          <Text style={[body, { color: t.text }]}>{question}</Text>
          <Button variant="primary" icon="delete" title={gymsCopy['gyms.delete.yes']} onPress={remove} />
          <Button variant="plain" title={gymsCopy['gyms.delete.no']} onPress={onClose} />
        </>
      ) : null}
    </AdaptiveSheet>
  );
}
