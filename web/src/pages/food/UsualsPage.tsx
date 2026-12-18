/**
 * /food/usuals: My usuals (saved meals, most logged first) and leftovers (soonest to go first).
 * Desktop: a sortable table; phone: rows. A usual opens in a panel to change its name, items and
 * numbers, log it now, or delete it (with Undo). (app usuals/UsualsScreen.tsx, UsualEditScreen.tsx)
 */
import { useMemo, useState, type FormEvent } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { formatMedium, localToday } from '../../data/dates';
import { useWrites, useSession } from '../../data/store';
import { Button, Empty, Field, Input, Panel, Select, TextArea, useToast } from '../../ui/kit';
import { Card, PageHead } from '../../ui/parts';
import { DataTable, type Features } from './DataTable';
import { FoodNav } from './FoodNav';
import { useFood, useMedia } from './hooks';
import { ItemsEditor } from './ItemsEditor';
import {
  blankDraft,
  draftOf,
  expiryText,
  gramsInput,
  gramsText,
  groupInt,
  itemsChanged,
  kcalInput,
  leftoverTitle,
  liveLeftovers,
  localDateOf,
  MAX_DESCRIPTION,
  MAX_KCAL,
  MAX_NAME,
  MAX_PROTEIN_G,
  mealFromSaved,
  nowWall,
  parseItems,
  round1,
  SLOT_LABEL,
  SLOT_ONE,
  SLOTS,
  slotNow,
  totalsOf,
  usesText,
  usualsOf,
  zonedIso,
  type FoodRow,
  type ItemDraft,
  type SavedRow,
  type Slot,
} from './logic';
import './food.css';

const helper = createColumnHelper<Features, SavedRow>();
const columns = helper.columns([
  helper.accessor('name', {
    header: 'Name',
    cell: (i) => (
      <button type="button" className="cell-open" data-open={i.row.original.documentId}>
        {i.getValue()}
      </button>
    ),
    sortFn: 'alphanumeric',
  }),
  helper.accessor((r) => r.items.length, { id: 'items', header: 'Items', meta: { numeric: true } }),
  helper.accessor('calories', { header: 'kcal', cell: (i) => groupInt(i.getValue()), meta: { numeric: true } }),
  helper.accessor('proteinG', { header: 'Protein g', cell: (i) => gramsText(i.getValue()), meta: { numeric: true } }),
  helper.accessor((r) => r.useCount ?? 0, { id: 'uses', header: 'Logged', cell: (i) => (i.getValue() ? `${i.getValue()}×` : '–'), meta: { numeric: true } }),
  helper.accessor((r) => r.lastUsedAt ?? '', { id: 'last', header: 'Last logged', cell: (i) => (i.getValue() ? formatMedium(localToday(new Date(i.getValue()))) : 'Not yet'), meta: { numeric: true } }),
]);

