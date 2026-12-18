import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Empty, Loading, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { api } from '../../data/api';
import { Section, useProfile, useProfilePatch } from './common';

type Title = { documentId: string; title: string };

/** The library titles for some recipe ids (public, no sign-in needed). */
function useTitles(ids: string[]) {
  return useQuery({
    queryKey: ['settings', 'recipe-titles', [...ids].sort()],
    enabled: ids.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const q = new URLSearchParams({ 'fields[0]': 'documentId', 'fields[1]': 'title', 'pagination[limit]': '100' });
      ids.slice(0, 100).forEach((id, i) => q.set(`filters[documentId][$in][${i}]`, id));
      const res = await api<{ data: Title[] }>('GET', `/api/recipes?${q}`, undefined, { auth: false });
      return new Map(res.data.map((r) => [r.documentId, r.title]));
    },
  });
}

/** Settings › Hidden recipes (REC-04): the "Not for me" recipes, each with Restore. */
export function HiddenRecipesPage() {
  const profile = useProfile();
  const patch = useProfilePatch();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const hidden = profile?.hiddenRecipes ?? [];
  const titles = useTitles(hidden);

  const setHidden = (next: string[]) => patch({ hiddenRecipes: next });
  const restoreOne = async (id: string, title: string) => {
    setBusy(id);
    try {
      await setHidden(hidden.filter((x) => x !== id));
      toast(`${title} is back in Recipes`, {
        label: 'Undo',
        run: () => void setHidden([...(profile?.hiddenRecipes ?? []).filter((x) => x !== id), id]).catch(fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  if (!profile) return <Loading />;
  return (
    <>
      <PageHead title="Hidden recipes" sub="Recipes you marked “Not for me”. Restore one to see it in Recipes again." />
      <Section title={hidden.length ? `${hidden.length} hidden` : 'Hidden'}>
        {hidden.length === 0 ? (
          <Empty title="Nothing hidden">Mark a recipe “Not for me” in Recipes to hide it from the library.</Empty>
        ) : titles.isPending ? (
          <Loading label="Loading recipe names" />
        ) : (
          <ul className="list">
            {hidden.map((id) => {
              const title = titles.data?.get(id) ?? 'A recipe no longer in the library';
              return (
                <li key={id} className="set-row">
                  <div className="main-col">
                    <div className="title">{title}</div>
                  </div>
                  <Button aria-label={`Restore ${title}`} busy={busy === id} onClick={() => void restoreOne(id, title)}>
                    Restore
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </>
  );
}
