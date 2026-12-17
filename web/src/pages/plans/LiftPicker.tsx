/**
 * The lift picker, in a Panel. Add: the whole catalogue, searched by name and filtered by body area;
 * it stays open so several lifts can be added in a row. Swap: only the lifts that fill the same
 * built-in slot (the plan's own swap list) or work the same body area.
 * A barbell compound asks first, as the app's picker does (copy: tierNote.barbell.*).
 */
import { useMemo, useState } from 'react';
import { ALL_LIFTS, BODY_AREA_LABEL, BODY_AREAS, CATALOGUE, liftInfo, type BodyArea, type Lift } from '../../data/gym';
import { Button, Input, Panel } from '../../ui/kit';
import { Icon } from '../../ui/Icon';

export type PickerMode = { kind: 'add'; dayName: string } | { kind: 'swap'; dayName: string; current: string };

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '');

export function LiftPicker({ mode, taken, onPick, onClose }: { mode: PickerMode | null; taken: readonly string[]; onPick: (id: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<BodyArea | 'all'>('all');
  const [asking, setAsking] = useState<Lift | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  const current = mode?.kind === 'swap' ? liftInfo(mode.current) : null;
  const pool = useMemo<{ title: string | null; lifts: Lift[] }[]>(() => {
    if (!mode) return [];
    if (mode.kind === 'swap') {
      const slot = current?.slot ?? null;
      const ar = current?.bodyArea ?? null;
      const same = slot ? ALL_LIFTS.filter((l) => l.id !== mode.current && l.slot === slot) : [];
      const sameIds = new Set(same.map((l) => l.id));
      const byArea = ar ? CATALOGUE.filter((l) => l.id !== mode.current && l.bodyArea === ar && !sameIds.has(l.id)) : [];
      return [
        { title: 'Built-in swaps for this lift', lifts: same },
        { title: ar ? `Other ${BODY_AREA_LABEL[ar].toLowerCase()} lifts` : 'Same body area', lifts: byArea },
      ];
    }
    return [{ title: null, lifts: [...CATALOGUE].sort((a, b) => a.name.localeCompare(b.name)) }];
  }, [mode, current]);

  const q = norm(query.trim());
  const groups = pool
    .map((g) => ({ ...g, lifts: g.lifts.filter((l) => (area === 'all' || l.bodyArea === area) && (!q || norm(`${l.name} ${l.equipment}`).includes(q))) }))
    .filter((g) => g.lifts.length);
  const count = groups.reduce((n, g) => n + g.lifts.length, 0);

  const close = () => {
    setQuery('');
    setArea('all');
    setAsking(null);
    setAdded([]);
    onClose();
  };
  const pick = (l: Lift, confirmed = false) => {
    if (l.tierNote && !confirmed) return setAsking(l);
    setAsking(null);
    onPick(l.id);
    if (mode?.kind === 'add') setAdded((a) => [...a, l.id]);
    else close();
  };

  return (
    <Panel
      open={mode !== null}
      onClose={close}
      title={mode?.kind === 'swap' ? `Swap ${current?.name ?? 'lift'}` : `Add a lift to ${mode?.dayName ?? 'the day'}`}
      wide
      footer={
        <>
          {mode?.kind === 'add' && added.length ? <span className="muted t-label pl-picker-count">{added.length === 1 ? '1 lift added' : `${added.length} lifts added`}</span> : null}
          <Button tone={mode?.kind === 'add' && added.length ? 'primary' : 'quiet'} onClick={close}>
            {mode?.kind === 'add' && added.length ? 'Done' : 'Close'}
          </Button>
        </>
      }
    >
      {mode?.kind === 'swap' ? <p className="muted">Its sets, reps, rest and progression stay. A start weight is cleared, since it means something else on another lift.</p> : null}
      <div className="pl-picker-tools">
        <label className="pl-search">
          <Icon name="search" size={18} />
          <span className="sr-only">Search lifts</span>
          <Input type="search" placeholder="Search lifts" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        </label>
        <div className="pl-areas" role="group" aria-label="Body area">
          {(['all', ...BODY_AREAS] as const).map((a) => (
            <button key={a} type="button" className="pl-area" aria-pressed={area === a} onClick={() => setArea(a)}>
              {a === 'all' ? 'All' : BODY_AREA_LABEL[a]}
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only" role="status">
        {count === 1 ? '1 lift' : `${count} lifts`}
      </p>
      {count === 0 ? (
        <div className="empty-state">
          <h3>{query ? `No lift matches “${query}”.` : 'No lifts here.'}</h3>
          <p>Try another word, or clear the filters.</p>
          <Button
            onClick={() => {
              setQuery('');
              setArea('all');
            }}
          >
            Clear filters
          </Button>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.title ?? 'all'} className="pl-picker-group" aria-label={g.title ?? 'Lifts'}>
            {g.title ? <h3 className="t-section">{g.title}</h3> : null}
            <ul className="pl-picker-list">
              {g.lifts.map((l) => {
                const inDay = taken.includes(l.id);
                const justAdded = added.includes(l.id);
                return (
                  <li key={l.id}>
                    <button type="button" className="pl-pick" disabled={inDay} onClick={() => pick(l)} aria-describedby={asking?.id === l.id ? `ask-${l.id}` : undefined}>
                      <span className="pl-pick-main">
                        <span className="title">{l.name}</span>
                        <span className="muted t-label">
                          {l.bodyArea ? BODY_AREA_LABEL[l.bodyArea] : 'Built-in plan'} · {l.equipment}
                        </span>
                      </span>
                      <span className="pl-pick-state t-label">{justAdded ? <><Icon name="check" size={16} /> Added</> : inDay ? 'In this day' : mode?.kind === 'swap' ? 'Swap' : 'Add'}</span>
                    </button>
                    {asking?.id === l.id ? (
                      <div className="pl-ask" id={`ask-${l.id}`} role="group" aria-label={`Before your first ${l.name}`}>
                        <p className="t-label">
                          <strong>Before your first {l.name}</strong>
                        </p>
                        <p>Start with the empty bar and add weight slowly. Skip it if it hurts. Machines build strength just as well.</p>
                        <p className="muted">Breathe out as you push or pull.</p>
                        <div className="toolbar">
                          <Button tone="primary" onClick={() => pick(l, true)}>
                            Add it
                          </Button>
                          <Button onClick={() => setAsking(null)}>Pick another</Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </Panel>
  );
}
