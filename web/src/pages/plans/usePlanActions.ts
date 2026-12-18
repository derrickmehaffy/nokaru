/**
 * The plan actions the list and the full view share: duplicate, delete with Undo, make active.
 * Every write goes through the mock API (usePlanWrites) and reports through the toast.
 */
import { useNavigate } from '@tanstack/react-router';
import { usePlanWrites } from '../../data/plans/mockApi';
import type { TrainingPlan } from '../../data/plans/contract';
import { useToast } from '../../ui/kit';
import { copyOf } from './planHelpers';

export function usePlanActions() {
  const { create, update, remove, restore } = usePlanWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();

  const duplicate = async (p: TrainingPlan, open = false) => {
    try {
      const row = await create.mutateAsync(copyOf(p));
      toast(`Plan duplicated: ${row.name}`, open ? undefined : { label: 'Open', run: () => void navigate({ to: '/plans/$id', params: { id: row.documentId } }) });
      if (open) void navigate({ to: '/plans/$id', params: { id: row.documentId } });
    } catch (e) {
      fail(e);
    }
  };

  /** Deletes at once and offers Undo, which brings the same plan back (same id and revision, and its active mark). */
  const del = async (p: TrainingPlan, after?: () => void) => {
    try {
      await remove.mutateAsync(p.documentId);
      after?.();
      toast(`Plan deleted: ${p.name}`, {
        label: 'Undo',
        run: () => {
          restore
            .mutateAsync(p.documentId)
            .then(async (row) => {
              if (p.active) await update.mutateAsync({ id: row.documentId, patch: { active: true } });
              toast(`Plan restored: ${row.name}`, { label: 'Open', run: () => void navigate({ to: '/plans/$id', params: { id: row.documentId } }) });
            })
            .catch(fail);
        },
      });
    } catch (e) {
      fail(e);
    }
  };

  const setActive = async (p: TrainingPlan, active: boolean, previous: TrainingPlan | undefined) => {
    try {
      await update.mutateAsync({ id: p.documentId, patch: { active } });
      toast(active ? `${p.name} is the active plan` : `${p.name} is no longer active`, {
        label: 'Undo',
        run: () => {
          const back = active && previous ? update.mutateAsync({ id: previous.documentId, patch: { active: true } }) : update.mutateAsync({ id: p.documentId, patch: { active: !active } });
          back.catch(fail);
        },
      });
    } catch (e) {
      fail(e);
    }
  };

  return { duplicate, del, setActive, busy: create.isPending || update.isPending || remove.isPending };
}
