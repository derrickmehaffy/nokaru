/**
 * /move/library: the whole lift library (EXERCISE_LIBRARY.catalog), by body area with a search: each
 * lift's cues, equipment and common mistake, whether the user's gym can do it (canDo), and the kept
 * lifts (gym.md "Kept lifts"): keep one for later sessions, or stop adding it.
 */
import { useMemo, useState } from 'react';
import { canDo, PRESETS, type EquipmentProfileValue } from '@nokaru/shared/gym';
import { MAX_KEPT_LIFTS } from '@nokaru/shared/schemas';
import { ApiError } from '../../data/api';
import { BODY_AREAS, BODY_AREA_LABEL, CATALOGUE, liftInfo, type BodyArea, type Lift } from '../../data/gym';
import { useWrites } from '../../data/store';
import { Button, ButtonLink, Empty, Input, Loading, Panel, Select, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { copy, fmt } from './copy';
import { isSlot } from './draft';
import { fold, matches, missingEquipment } from './LiftPicker';
import type { GymRow } from './rules';
import { useMoveData, usePhone, type KeptRow } from './useMove';
import './move.css';

type SortKey = 'name' | 'area' | 'equipment' | 'here';
const AREA_ORDER = new Map(BODY_AREAS.map((a, i) => [a, i]));

export function LibraryPage() {
  const m = useMoveData();
  const { create, remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const phone = usePhone();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<BodyArea | 'all'>('all');
  const [onlyHere, setOnlyHere] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'area', dir: 1 });
  const [open, setOpen] = useState<string | null>(null);
  const [gymPick, setGymPick] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const live = m.gyms.filter((x) => !(x as { deletedAt?: string | null }).deletedAt);
  const gym: GymRow | null = (gymPick ? live.find((x) => x.documentId === gymPick) : null) ?? m.defaultGym;
  const equipment = (gym?.equipment ?? PRESETS['big-box']) as EquipmentProfileValue;
  const gymName = gym?.name ?? 'a typical big gym';
  const keptBy = new Map(m.keptRows.map((r) => [r.exerciseId, r]));

  const rows = useMemo(() => {
    const words = fold(query).split(' ').filter(Boolean);
    const list = CATALOGUE.filter((l) => (area === 'all' || l.bodyArea === area) && matches(l, words) && (!onlyHere || canDo(equipment, l.id)));
    const val = (l: Lift): string | number => {
      if (sort.key === 'area') return (AREA_ORDER.get(l.bodyArea!) ?? 9) * 1000;
      if (sort.key === 'equipment') return l.equipment.toLowerCase();
      if (sort.key === 'here') return canDo(equipment, l.id) ? 0 : 1;
      return l.name.toLowerCase();
    };
    return [...list].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x < y) return -sort.dir;
      if (x > y) return sort.dir;
      return a.name.localeCompare(b.name);
    });
  }, [query, area, onlyHere, sort, equipment]);

  if (m.load.status === 'loading') return <Loading label="Loading the lift library" />;

  const keep = async (id: string) => {
    if (m.keptRows.length >= MAX_KEPT_LIFTS) return toast(copy['keep.full']);
    setBusy(id);
    try {
      await create('kept-lifts', { exerciseId: id, addedAt: new Date().toISOString() });
      toast(fmt('keep.kept', { lift: liftInfo(id)?.name ?? id }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'too_many_kept_lifts') toast(copy['keep.full']);
      else fail(e);
    } finally {
      setBusy(null);
    }
  };
  const stop = async (row: KeptRow) => {
    setBusy(row.exerciseId);
    try {
      await remove('kept-lifts', row.documentId);
      toast(fmt('lift.menu.stopAdding.done', { lift: liftInfo(row.exerciseId)?.name ?? row.exerciseId }), { label: 'Undo', run: () => void restore('kept-lifts', row).catch(fail) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const sortBtn = (key: SortKey, label: string) => (
    <button type="button" className="mv-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
      {label}
      <span aria-hidden="true">{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</span>
    </button>
  );
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined);
  const openLift = open ? liftInfo(open) : null;
  const keptList = [...m.keptRows].sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1));

  const keepButton = (l: Lift) => {
    if (!m.liftLibrary || isSlot(l.id)) return null;
    const row = keptBy.get(l.id);
    return row ? (
      <Button tone="ghost" busy={busy === l.id} onClick={() => void stop(row)} aria-label={`Stop adding ${l.name}`}>
        {copy['lift.menu.stopAdding']}
      </Button>
    ) : (
      <Button busy={busy === l.id} onClick={() => void keep(l.id)} aria-label={`Keep ${l.name} for later sessions`}>
        Keep
      </Button>
    );
  };

  return (
    <div className="mv-page">
      <PageHead title="Lift library" sub={`${CATALOGUE.length} lifts, with how to do each one and whether ${gymName} can.`} actions={<ButtonLink to="/move" icon="back">Back to Move</ButtonLink>} />
      <div className="split">
        <section className="card" aria-labelledby="lib-h">
          <h2 id="lib-h" className="sr-only">
            Lifts
          </h2>
          <div className="mv-lib-filters">
            <Input type="search" aria-label="Search lifts" placeholder="Search lifts" value={query} onChange={(e) => setQuery(e.target.value)} />
            {live.length > 1 ? (
              <Select aria-label="Gym" value={gym?.documentId ?? ''} onChange={(e) => setGymPick(e.target.value || null)}>
                {live.map((x) => (
                  <option key={x.documentId} value={x.documentId}>
                    {x.name}
                  </option>
                ))}
              </Select>
            ) : null}
            <label className="mv-check">
              <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
              Only lifts {gymName} can do
            </label>
          </div>
          <div className="mv-chips" role="group" aria-label="Body area">
            {(['all', ...BODY_AREAS] as const).map((a) => (
              <button key={a} type="button" aria-pressed={area === a} onClick={() => setArea(a)}>
                {a === 'all' ? 'All' : BODY_AREA_LABEL[a]}
              </button>
            ))}
          </div>
          <p className="t-caption muted" role="status">
            {rows.length} {rows.length === 1 ? 'lift' : 'lifts'}
          </p>
          {rows.length === 0 ? (
            <Empty title="No lift matches" action={<Button onClick={() => { setQuery(''); setArea('all'); setOnlyHere(false); }}>Clear filters</Button>}>
              Try another word, or clear the filters.
            </Empty>
          ) : phone ? (
            <ul className="list">
              {rows.map((l) => (
                <li key={l.id}>
                  <button type="button" className="mv-lib-row" onClick={() => setOpen(l.id)}>
                    <span className="title">{l.name}</span>
                    <span className="sub">
                      {BODY_AREA_LABEL[l.bodyArea!]} · {l.equipment}
                    </span>
                    <span className="sub">{canDo(equipment, l.id) ? `Can do at ${gymName}` : `Not set up at ${gymName}`}{keptBy.has(l.id) ? ' · Kept' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="table-wrap">
              <table className="data middle">
                <caption className="sr-only">Lift library, sortable</caption>
                <thead>
                  <tr>
                    <th scope="col" aria-sort={ariaSort('name')}>{sortBtn('name', 'Lift')}</th>
                    <th scope="col" aria-sort={ariaSort('area')}>{sortBtn('area', 'Body area')}</th>
                    <th scope="col" aria-sort={ariaSort('equipment')}>{sortBtn('equipment', 'Equipment')}</th>
                    <th scope="col" aria-sort={ariaSort('here')}>{sortBtn('here', `At ${gym ? 'your gym' : 'a gym'}`)}</th>
                    <th scope="col">
                      <span className="sr-only">Keep</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((l) => {
                    const ok = canDo(equipment, l.id);
                    return (
                      <tr key={l.id}>
                        <td>
                          <button type="button" className="mv-link" onClick={() => setOpen(l.id)}>
                            {l.name}
                          </button>
                          {l.tierNote ? <span className="t-caption muted mv-block">Asks first: barbell</span> : null}
                        </td>
                        <td>{BODY_AREA_LABEL[l.bodyArea!]}</td>
                        <td className="mv-equip">{l.equipment}</td>
                        <td>{ok ? <span className="chip accent">Can do</span> : <span className="chip">Not set up</span>}</td>
                        <td className="r">{keepButton(l)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card sticky" aria-labelledby="kept-h">
          <div className="card-head">
            <h2 id="kept-h">Kept lifts</h2>
            <span className="t-caption muted num">
              {keptList.length} of {MAX_KEPT_LIFTS}
            </span>
          </div>
          {!m.liftLibrary ? (
            <p className="muted">Kept lifts aren’t on for this server yet.</p>
          ) : keptList.length === 0 ? (
            <p className="muted">Lifts you keep come into every session after the plan’s six, with the plan’s sets. Keep one from the list, or from Add a lift in a workout.</p>
          ) : (
            <ul className="list">
              {keptList.map((r) => {
                const l = liftInfo(r.exerciseId);
                const ok = canDo(equipment, r.exerciseId);
                return (
                  <li key={r.documentId}>
                    <div className="main-col">
                      <button type="button" className="mv-link title" onClick={() => setOpen(r.exerciseId)}>
                        {l?.name ?? r.exerciseId}
                      </button>
                      <div className="sub">{ok ? `Can do at ${gymName}` : fmt('lift.notSetUp', { gym: gymName })}</div>
                    </div>
                    <Button tone="ghost" busy={busy === r.exerciseId} onClick={() => void stop(r)} aria-label={`Stop adding ${l?.name ?? r.exerciseId}`}>
                      Stop adding
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <Panel open={openLift !== null} onClose={() => setOpen(null)} title={openLift?.name ?? ''} footer={openLift ? keepButton(openLift) : null}>
        {openLift ? (
          <>
            <p className="muted">
              {openLift.bodyArea ? BODY_AREA_LABEL[openLift.bodyArea] : ''} · {openLift.repRange.join('–')} reps · {openLift.equipment}
            </p>
            {canDo(equipment, openLift.id) ? (
              <p className="note">{gymName} can do this.</p>
            ) : (
              <p className="note">Not set up at {gymName}. Needs: {missingEquipment(equipment, openLift.id).join(', ').toLowerCase() || 'more equipment'}.</p>
            )}
            {openLift.cues.length ? (
              <section aria-labelledby="lib-cues">
                <h3 id="lib-cues" className="t-title">
                  How to do it
                </h3>
                <ol className="mv-cues">
                  {openLift.cues.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ol>
              </section>
            ) : null}
            {openLift.commonMistake ? (
              <section aria-labelledby="lib-mistake">
                <h3 id="lib-mistake" className="t-title">
                  Common mistake
                </h3>
                <p>{openLift.commonMistake}</p>
              </section>
            ) : null}
            {openLift.tierNote ? (
              <section aria-labelledby="lib-tier">
                <h3 id="lib-tier" className="t-title">
                  {fmt('tierNote.barbell.title', { lift: openLift.name })}
                </h3>
                <p>{copy['tierNote.barbell.body']}</p>
              </section>
            ) : null}
            {isSlot(openLift.id) ? <p className="t-caption muted">One of the plan’s own lifts: it’s in every session already.</p> : null}
          </>
        ) : null}
      </Panel>
    </div>
  );
}
