/**
 * Planning: the part of Nokaru that's better on a big screen (design spec §1.3–1.4). A workout plan
 * builder and a menu builder. Prototype only: everything lives in this tab's memory, nothing is
 * saved or sent. Publishing a plan to the app is server work (docs/server-proposal.md, W2/W3).
 */
import { useMemo, useState } from 'react';
import { EXERCISE_LIBRARY } from '@nokaru/shared/gym/library';
import { muscleMapFor, COUNTED_MUSCLE_GROUPS } from '@nokaru/shared/gym/muscles';
import { useData } from '../data/DataContext';
import { dishCatalogue, type CatalogueDish } from '../data/sample';
import { SLOTS, type Slot } from '../data/types';
import { Icon } from '../ui/Icon';
import { Card, Meter, PageHead, Seg, fmtInt } from '../ui/parts';
import { MUSCLE_LABEL } from './Gym';

type Tab = 'plan' | 'menu';

export function Plan() {
  const [tab, setTab] = useState<Tab>('plan');
  return (
    <>
      <PageHead
        title="Plan"
        sub="Build on a big screen; the app runs it."
        actions={
          <Seg
            label="What to plan"
            options={[
              { value: 'plan', label: 'Workout plan' },
              { value: 'menu', label: 'Menus' },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
      />
      <p className="note" style={{ marginTop: 0 }}>
        A prototype: what you change here stays in this browser tab and isn’t saved or sent to the app.
      </p>
      <div style={{ height: 16 }} />
      {tab === 'plan' ? <PlanBuilder /> : <MenuBuilder />}
    </>
  );
}

// ---------------- workout plan ----------------

type LibEx = (typeof EXERCISE_LIBRARY.exercises)[number];
const STRENGTH = (EXERCISE_LIBRARY.exercises as readonly LibEx[]).filter((e) => e.category === 'strength');
const CHOICES = STRENGTH.flatMap((e) => [{ id: e.id, name: e.name, group: e.name }, ...e.swaps.map((s) => ({ id: s.id, name: s.name, group: e.name }))]);
const NAME = new Map<string, string>(CHOICES.map((c) => [c.id, c.name]));

interface SlotSpec {
  key: number;
  exerciseId: string;
  sets: number;
  repLo: number;
  repHi: number;
  restSec: number;
}
interface Template {
  id: string;
  name: string;
  slots: SlotSpec[];
}

let keySeq = 1;
const builtIn = (): Template => ({
  id: 'A',
  name: 'Full body A',
  slots: STRENGTH.map((e) => ({
    key: keySeq++,
    exerciseId: e.id,
    sets: e.id === 'shoulder-press' ? 2 : 3,
    repLo: (e as unknown as { repRange?: readonly number[] }).repRange?.[0] ?? 10,
    repHi: (e as unknown as { repRange?: readonly number[] }).repRange?.[1] ?? 12,
    restSec: (e as unknown as { restSeconds?: number }).restSeconds ?? 90,
  })),
});

const WEEKS = 12;

function PlanBuilder() {
  const [name, setName] = useState('Twelve weeks, full body');
  const [perWeek, setPerWeek] = useState(3);
  const [templates, setTemplates] = useState<Template[]>(() => {
    const a = builtIn();
    const b: Template = {
      id: 'B',
      name: 'Full body B',
      slots: a.slots.map((s) => ({ ...s, key: keySeq++, exerciseId: s.exerciseId === 'chest-press' ? 'db-bench' : s.exerciseId === 'seated-row' ? 'cable-row' : s.exerciseId === 'leg-press' ? 'goblet-squat' : s.exerciseId })),
    };
    return [a, b];
  });
  const [weeks, setWeeks] = useState<{ label: string; sessions: string[] }[]>(() =>
    [...Array(WEEKS).keys()].map((i) => ({ label: (i + 1) % 4 === 0 ? 'Lighter week' : '', sessions: [0, 1, 2].map((j) => ((i + j) % 2 === 0 ? 'A' : 'B')) })),
  );
  const [editing, setEditing] = useState('A');
  const tpl = templates.find((t) => t.id === editing) ?? templates[0];

  const updateTpl = (f: (t: Template) => Template) => setTemplates((ts) => ts.map((t) => (t.id === tpl.id ? f(t) : t)));
  const updateSlot = (key: number, patch: Partial<SlotSpec>) => updateTpl((t) => ({ ...t, slots: t.slots.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
  const move = (key: number, by: number) =>
    updateTpl((t) => {
      const i = t.slots.findIndex((s) => s.key === key);
      const j = i + by;
      if (j < 0 || j >= t.slots.length) return t;
      const slots = [...t.slots];
      [slots[i], slots[j]] = [slots[j], slots[i]];
      return { ...t, slots };
    });

  const setPer = (n: number) => {
    setPerWeek(n);
    setWeeks((ws) => ws.map((w) => ({ ...w, sessions: [...Array(n).keys()].map((j) => w.sessions[j] ?? templates[j % templates.length].id) })));
  };

  // Weekly hard sets per muscle for one ordinary week (week 1), from the templates.
  const volume = useMemo(() => {
    const totals = new Map<string, number>(COUNTED_MUSCLE_GROUPS.map((g) => [g, 0]));
    for (const id of weeks[0].sessions) {
      const t = templates.find((x) => x.id === id);
      for (const s of t?.slots ?? []) {
        const m = muscleMapFor(s.exerciseId);
        m?.primary.forEach((g) => totals.has(g) && totals.set(g, totals.get(g)! + s.sets));
        m?.secondary.forEach((g) => totals.has(g) && totals.set(g, totals.get(g)! + s.sets / 2));
      }
    }
    return [...totals.entries()];
  }, [weeks, templates]);
  const sessionSets = tpl.slots.reduce((s, x) => s + x.sets, 0);

  return (
    <div className="grid">
      <Card title="Plan" className="span-12">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label htmlFor="plan-name">Name</label>
            <input id="plan-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </div>
          <div className="field">
            <label htmlFor="per-week">Sessions a week</label>
            <select id="per-week" value={perWeek} onChange={(e) => setPer(Number(e.target.value))}>
              {[2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn primary" disabled title="Needs the plan types on the server (W3)">
            Send to the app
          </button>
        </div>
        <p className="t-caption muted" style={{ margin: '10px 0 0' }}>
          Started from Nokaru’s built-in beginner plan. Starting weights always come from the app: it suggests from your own history, and its safety rules (lighter days, stop signs, “something hurt”) still apply.
        </p>
      </Card>

      <Card title="Week map" className="span-12">
        <div className="table-wrap" tabIndex={0}>
          <table className="data middle">
            <caption className="sr-only">Which session template each workout of each week uses</caption>
            <thead>
              <tr>
                <th scope="col">Week</th>
                {[...Array(perWeek).keys()].map((j) => (
                  <th key={j} scope="col">
                    Session {j + 1}
                  </th>
                ))}
                <th scope="col">Label</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w, i) => (
                <tr key={i}>
                  <th scope="row" style={{ color: 'var(--text)', fontSize: 14, textTransform: 'none', letterSpacing: 0 }}>
                    {i + 1}
                  </th>
                  {w.sessions.map((sid, j) => (
                    <td key={j}>
                      <select
                        aria-label={`Week ${i + 1}, session ${j + 1}`}
                        value={sid}
                        onChange={(e) => setWeeks((ws) => ws.map((x, k) => (k === i ? { ...x, sessions: x.sessions.map((y, l) => (l === j ? e.target.value : y)) } : x)))}
                        style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', minHeight: 36 }}
                      >
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                  <td>
                    <input
                      aria-label={`Week ${i + 1} label`}
                      value={w.label}
                      placeholder="—"
                      maxLength={24}
                      onChange={(e) => setWeeks((ws) => ws.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))}
                      style={{ background: 'transparent', border: '1px solid transparent', borderRadius: 8, padding: '6px 8px', minHeight: 36, width: 130, color: w.label ? 'var(--gold)' : undefined }}
                    />
                  </td>
                  <td>
                    {i < weeks.length - 1 ? (
                      <button type="button" className="btn small ghost" onClick={() => setWeeks((ws) => ws.map((x, k) => (k === i + 1 ? { ...x, sessions: [...ws[i].sessions] } : x)))} aria-label={`Copy week ${i + 1} to week ${i + 2}`}>
                        <Icon name="copy" size={16} /> Copy down
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Session templates"
        className="span-8"
        action={
          <button
            type="button"
            className="btn small"
            onClick={() => {
              const id = String.fromCharCode(65 + templates.length);
              setTemplates((ts) => [...ts, { id, name: `Full body ${id}`, slots: tpl.slots.map((s) => ({ ...s, key: keySeq++ })) }]);
              setEditing(id);
            }}
            disabled={templates.length >= 6}
          >
            <Icon name="plus" size={16} /> New from this one
          </button>
        }
      >
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <Seg label="Template" options={templates.map((t) => ({ value: t.id, label: t.name }))} value={tpl.id} onChange={setEditing} />
        </div>
        <div className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
          <label htmlFor="tpl-name">Template name</label>
          <input id="tpl-name" value={tpl.name} maxLength={40} onChange={(e) => updateTpl((t) => ({ ...t, name: e.target.value }))} />
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table className="data middle">
            <caption className="sr-only">Exercises in {tpl.name}, in order</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Exercise</th>
                <th scope="col">Sets</th>
                <th scope="col">Reps</th>
                <th scope="col">Rest</th>
                <th scope="col">
                  <span className="sr-only">Order</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tpl.slots.map((s, i) => (
                <tr key={s.key}>
                  <td className="muted">{i + 1}</td>
                  <td>
                    <select aria-label={`Exercise ${i + 1}`} value={s.exerciseId} onChange={(e) => updateSlot(s.key, { exerciseId: e.target.value })} style={selStyle}>
                      {STRENGTH.map((e) => (
                        <optgroup key={e.id} label={e.name}>
                          <option value={e.id}>{e.name}</option>
                          {e.swaps.map((sw) => (
                            <option key={sw.id} value={sw.id}>
                              {sw.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select aria-label={`Sets for ${NAME.get(s.exerciseId)}`} value={s.sets} onChange={(e) => updateSlot(s.key, { sets: Number(e.target.value) })} style={selStyle}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    {s.repLo}–{s.repHi}
                  </td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    {Math.round(s.restSec / 60 * 10) / 10} min
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => move(s.key, -1)} disabled={i === 0} aria-label={`Move ${NAME.get(s.exerciseId)} up`}>
                      <span style={{ transform: 'rotate(90deg)', display: 'inline-grid' }}>
                        <Icon name="chevronLeft" size={18} />
                      </span>
                    </button>
                    <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => move(s.key, 1)} disabled={i === tpl.slots.length - 1} aria-label={`Move ${NAME.get(s.exerciseId)} down`}>
                      <span style={{ transform: 'rotate(90deg)', display: 'inline-grid' }}>
                        <Icon name="chevronRight" size={18} />
                      </span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="t-caption muted" style={{ margin: '10px 0 0' }}>
          {sessionSets} working sets in this session. Only exercises from Nokaru’s library, so the app knows how to coach each one.
        </p>
      </Card>

      <Card title="A normal week, by muscle" className="span-4">
        <p className="t-caption muted" style={{ margin: '0 0 12px' }}>
          Hard sets in week 1: a full set for the main muscle, half for helpers.
        </p>
        <ul className="list">
          {volume.map(([g, n]) => (
            <li key={g} style={{ padding: '6px 0', alignItems: 'center' }}>
              <span style={{ width: 120, flex: 'none' }} className="t-label">
                {MUSCLE_LABEL[g]}
              </span>
              <span style={{ flex: 1 }}>
                <Meter value={n} max={20} label={`${MUSCLE_LABEL[g]}: ${n} sets a week`} />
              </span>
              <span className="figure" style={{ width: 36, color: n > 20 ? 'var(--danger)' : undefined }}>
                {Math.round(n * 10) / 10}
              </span>
            </li>
          ))}
        </ul>
        {volume.some(([, n]) => n > 20) ? (
          <p className="t-caption" style={{ color: 'var(--danger)', margin: '8px 0 0' }}>
            More than 20 hard sets a week for one muscle is a lot to recover from.
          </p>
        ) : null}
      </Card>
    </div>
  );
}

const selStyle = { background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', minHeight: 36, maxWidth: 240 } as const;

// ---------------- menus ----------------

const SLOT_LABEL: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
const KIND_LABEL = { usual: 'My usual', recipe: 'Recipe', other: 'Past meal' } as const;

function MenuBuilder() {
  const { data } = useData();
  const dishes = useMemo(() => dishCatalogue(), []);
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const [days, setDays] = useState<Record<Slot, string>[]>(() =>
    [0, 1, 2].map((i) => ({
      breakfast: dishes.filter((d) => d.slot === 'breakfast')[i % 4].id,
      lunch: dishes.filter((d) => d.slot === 'lunch')[i].id,
      dinner: dishes.filter((d) => d.slot === 'dinner')[i + 1].id,
      snack: dishes.filter((d) => d.slot === 'snack')[i].id,
    })),
  );
  const [favs, setFavs] = useState<Set<string>>(new Set(['lunch-0', 'dinner-1']));
  const [name, setName] = useState('Busy weekdays');

  const totals = days.map((d) => SLOTS.reduce((acc, s) => ({ kcal: acc.kcal + (byId.get(d[s])?.calories ?? 0), p: acc.p + (byId.get(d[s])?.proteinG ?? 0) }), { kcal: 0, p: 0 }));
  const shopping = useMemo(() => {
    const n = new Map<string, number>();
    for (const d of days) for (const s of SLOTS) n.set(d[s], (n.get(d[s]) ?? 0) + 1);
    return [...n.entries()].map(([id, count]) => ({ dish: byId.get(id)!, count })).filter((x) => x.dish.kind === 'recipe');
  }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid">
      <Card title="Menu" className="span-12">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label htmlFor="menu-name">Name</label>
            <input id="menu-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </div>
          <button type="button" className="btn" onClick={() => setDays((ds) => (ds.length < 7 ? [...ds, { ...ds[ds.length - 1] }] : ds))} disabled={days.length >= 7}>
            <Icon name="plus" size={16} /> Add a day
          </button>
          <button type="button" className="btn primary" disabled title="Needs the menu type on the server (W2)">
            Use in the app
          </button>
        </div>
      </Card>

      {days.map((d, i) => {
        const t = totals[i];
        return (
          <Card key={i} title={`Day ${i + 1}`} className="span-4 span-6-t" action={days.length > 1 ? <button type="button" className="btn small ghost" onClick={() => setDays((ds) => ds.filter((_, k) => k !== i))}>Remove</button> : undefined}>
            <div style={{ display: 'grid', gap: 12 }}>
              {SLOTS.map((s) => {
                const dish = byId.get(d[s]);
                return (
                  <div key={s} className="field">
                    <label htmlFor={`d${i}-${s}`}>{SLOT_LABEL[s]}</label>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <select id={`d${i}-${s}`} value={d[s]} onChange={(e) => setDays((ds) => ds.map((x, k) => (k === i ? { ...x, [s]: e.target.value } : x)))} style={{ flex: 1, minWidth: 0 }}>
                        {dishes
                          .filter((x) => x.slot === s)
                          .sort((a, b) => Number(favs.has(b.id)) - Number(favs.has(a.id)))
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {favs.has(x.id) ? '★ ' : ''}
                              {x.description}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-pressed={favs.has(d[s])}
                        aria-label={`${favs.has(d[s]) ? 'Remove from' : 'Add to'} favourites: ${dish?.description}`}
                        onClick={() => setFavs((f) => { const n = new Set(f); if (n.has(d[s])) n.delete(d[s]); else n.add(d[s]); return n; })}
                        style={{ color: favs.has(d[s]) ? 'var(--gold)' : undefined }}
                      >
                        <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z" fill={favs.has(d[s]) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
                        </svg>
                      </button>
                    </div>
                    {dish ? (
                      <span className="hint">
                        {KIND_LABEL[dish.kind]} · {fmtInt(dish.calories)} kcal · {dish.proteinG} g protein
                      </span>
                    ) : null}
                  </div>
                );
              })}
              <DayTotal kcal={t.kcal} protein={t.p} kcalTarget={data.targets.calories} proteinTarget={data.targets.proteinG} />
            </div>
          </Card>
        );
      })}

      <Card title="Recipes to cook" className="span-12">
        {shopping.length ? (
          <ul className="list">
            {shopping.map(({ dish, count }: { dish: CatalogueDish; count: number }) => (
              <li key={dish.id} style={{ padding: '8px 0' }}>
                <span>{dish.description}</span>
                <span className="figure">{count}×</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">No recipes in this menu.</p>
        )}
        <p className="t-caption muted" style={{ margin: '8px 0 0' }}>
          Later: a shopping list that adds up the recipes’ ingredients.
        </p>
      </Card>
    </div>
  );
}

function DayTotal({ kcal, protein, kcalTarget, proteinTarget }: { kcal: number; protein: number; kcalTarget: number; proteinTarget: number }) {
  return (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'grid', gap: 8 }}>
      <div className="t-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Calories</span>
        <span className="num" style={{ color: Math.abs(kcal - kcalTarget) <= kcalTarget * 0.1 ? 'var(--accent)' : undefined }}>
          {fmtInt(kcal)} / {fmtInt(kcalTarget)}
        </span>
      </div>
      <Meter value={kcal} max={kcalTarget} label="Planned calories" />
      <div className="t-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Protein</span>
        <span className="num">
          {protein} / {proteinTarget} g
        </span>
      </div>
      <Meter value={protein} max={proteinTarget} kind="protein" label="Planned protein" />
    </div>
  );
}
