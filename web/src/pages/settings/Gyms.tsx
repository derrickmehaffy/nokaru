import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Button, Empty, Field, Input, Panel, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { useRows, useWrites } from '../../data/store';
import { Switch } from './common';
import { PresetCards } from './GymEquipment';
import { CHECK_IN_WORD, MAX_GYMS, presetEquipment, presetSummary, todayLine, type GymRow, type PresetId } from './gymLogic';

/** My gyms words (app/src/features/gyms/copy.ts). */
export const G = {
  title: 'My gyms',
  sub: 'Where you train and what’s there. The plan picks each lift from the gym’s equipment.',
  empty: 'No gyms yet. The plan uses standard gym machines until you add one.',
  emptyCta: 'Add your gym',
  add: 'Add a gym',
  name: 'Name',
  namePlaceholder: 'e.g. "Downtown" or "Hotel"',
  nameError: 'Give it a name so you can tell it apart.',
  preset: "What's there",
  makeDefault: 'Make this my default',
  defaultSub: 'Sessions start here unless you pick another gym.',
  save: 'Save',
  limit: "You've reached 20 gyms. Delete one to add another.",
  defaultWord: 'Default',
} as const;

export function useGyms(): GymRow[] {
  return [...useRows<GymRow>('gyms')].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

export function GymsPage() {
  const gyms = useGyms();
  const [adding, setAdding] = useState(false);
  const full = gyms.length >= MAX_GYMS;
  const addBtn = (
    <Button tone="primary" icon="plus" disabled={full} onClick={() => setAdding(true)}>
      {G.add}
    </Button>
  );
  return (
    <>
      <PageHead title={G.title} sub={G.sub} actions={gyms.length ? addBtn : undefined} />
      {full ? <p className="note">{G.limit}</p> : null}
      {gyms.length === 0 ? (
        <section className="card" aria-label="Your gyms">
          <h2 className="sr-only">Your gyms</h2>
          <Empty
            title="No gyms yet"
            action={
              <Button tone="primary" icon="plus" onClick={() => setAdding(true)}>
                {G.emptyCta}
              </Button>
            }
          >
            {G.empty}
          </Empty>
        </section>
      ) : (
        <>
          <div className="card set-table-card set-wide-only">
            <table className="data">
              <caption className="sr-only">Your gyms</caption>
              <thead>
                <tr>
                  <th scope="col">Gym</th>
                  <th scope="col">What’s there</th>
                  <th scope="col">Today</th>
                  <th scope="col">Check in</th>
                </tr>
              </thead>
              <tbody>
                {gyms.map((g) => (
                  <tr key={g.documentId}>
                    <td>
                      <Link to="/settings/gyms/$id" params={{ id: g.documentId }} className="set-gym-link">
                        {g.name}
                      </Link>
                      {g.isDefault ? <span className="chip gold set-chip">{G.defaultWord}</span> : null}
                      {g.location ? <div className="muted t-caption">{g.location}</div> : null}
                    </td>
                    <td>{presetSummary(g)}</td>
                    <td>{todayLine(g.hours) ?? <span className="muted">No hours</span>}</td>
                    <td>{g.checkIn ? CHECK_IN_WORD[g.checkIn] : <span className="muted">Not set</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="card list set-narrow-only">
            {gyms.map((g) => (
              <li key={g.documentId}>
                <Link to="/settings/gyms/$id" params={{ id: g.documentId }} className="row-link set-gym-row">
                  <div className="main-col">
                    <div className="title">
                      {g.name}
                      {g.isDefault ? <span className="chip gold set-chip">{G.defaultWord}</span> : null}
                    </div>
                    <div className="sub">{[presetSummary(g), todayLine(g.hours)].filter(Boolean).join(' · ')}</div>
                  </div>
                  <Icon name="chevron" size={18} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {adding ? <AddGymPanel first={gyms.length === 0} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

/** Add a gym (AddGymScreen): a name, what's there (big-box pre-picked) and the default switch. */
function AddGymPanel({ first, onClose }: { first: boolean; onClose: () => void }) {
  const { create, reload } = useWrites();
  const { toast, fail } = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [preset, setPreset] = useState<PresetId>('big-box');
  const [isDefault, setDefault] = useState(first);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameOk = name.trim().length > 0 && name.trim().length <= 80;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setTried(true);
    if (!nameOk) return;
    setBusy(true);
    try {
      const row = await create('gyms', { name: name.trim(), preset, equipment: presetEquipment(preset), isDefault });
      if (isDefault) void reload('gyms');
      toast(`${name.trim()} added`);
      onClose();
      void navigate({ to: '/settings/gyms/$id', params: { id: row.documentId } });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      open
      wide
      onClose={onClose}
      title={G.add}
      footer={
        <>
          <Button tone="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button tone="primary" busy={busy} onClick={() => void submit()}>
            {G.save}
          </Button>
        </>
      }
    >
      <form className="set-stack" onSubmit={submit} noValidate>
        <Field label={G.name} error={tried && !nameOk ? G.nameError : null}>
          {(a) => <Input {...a} value={name} maxLength={80} placeholder={G.namePlaceholder} onChange={(e) => setName(e.target.value)} autoFocus />}
        </Field>
        <PresetCards legend={G.preset} value={preset} onChange={setPreset} />
        <Switch label={G.makeDefault} sub={G.defaultSub} checked={isDefault} onChange={setDefault} />
        <button type="submit" hidden />
      </form>
    </Panel>
  );
}
