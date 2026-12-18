/**
 * A meal's (or a usual's) items, edited in place: name, portion, calories and protein per row, add
 * and remove rows, and add one from My foods with a servings count. Numbers are typed as text and
 * parsed on save (logic.ts parseItems).
 */
import { useId, useMemo, useState } from 'react';
import { answerAmount, type AmountSize } from '@nokaru/shared/portion';
import type { MealItem } from '@nokaru/shared/schemas';
import { Button, Input, Stepper } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import {
  blankDraft,
  draftKey,
  draftOf,
  draftTotals,
  filterFoods,
  foodNumbers,
  foodsRanked,
  gramsInput,
  groupInt,
  itemFromFood,
  kcalInput,
  MAX_ITEMS,
  nutrientsText,
  type FoodRow,
  type ItemDraft,
} from './logic';

export function ItemsEditor({
  drafts,
  onChange,
  foods,
  errorIndex,
  onAnswer,
  label = 'Items',
}: {
  drafts: ItemDraft[];
  onChange: (d: ItemDraft[]) => void;
  /** My foods, or null when the server has none. */
  foods: FoodRow[] | null;
  errorIndex?: number | null;
  /** "About how much?" on a guessed row: answered at once (portion-questions.md §2). */
  onAnswer?: (index: number, answered: MealItem, size: AmountSize) => void;
  label?: string;
}) {
  const headId = useId();
  const set = (i: number, patch: Partial<ItemDraft>) => onChange(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const remove = (i: number) => onChange(drafts.filter((_, j) => j !== i));
  const full = drafts.length >= MAX_ITEMS;
  const total = draftTotals(drafts);
  return (
    <div className="items-editor" role="group" aria-labelledby={headId}>
      <h3 id={headId} className="t-label sub-head">
        {label}
      </h3>
      {drafts.length ? (
        <div className="item-cols" aria-hidden="true">
          <span>Name</span>
          <span>Portion</span>
          <span className="r">kcal</span>
          <span className="r">Protein g</span>
          <span />
        </div>
      ) : null}
      <ol className="item-list">
        {drafts.map((d, i) => {
          const n = i + 1;
          const name = d.name.trim() || `Item ${n}`;
          const guess = onAnswer && d.base?.amountGuess === true && !d.base.fixed && d.base.calories === Number(d.kcal) && d.base.name === d.name;
          const nut = d.base?.fixed === 'label' && d.base.calories === Number(d.kcal) ? nutrientsText(d.base.nutrients) : '';
          return (
            <li key={d.key} className={`item-row${errorIndex === i ? ' has-error' : ''}`}>
              <Input aria-label={`Item ${n} name`} value={d.name} maxLength={200} placeholder="Food" onChange={(e) => set(i, { name: e.target.value })} />
              <Input aria-label={`Item ${n} portion`} value={d.portion} maxLength={200} placeholder="Portion" onChange={(e) => set(i, { portion: e.target.value })} />
              <span className="num-in" data-unit="kcal">
                <Input aria-label={`Item ${n} calories`} className="num r" inputMode="numeric" value={d.kcal} placeholder="0" onChange={(e) => set(i, { kcal: kcalInput(e.target.value) })} />
              </span>
              <span className="num-in" data-unit="g protein">
                <Input aria-label={`Item ${n} protein in grams`} className="num r" inputMode="decimal" value={d.protein} placeholder="0" onChange={(e) => set(i, { protein: gramsInput(e.target.value) })} />
              </span>
              <button type="button" className="icon-btn" aria-label={`Remove ${name}`} onClick={() => remove(i)}>
                <Icon name="trash" size={18} />
              </button>
              {nut ? <p className="item-note">From label · {nut}</p> : null}
              {guess && d.base ? (
                <div className="item-note guess" role="group" aria-label={`${name}, about how much?`}>
                  <span>About how much?</span>
                  {(['small', 'medium', 'large'] as const).map((s) => (
                    <button key={s} type="button" className="btn btn-quiet small" aria-label={`${name}, about how much: ${s}`} onClick={() => onAnswer(i, answerAmount(d.base as MealItem & Record<string, unknown>, s) as MealItem, s)}>
                      {s[0].toUpperCase() + s.slice(1)}
                    </button>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="toolbar">
        <Button icon="plus" onClick={() => onChange([...drafts, blankDraft()])} disabled={full}>
          Add item
        </Button>
        {foods ? <FoodPicker foods={foods} disabled={full} onAdd={(it) => onChange([...drafts.filter((x) => x.name || x.kcal || x.portion), { ...draftOf(it), key: draftKey() }])} /> : null}
      </div>
      {full ? <p className="field-hint">That’s the most one meal can hold ({MAX_ITEMS} items).</p> : null}
      {drafts.length ? (
        <p className="items-total">
          <span>Total</span>
          <span className="num">
            {groupInt(total.calories)} kcal · {total.proteinG} g protein
          </span>
        </p>
      ) : null}
    </div>
  );
}

/** "Add from My foods": search, pick one, set the servings, add it as a row. */
export function FoodPicker({ foods, onAdd, disabled, buttonLabel = 'Add from My foods' }: { foods: FoodRow[]; onAdd: (it: MealItem, food: FoodRow) => void; disabled?: boolean; buttonLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<FoodRow | null>(null);
  const [servings, setServings] = useState(1);
  const regionId = useId();
  const ranked = useMemo(() => foodsRanked(foods), [foods]);
  const shown = filterFoods(ranked, query).slice(0, 8);
  const close = () => {
    setOpen(false);
    setPicked(null);
    setQuery('');
    setServings(1);
  };
  if (!open) {
    return (
      <Button icon="food" onClick={() => setOpen(true)} disabled={disabled} aria-expanded={false} aria-controls={regionId}>
        {buttonLabel}
      </Button>
    );
  }
  return (
    <section className="food-picker" id={regionId} aria-label="Add from My foods">
      {foods.length === 0 ? (
        <p className="muted">No foods yet. Add them in My foods.</p>
      ) : picked ? (
        <>
          <p>
            <strong>{picked.name}</strong>
            <br />
            <span className="muted t-caption">{foodNumbers(picked)}</span>
          </p>
          <Stepper label="Servings eaten" value={servings} onChange={setServings} step={0.5} min={0.25} max={20} decimals={2} />
          <p className="muted t-caption num">
            {groupInt(picked.kcalPerServing * servings)} kcal · {Math.round(picked.proteinPerServing * servings * 10) / 10} g protein
          </p>
          <div className="toolbar">
            <Button
              tone="primary"
              onClick={() => {
                onAdd(itemFromFood(picked, servings), picked);
                close();
              }}
            >
              Add to meal
            </Button>
            <Button tone="ghost" onClick={() => setPicked(null)}>
              Back
            </Button>
          </div>
        </>
      ) : (
        <>
          <Input type="search" aria-label="Search my foods" placeholder="Search my foods" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          {shown.length ? (
            <ul className="pick-list">
              {shown.map((f) => (
                <li key={f.documentId}>
                  <button type="button" className="pick-row" onClick={() => setPicked(f)}>
                    <span className="title">
                      {f.name}
                      {f.brand ? <span className="muted"> · {f.brand}</span> : null}
                    </span>
                    <span className="muted t-caption">{foodNumbers(f)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No food matches “{query.trim()}”.</p>
          )}
        </>
      )}
      <Button tone="ghost" onClick={close}>
        Cancel
      </Button>
    </section>
  );
}
