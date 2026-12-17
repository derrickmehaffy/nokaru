/**
 * /food/foods: My foods (my-foods.md §2), per serving: a searchable, sortable table on desktop, rows
 * on a phone; add, change and delete (with Undo) in a panel. Label nutrients only for a food from a
 * label, never estimated, with no goals. (app foods/FoodsScreen.tsx, FoodEditScreen.tsx, draft.ts)
 */
import { useMemo, useState, type FormEvent } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { MAX_MY_FOODS, MyFoodInput, NUTRIENT_MAX, type Nutrients } from '@nokaru/shared/schemas';
import { useWrites } from '../../data/store';
import { Button, Empty, Field, Input, Panel, useToast } from '../../ui/kit';
import { Card, PageHead, Seg } from '../../ui/parts';
import { DataTable, type Features } from './DataTable';
import { FoodNav } from './FoodNav';
import { useFood, useMedia } from './hooks';
import { filterFoods, foodNumbers, foodsRanked, foodUsesText, gramsInput, gramsText, groupInt, kcalInput, NUTRIENT_FIELDS, nutrientsText, type FoodRow, type NutrientKey } from './logic';
import './food.css';

const helper = createColumnHelper<Features, FoodRow>();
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
  helper.accessor((r) => r.brand ?? '', { id: 'brand', header: 'Brand', cell: (i) => i.getValue() || '–' }),
  helper.accessor('servingSize', { header: 'Serving', enableSorting: false }),
  helper.accessor('kcalPerServing', { header: 'kcal', cell: (i) => groupInt(i.getValue()), meta: { numeric: true } }),
  helper.accessor('proteinPerServing', { header: 'Protein g', cell: (i) => gramsText(i.getValue()), meta: { numeric: true } }),
  helper.accessor('source', { header: 'From', cell: (i) => (i.getValue() === 'label' ? 'Label' : 'My numbers') }),
  helper.accessor((r) => r.useCount ?? 0, { id: 'uses', header: 'Used', cell: (i) => (i.getValue() ? `${i.getValue()}×` : '–'), meta: { numeric: true } }),
]);