export function UsualsPage() {
  const f = useFood();
  const wide = useMedia('(min-width: 768px)');
  const usuals = useMemo(() => usualsOf(f.saved), [f.saved]);
  const leftovers = useMemo(() => liveLeftovers(f.saved), [f.saved]);
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const open = openId && openId !== 'new' ? (f.saved.find((s) => s.documentId === openId) ?? null) : null;
  const { create, remove, restore, reload } = useWrites();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function logNow(s: SavedRow) {
    setBusy(s.documentId);
    try {
      const slot = slotNow(f.tz);
      const now = new Date().toISOString();
      const row = await create('meal-entries', { ...mealFromSaved(s), slot, localDate: localDateOf(new Date(now), f.tz), eatenAt: now });
      void reload('saved-meals');
      toast(`Added ${s.name} to ${SLOT_LABEL[slot]}`, {
        label: 'Undo',
        run: () =>
          void remove('meal-entries', row.documentId)
            .then(() => reload('saved-meals'))
            .catch(fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function del(s: SavedRow, what: string) {
    try {
      await remove('saved-meals', s.documentId);
      toast(`${what} deleted`, { label: 'Undo', run: () => void restore('saved-meals', s).catch(fail) });
    } catch (e) {
      fail(e);
    }
  }

  return (
    <>
      <PageHead
        title="My usuals"
        sub="Meals you eat often, logged again with one tap."
        actions={
          <Button tone="primary" icon="plus" onClick={() => setOpenId('new')}>
            Add a usual
          </Button>
        }
      />
      <FoodNav myFoodsOn={f.myFoodsOn} />
      <div className="grid">
        {leftovers.length ? (
          <Card title="Leftovers" className="span-12">
            <ul className="list">
              {leftovers.map((l) => (
                <li key={l.documentId}>
                  <div className="main-col">
                    <div className="title">{leftoverTitle(l.name)}</div>
                    <div className="sub num">
                      {groupInt(l.calories)} kcal · {gramsText(l.proteinG)} g protein{l.expiresAt ? ` · until ${expiryText(l.expiresAt, f.tz)}` : ''}
                    </div>
                  </div>
                  <div className="toolbar">
                    <Button onClick={() => void logNow(l)} busy={busy === l.documentId} aria-label={`Log ${leftoverTitle(l.name)} now`}>
                      Log now
                    </Button>
                    <Button tone="ghost" icon="trash" onClick={() => void del(l, 'Leftover')} aria-label={`Delete ${leftoverTitle(l.name)}`}>
                      <span className="hide-phone">Delete</span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="muted t-caption">A leftover is offered for 3 days, then it goes.</p>
          </Card>
        ) : null}
        <Card title={usuals.length ? `Usuals · ${usuals.length}` : 'Usuals'} className="span-12">
          {usuals.length === 0 ? (
            <Empty title="No usuals yet" action={<Button icon="plus" onClick={() => setOpenId('new')}>Add a usual</Button>}>
              Open a meal you eat often and choose Save to My usuals, or add one here.
            </Empty>
          ) : wide ? (
            <DataTable
              data={usuals}
              columns={columns}
              caption="My usuals. Choose a name to change or delete it."
              onOpen={(r) => setOpenId(r.documentId)}
            />
          ) : (
            <ul className="list">
              {usuals.map((u) => (
                <li key={u.documentId}>
                  <button type="button" className="row-btn" onClick={() => setOpenId(u.documentId)}>
                    <span className="title">{u.name}</span>
                    <span className="sub num">
                      {groupInt(u.calories)} kcal · {gramsText(u.proteinG)} g protein · {usesText(u.useCount)}
                    </span>
                  </button>
                  <Button onClick={() => void logNow(u)} busy={busy === u.documentId} aria-label={`Log ${u.name} now`}>
                    Log
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <UsualPanel
        key={openId ?? 'none'}
        open={openId !== null}
        usual={open}
        isNew={openId === 'new'}
        onClose={() => setOpenId(null)}
        foods={f.myFoodsOn ? f.foods : null}
        tz={f.tz}
        onDeleted={(s) => {
          setOpenId(null);
          void del(s, 'Usual');
        }}
      />
    </>
  );
}

function UsualPanel({
  open,
  usual,
  isNew,
  onClose,
  foods,
  tz,
  onDeleted,
}: {
  open: boolean;
  usual: SavedRow | null;
  isNew: boolean;
  onClose: () => void;
  foods: FoodRow[] | null;
  tz: string;
  onDeleted: (s: SavedRow) => void;
}) {
  const { create, update, remove, reload } = useWrites();
  const { toast, fail } = useToast();
  const { today } = useSession();
  const [name, setName] = useState(usual?.name ?? '');
  const [description, setDescription] = useState(usual?.description ?? '');
  const [drafts, setDrafts] = useState<ItemDraft[]>(() => (usual ? usual.items.map(draftOf) : [blankDraft()]));
  const [kcal, setKcal] = useState(usual ? String(usual.calories) : '');
  const [protein, setProtein] = useState(usual ? gramsText(usual.proteinG) : '');
  const [error, setError] = useState<{ message: string; index: number | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot>(() => slotNow(tz));

  if (!isNew && !usual) {
    return (
      <Panel open={open} onClose={onClose} title="Usual">
        <p className="muted">This usual was deleted.</p>
      </Panel>
    );
  }

  const dirty =
    isNew ||
    (usual != null &&
      (name.trim() !== usual.name || description.trim() !== usual.description.trim() || itemsChanged(drafts, usual.items) || (drafts.length === 0 && (kcal !== String(usual.calories) || protein !== gramsText(usual.proteinG)))));

  function save(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError({ message: 'Give it a name.', index: null });
    let body: Record<string, unknown>;
    const live = drafts.filter((d) => d.name || d.kcal || d.portion || d.protein);
    if (live.length) {
      const parsed = parseItems(drafts);
      if (!parsed.ok) return setError({ message: parsed.message, index: parsed.index });
      body = { items: parsed.items, ...totalsOf(parsed.items) };
    } else {
      const k = Number(kcal);
      const p = protein.trim() ? Number(protein) : 0;
      if (kcal.trim() === '' || !Number.isInteger(k) || k < 0 || k > MAX_KCAL) return setError({ message: 'Add the calories first.', index: null });
      if (!Number.isFinite(p) || p < 0 || p > MAX_PROTEIN_G) return setError({ message: 'Check the protein.', index: null });
      body = { items: [], calories: k, proteinG: round1(p) };
    }
    const data = { name: n.slice(0, MAX_NAME), description: description.trim().slice(0, MAX_DESCRIPTION), ...body };
    setBusy('save');
    const done = usual
      ? update('saved-meals', usual.documentId, data).then(() => toast('Usual saved'))
      : create('saved-meals', { ...data, kind: 'usual' }).then((row) => {
          toast('Usual added', { label: 'Undo', run: () => void remove('saved-meals', row.documentId).catch(fail) });
        });
    void done
      .then(onClose)
      .catch((err) => {
        if ((err as { code?: string }).code === 'too_many_saved_meals') setError({ message: 'My usuals holds up to 200. Delete one you no longer use first.', index: null });
        else fail(err);
      })
      .finally(() => setBusy(null));
  }

  async function logIt() {
    if (!usual) return;
    setBusy('log');
    try {
      const row = await create('meal-entries', { ...mealFromSaved(usual), slot, localDate: today, eatenAt: zonedIso(today, nowWall(tz), tz) });
      void reload('saved-meals');
      onClose();
      toast(`Added to ${SLOT_LABEL[slot]}`, {
        label: 'Undo',
        run: () =>
          void remove('meal-entries', row.documentId)
            .then(() => reload('saved-meals'))
            .catch(fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel
      open={open}
      onClose={onClose}
      title={isNew ? 'Add a usual' : (usual?.name ?? 'Usual')}
      wide
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            {dirty ? 'Cancel' : 'Close'}
          </Button>
          <Button tone="primary" type="submit" form="usual-form" busy={busy === 'save'} disabled={!dirty}>
            {isNew ? 'Add usual' : 'Save'}
          </Button>
        </>
      }
    >
      <form id="usual-form" className="stack" onSubmit={save} noValidate>
        <Field label="Name">
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={MAX_NAME}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
            />
          )}
        </Field>
        <Field label="Description, optional" hint="Logged as the meal’s description. Left empty, the name is used.">
          {(p) => <TextArea {...p} rows={2} value={description} maxLength={MAX_DESCRIPTION} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        {drafts.length ? (
          <ItemsEditor
            drafts={drafts}
            onChange={(d) => {
              setDrafts(d);
              setError(null);
            }}
            foods={foods}
            errorIndex={error?.index ?? null}
          />
        ) : (
          <div className="stack">
            <div className="form-row">
              <Field label="Calories">{(p) => <Input {...p} className="num" inputMode="numeric" value={kcal} onChange={(e) => setKcal(kcalInput(e.target.value))} />}</Field>
              <Field label="Protein in grams">{(p) => <Input {...p} className="num" inputMode="decimal" value={protein} onChange={(e) => setProtein(gramsInput(e.target.value))} />}</Field>
            </div>
            <div className="toolbar">
              <Button icon="plus" onClick={() => setDrafts([blankDraft()])}>
                Add items instead
              </Button>
            </div>
          </div>
        )}
        {error ? (
          <p className="field-error" role="alert">
            {error.message}
          </p>
        ) : null}
        <p className="field-hint">Changing a usual never changes meals already logged from it.</p>
      </form>
      {usual ? (
        <>
          <section className="sub-section" aria-labelledby="log-usual-h">
            <h3 id="log-usual-h" className="t-label sub-head">
              Log it now
            </h3>
            <div className="inline-form">
              <Field label="Meal">
                {(p) => (
                  <Select {...p} value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
                    {SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {SLOT_ONE[s]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Button onClick={() => void logIt()} busy={busy === 'log'} disabled={dirty}>
                Log it now
              </Button>
            </div>
            {dirty ? <p className="field-hint">Save your changes first.</p> : <p className="field-hint">{usesText(usual.useCount)}.</p>}
          </section>
          <section className="sub-section">
            <div>
              <Button tone="danger" icon="trash" onClick={() => onDeleted(usual)}>
                Delete usual
              </Button>
            </div>
            <p className="field-hint">Meals logged from it keep their numbers.</p>
          </section>
        </>
      ) : null}
    </Panel>
  );
}
