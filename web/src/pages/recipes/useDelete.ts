/**
 * Deleting one of your recipes (user-recipes.md §5): it leaves the favourites in the same action
 * (favourite first, so no Today chip points at nothing), then the row is tombstoned. Undo brings
 * both back. Meals logged from it keep their own numbers.
 */
import { useNavigate } from '@tanstack/react-router';
import { useToast } from '../../ui/kit';
import { useWrites } from '../../data/store';
import { usePrefs } from './data';
import { isMine, type R } from './logic';

export function useDeleteRecipe() {
  const writes = useWrites();
  const prefs = usePrefs();
  const toast = useToast();
  const navigate = useNavigate();
  return async (r: R, opts: { goTo?: '/recipes' } = {}) => {
    if (!isMine(r)) return;
    const wasFavourite = prefs.favourites.includes(r.documentId);
    try {
      if (wasFavourite) await prefs.setFavourite(r.documentId, false);
      await writes.remove('user-recipes', r.documentId);
    } catch (e) {
      toast.fail(e);
      return;
    }
    if (opts.goTo) void navigate({ to: opts.goTo });
    toast.toast(`${r.title} deleted`, {
      label: 'Undo',
      run: () =>
        void writes
          .restore('user-recipes', r.mine.row)
          .then(() => (wasFavourite ? prefs.setFavourite(r.documentId, true) : undefined))
          .then(() => toast.toast(`${r.title} is back`), toast.fail),
    });
  };
}