export function FoodsPage() {
  const f = useFood();
  const wide = useMedia('(min-width: 768px)');
  const [query, setQuery] = useState('');
  const ranked = useMemo(() => foodsRanked(f.foods), [f.foods]);
  const shown = useMemo(() => filterFoods(ranked, query), [ranked, query]);
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const open = openId && openId !== 'new' ? (f.foods.find((x) => x.documentId === openId) ?? null) : null;
  const { remove, restore } = useWrites();
  const { toast, fail } = useToast();

  async function del(food: FoodRow) {
    setOpenId(null);
    try {
      await remove('my-foods', food.documentId);
      toast('Food deleted', { label: 'Undo', run: () => void restore('my-foods', food).catch(fail) });
    } catch (e) {
      fail(e);
    }
  }

  if (!f.myFoodsOn) {
    return (
      <>
        <PageHead title="My foods" />
        <FoodNav myFoodsOn={false} />
        <Empty title="My foods isn’t on this server yet." />
      </>
    );
  }

  return (
    <>
      <PageHead
        title="My foods"
        sub="Foods you buy often, by the serving. Add them to a meal with how many servings you had."
        actions={
          <Button tone="primary" icon="plus" onClick={() => setOpenId('new')} disabled={f.foods.length >= MAX_MY_FOODS}>
            Add a food
          </Button>
        }
      />
      <FoodNav myFoodsOn />
      <Card title={f.foods.length ? `Foods · ${f.foods.length}` : 'Foods'}>
        {f.foods.length === 0 ? (
          <Empty title="No foods yet" action={<Button icon="plus" onClick={() => setOpenId('new')}>Add a food</Button>}>
            Add a food from its label: the serving, its calories and protein, and any nutrients it prints.
          </Empty>
        ) : (
          <>
            <div className="search-row">
              <Input type="search" aria-label="Search my foods" placeholder="Search my foods" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            {shown.length === 0 ? (
              <p className="empty">No food matches “{query.trim()}”.</p>
            ) : wide ? (
              <DataTable data={shown} columns={columns} caption="My foods, per serving. Choose a name to change or delete it." onOpen={(r) => setOpenId(r.documentId)} />
            ) : (
              <ul className="list">
                {shown.map((x) => (
                  <li key={x.documentId}>
                    <button type="button" className="row-btn" onClick={() => setOpenId(x.documentId)}>
                      <span className="title">
                        {x.name}
                        {x.brand ? <span className="muted"> · {x.brand}</span> : null}
                      </span>
                      <span className="sub">{foodNumbers(x)}</span>
                      <span className="sub">{foodUsesText(x.useCount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>
      <FoodPanel key={openId ?? 'none'} open={openId !== null} food={open} isNew={openId === 'new'} onClose={() => setOpenId(null)} onDelete={(x) => void del(x)} />
    </>
  );
}

type Draft = { name: string; brand: string; servingSize: string; kcal: string; protein: string; source: 'label' | 'manual'; nutrients: Record<NutrientKey, string> };
const numText = (n: number | null | undefined) => (n == null ? '' : String(n));
const draftFrom = (x: FoodRow | null): Draft => ({
  name: x?.name ?? '',
  brand: x?.brand ?? '',
  servingSize: x?.servingSize ?? '',
  kcal: numText(x?.kcalPerServing),
  protein: numText(x?.proteinPerServing),
  source: x?.source ?? 'label',
  nutrients: { fatG: numText(x?.nutrients?.fatG), carbsG: numText(x?.nutrients?.carbsG), sugarG: numText(x?.nutrients?.sugarG), fibreG: numText(x?.nutrients?.fibreG), sodiumMg: numText(x?.nutrients?.sodiumMg) },
});

type Field_ = keyof Draft | NutrientKey;
/** The draft as the server takes it, or the first problem (app foods/draft.ts parseFood). */
function parse(d: Draft): { ok: true; food: Record<string, unknown> } | { ok: false; field: Field_; message: string } {
  const num = (s: string) => (s.trim() === '' ? null : Number.isFinite(Number(s)) && s.trim() !== '.' ? Number(s) : NaN);
  const name = d.name.trim();
  if (!name) return { ok: false, field: 'name', message: 'Add a name.' };
  const servingSize = d.servingSize.trim();
  if (!servingSize) return { ok: false, field: 'servingSize', message: 'Add the serving, as the label says (like "1 bar (40 g)").' };
  const kcal = num(d.kcal);
  if (kcal == null || Number.isNaN(kcal)) return { ok: false, field: 'kcal', message: 'Add the calories per serving.' };
  if (kcal > 5000) return { ok: false, field: 'kcal', message: 'A serving holds up to 5,000 kcal.' };
  const protein = num(d.protein);
  if (protein == null || Number.isNaN(protein)) return { ok: false, field: 'protein', message: 'Add the protein per serving (0 if none).' };
  if (protein > 500) return { ok: false, field: 'protein', message: 'A serving holds up to 500 g protein.' };
  let nutrients: Nutrients | null = null;
  if (d.source === 'label') {
    const out: Nutrients = {};
    for (const { key, label, unit } of NUTRIENT_FIELDS) {
      const v = num(d.nutrients[key]);
      if (v == null) continue;
      if (Number.isNaN(v)) return { ok: false, field: key, message: `Check the ${label.toLowerCase()}.` };
      if (v > NUTRIENT_MAX[key]) return { ok: false, field: key, message: `${label}: up to ${NUTRIENT_MAX[key].toLocaleString('en-US')} ${unit} a serving.` };
      out[key] = key === 'sodiumMg' ? Math.round(v) : Math.round(v * 10) / 10;
    }
    nutrients = Object.keys(out).length ? out : null;
  }
  const food = { name, brand: d.brand.trim() || null, servingSize, kcalPerServing: Math.round(kcal), proteinPerServing: Math.round(protein * 10) / 10, nutrients, source: d.source };
  if (!MyFoodInput.omit({ clientId: true }).safeParse(food).success) return { ok: false, field: 'name', message: 'Couldn’t save that · check the numbers' };
  return { ok: true, food };
}

function FoodPanel({ open, food, isNew, onClose, onDelete }: { open: boolean; food: FoodRow | null; isNew: boolean; onClose: () => void; onDelete: (f: FoodRow) => void }) {
  const { create, update, remove } = useWrites();
  const { toast, fail } = useToast();
  const [d, setD] = useState<Draft>(() => draftFrom(food));
  const [err, setErr] = useState<{ field: Field_; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!isNew && !food) {
    return (
      <Panel open={open} onClose={onClose} title="My foods">
        <p className="muted">This food was deleted.</p>
      </Panel>
    );
  }
  const before = draftFrom(food);
  const dirty = isNew || JSON.stringify(before) !== JSON.stringify(d);
  const set = (patch: Partial<Draft>) => {
    setD((x) => ({ ...x, ...patch }));
    setErr(null);
  };
  const errFor = (k: Field_) => (err?.field === k ? err.message : null);

  function save(e: FormEvent) {
    e.preventDefault();
    const p = parse(d);
    if (!p.ok) return setErr({ field: p.field, message: p.message });
    setBusy(true);
    let done: Promise<unknown>;
    if (food) {
      // Only what changed; a food turned manual clears its nutrients (§2)
      const was: Record<string, unknown> = { name: food.name, brand: food.brand ?? null, servingSize: food.servingSize, kcalPerServing: food.kcalPerServing, proteinPerServing: food.proteinPerServing, nutrients: food.nutrients ?? null, source: food.source };
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(p.food)) if (JSON.stringify(v ?? null) !== JSON.stringify(was[k] ?? null)) patch[k] = v ?? null;
      done = Object.keys(patch).length ? update('my-foods', food.documentId, patch).then(() => toast('Food saved')) : Promise.resolve();
    } else {
      done = create('my-foods', p.food).then((row) => toast('Food added', { label: 'Undo', run: () => void remove('my-foods', row.documentId).catch(fail) }));
    }
    void done
      .then(onClose)
      .catch((e2) => {
        if ((e2 as { code?: string }).code === 'too_many_foods') setErr({ field: 'name', message: `My foods holds up to ${MAX_MY_FOODS}. Delete one you no longer use first.` });
        else fail(e2);
      })
      .finally(() => setBusy(false));
  }

  return (
    <Panel
      open={open}
      onClose={onClose}
      title={isNew ? 'Add a food' : (food?.name ?? 'My foods')}
      wide
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            {dirty ? 'Cancel' : 'Close'}
          </Button>
          <Button tone="primary" type="submit" form="food-form" busy={busy} disabled={!dirty}>
            {isNew ? 'Add food' : 'Save'}
          </Button>
        </>
      }
    >
      <form id="food-form" className="stack" onSubmit={save} noValidate>
        <Field label="Name" error={errFor('name')}>
          {(p) => <Input {...p} value={d.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} />}
        </Field>
        <Field label="Brand, optional" error={errFor('brand')}>
          {(p) => <Input {...p} value={d.brand} maxLength={100} onChange={(e) => set({ brand: e.target.value })} />}
        </Field>
        <div className="stack tight">
          <span className="t-label muted" id="food-src">
            Numbers from
          </span>
          <Seg
            label="Numbers from"
            options={[
              { value: 'label', label: 'The label' },
              { value: 'manual', label: 'My own numbers' },
            ]}
            value={d.source}
            onChange={(v) => set({ source: v })}
          />
          <p className="field-hint">{d.source === 'label' ? 'Per serving, as the package prints them.' : 'Calories and protein only. Label nutrients come from a label.'}</p>
        </div>
        <Field label="Serving" hint='Like "1 bar (40 g)"' error={errFor('servingSize')}>
          {(p) => <Input {...p} value={d.servingSize} maxLength={100} onChange={(e) => set({ servingSize: e.target.value })} />}
        </Field>
        <div className="form-row">
          <Field label="Calories per serving" error={errFor('kcal')}>
            {(p) => <Input {...p} className="num" inputMode="numeric" value={d.kcal} onChange={(e) => set({ kcal: kcalInput(e.target.value) })} />}
          </Field>
          <Field label="Protein per serving, g" error={errFor('protein')}>
            {(p) => <Input {...p} className="num" inputMode="decimal" value={d.protein} onChange={(e) => set({ protein: gramsInput(e.target.value) })} />}
          </Field>
        </div>
        {d.source === 'label' ? (
          <fieldset className="nutrients">
            <legend className="t-label">Label nutrients, per serving</legend>
            <p className="field-hint">Only what the label prints. Leave the rest empty.</p>
            <div className="form-row five">
              {NUTRIENT_FIELDS.map(({ key, label, unit }) => (
                <Field key={key} label={`${label}, ${unit}`} error={errFor(key)}>
                  {(p) => (
                    <Input
                      {...p}
                      className="num"
                      inputMode={key === 'sodiumMg' ? 'numeric' : 'decimal'}
                      value={d.nutrients[key]}
                      onChange={(e) => set({ nutrients: { ...d.nutrients, [key]: key === 'sodiumMg' ? e.target.value.split('.')[0].replace(/[^0-9]/g, '').slice(0, 5) : gramsInput(e.target.value) } })}
                    />
                  )}
                </Field>
              ))}
            </div>
          </fieldset>
        ) : null}
        {food ? (
          <p className="muted t-caption">
            {foodUsesText(food.useCount)}
            {food.nutrients ? ` · ${nutrientsText(food.nutrients)}` : ''}. Changing a food never changes meals already logged.
          </p>
        ) : null}
      </form>
      {food ? (
        <div>
          <Button tone="danger" icon="trash" onClick={() => onDelete(food)}>
            Delete food
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
