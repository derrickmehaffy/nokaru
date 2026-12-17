import { useState } from 'react';
import { Button, Empty, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { useAppConfig, useRows, useWrites } from '../../data/store';
import { BODY_AREA_LABEL, liftInfo, weightBasisOf, weightBasisText } from '../../data/gym';
import { formatMedium } from '../../data/dates';
import type { Row } from '../../data/api';
import { Section } from './common';

/** app/src/features/gym/AddedLiftsScreen.tsx */
export const addedLiftsCopy = {
  title: 'Added lifts',
  intro: 'Lifts you kept are added to every plan session, after the plan lifts.',
  empty: 'Lifts you choose to keep appear here.',
  emptyHow: 'Add a lift during a session on Move and choose to keep it.',
  stop: 'Stop adding this',
  stopped: (name: string) => `${name} won't be added to your sessions`,
  gone: 'A lift no longer in the library',
  rowSub: (n: number) => (n === 0 ? 'None yet' : `${n} added to every session`),
  off: 'Added lifts need a newer Nokaru server.',
} as const;

type Kept = Row & { exerciseId: string; addedAt: string };

/** A kept lift's catalogue name and what's under it ("Chest · per dumbbell"). */
function label(exerciseId: string): { name: string; sub: string | null } {
  const l = liftInfo(exerciseId);
  if (!l || !l.inCatalogue) return { name: l?.name ?? addedLiftsCopy.gone, sub: null };
  const area = l.bodyArea ? BODY_AREA_LABEL[l.bodyArea] : null;
  const basis = weightBasisText(weightBasisOf(exerciseId, undefined));
  return { name: l.name, sub: [area, basis].filter(Boolean).join(' · ') || null };
}

export function AddedLiftsPage() {
  const cfg = useAppConfig();
  const rows = useRows<Kept>('kept-lifts');
  const { remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const kept = [...rows].sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1));

  const stop = async (row: Kept) => {
    const { name } = label(row.exerciseId);
    setBusy(row.documentId);
    try {
      await remove('kept-lifts', row.documentId);
      toast(addedLiftsCopy.stopped(name), {
        label: 'Undo',
        run: () => void restore('kept-lifts', row).then(() => toast(`${name} is added again`), fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead title={addedLiftsCopy.title} sub={addedLiftsCopy.intro} />
      {cfg.liftLibrary !== true ? <p className="note">{addedLiftsCopy.off}</p> : null}
      <Section title={kept.length ? `${kept.length} kept` : "Kept lifts"}>
        {kept.length === 0 ? (
          <Empty title={addedLiftsCopy.empty}>{addedLiftsCopy.emptyHow}</Empty>
        ) : (
          <ul className="list">
            {kept.map((row) => {
              const { name, sub } = label(row.exerciseId);
              return (
                <li key={row.documentId} className="set-row">
                  <div className="main-col">
                    <div className="title">{name}</div>
                    <div className="sub">{[sub, `Kept ${formatMedium(row.addedAt.slice(0, 10))}`].filter(Boolean).join(' · ')}</div>
                  </div>
                  <Button tone="ghost" aria-label={`${addedLiftsCopy.stop}: ${name}`} busy={busy === row.documentId} onClick={() => void stop(row)}>
                    {addedLiftsCopy.stop}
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
