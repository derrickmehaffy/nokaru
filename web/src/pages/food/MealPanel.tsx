/**
 * One meal's detail and editing (app meal/MealDetailScreen.tsx): when, the items and their numbers,
 * a correction in a few words ("Fix this"), how much was eaten and saving the rest, restaurant
 * portion, label numbers, saving it to My usuals, logging it again today, and delete with Undo.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AmountSize } from '@nokaru/shared/portion';
import type { MealItem } from '@nokaru/shared/schemas';
import { useWrites } from '../../data/store';
import { formatLong } from '../../data/dates';
import { Button, Field, Input, Panel, Select, TextArea, useToast } from '../../ui/kit';
import { ItemsEditor } from './ItemsEditor';
import {
  blankDraft,
  copiedMeal,
  draftOf,
  EATEN_CHOICES,
  eatenPatch,
  eatenText,
  EatenTooMuch,
  expiryText,
  gramsInput,
  gramsText,
  groupInt,
  guessCount,
  isLabelExact,
  itemsChanged,
  kcalInput,
  MAX_CORRECTION,
  MAX_DESCRIPTION,
  MAX_EATEN,
  MAX_KCAL,
  MAX_NAME,
  MAX_PROTEIN_G,
  MIN_EATEN,
  mealStatus,
  nowWall,
  parseItems,
  restOf,
  round1,
  round2,
  SLOT_LABEL,
  SLOT_ONE,
  SLOTS,
  slotNow,
  SOURCE_LABEL,
  statusLine,
  timeText,
  toCheckText,
  totalsOf,
  usualFromMeal,
  wallTime,
  zonedIso,
  type FoodRow,
  type ItemDraft,
  type MealRow,
  type SavedRow,
  type Slot,
} from './logic';

/** Meals whose rest was saved as a leftover in this tab (the app keeps the same note per device). */
const restSaved = new Set<string>();

interface Form {
  description: string;
  slot: Slot;
  date: string;
  time: string;
  drafts: ItemDraft[];
  kcal: string;
  protein: string;
}

const formOf = (m: MealRow, tz: string): Form => ({
  description: m.description,
  slot: m.slot,
  date: m.localDate,
  time: wallTime(m.eatenAt, tz),
  drafts: (m.items ?? []).map(draftOf),
  kcal: m.calories == null ? '' : String(m.calories),
  protein: m.proteinG == null ? '' : gramsText(m.proteinG),
});

export function MealPanel({
  meal,
  missing,
  onClose,
  tz,
  today,
  saved,
  foods,
  amountQuestionsOn,
}: {
  meal: MealRow | null;
  /** The panel was asked for a meal that isn't there (deleted, or not this account's). */
  missing: boolean;
  onClose: () => void;
  tz: string;
  today: string;
  saved: SavedRow[];
  foods: FoodRow[] | null;
  amountQuestionsOn: boolean;
}) {
  const open = Boolean(meal) || missing;
  if (!meal) {
    return (
      <Panel open={open} onClose={onClose} title="Meal">
        <p className="muted">This meal was deleted.</p>
      </Panel>
    );
  }
  return <MealEditor key={meal.documentId} meal={meal} onClose={onClose} tz={tz} today={today} saved={saved} foods={foods} amountQuestionsOn={amountQuestionsOn} />;
}

function MealEditor({ meal, onClose, tz, today, saved, foods, amountQuestionsOn }: { meal: MealRow; onClose: () => void; tz: string; today: string; saved: SavedRow[]; foods: FoodRow[] | null; amountQuestionsOn: boolean }) {
  const { create, update, remove, restore, reload } = useWrites();
  const { toast, fail } = useToast();
  const [form, setForm] = useState<Form>(() => formOf(meal, tz));
  const [error, setError] = useState<{ message: string; index: number | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const leaveRef = useRef<HTMLDivElement>(null);

  const status = mealStatus(meal);
  const exact = isLabelExact(meal);
  const estimating = status === 'estimating';
  const pendingRow = meal.documentId.startsWith('pending:');

  // The meal the form was filled from: a newer copy (an estimate landing, a save) refreshes the form
  // only when the form still matches the copy it came from, so typed edits are never lost.
  const [base, setBase] = useState<MealRow>(meal);
  const dirtyAgainst = (m: MealRow) => {
    const f = formOf(m, tz);
    return (
      form.description.trim() !== f.description.trim() ||
      form.slot !== f.slot ||
      form.date !== f.date ||
      form.time !== f.time ||
      itemsChanged(form.drafts, m.items ?? []) ||
      (form.drafts.length === 0 && (form.kcal !== f.kcal || form.protein !== f.protein))
    );
  };
  const baseDirty = dirtyAgainst(base);
  const dirty = base === meal ? baseDirty : dirtyAgainst(meal);
  if (base !== meal && (!baseDirty || !dirty)) {
    setBase(meal);
    if (!baseDirty) setForm(formOf(meal, tz));
  }

  useEffect(() => {
    if (leaving) leaveRef.current?.querySelector('button')?.focus();
  }, [leaving]);

  const requestClose = () => (dirty ? setLeaving(true) : onClose());
  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
    setLeaving(false);
  };

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  // ----- save -----
  function save(e?: FormEvent) {
    e?.preventDefault();
    const patch: Record<string, unknown> = {};
    const description = form.description.trim();
    if (!description) return setError({ message: 'Say what the meal was.', index: null });
    if (description !== meal.description.trim()) patch.description = description.slice(0, MAX_DESCRIPTION);
    if (form.slot !== meal.slot) patch.slot = form.slot;
    if (form.date !== meal.localDate || form.time !== wallTime(meal.eatenAt, tz)) {
      patch.localDate = form.date;
      patch.eatenAt = zonedIso(form.date, form.time || '12:00', tz);
    }
    if (form.drafts.length) {
      if (itemsChanged(form.drafts, meal.items ?? [])) {
        const parsed = parseItems(form.drafts);
        if (!parsed.ok) return setError({ message: parsed.message, index: parsed.index });
        Object.assign(patch, { items: parsed.items, ...totalsOf(parsed.items) });
      }
    } else if ((meal.items ?? []).length || form.kcal !== (meal.calories == null ? '' : String(meal.calories)) || form.protein !== (meal.proteinG == null ? '' : gramsText(meal.proteinG))) {
      const kcal = Number(form.kcal);
      const protein = form.protein.trim() ? Number(form.protein) : 0;
      if (form.kcal.trim() === '' || !Number.isInteger(kcal) || kcal < 0 || kcal > MAX_KCAL) return setError({ message: `Add the calories (0 to ${groupInt(MAX_KCAL)}).`, index: null });
      if (!Number.isFinite(protein) || protein < 0 || protein > MAX_PROTEIN_G) return setError({ message: 'Check the protein.', index: null });
      Object.assign(patch, { ...((meal.items ?? []).length ? { items: [] } : {}), calories: kcal, proteinG: round1(protein) });
    }
    if (!Object.keys(patch).length) return;
    void run('save', async () => {
      const row = (await update('meal-entries', meal.documentId, patch)) as MealRow;
      setForm(formOf(row, tz));
      toast('Meal saved');
    });
  }

  // ----- "About how much?" -----
  function answer(index: number, answered: MealItem, size: AmountSize) {
    const named = answered.name;
    const said = `${named} set to ${size}`;
    if (dirty) {
      set({ drafts: form.drafts.map((d, i) => (i === index ? draftOf(size === 'medium' ? { ...answered, amountGuess: null } : answered) : d)) });
      return;
    }
    const items = (meal.items ?? []).map((it, i) => (i === index ? (size === 'medium' ? { ...answered, amountGuess: null } : answered) : it));
    void run('answer', async () => {
      await update('meal-entries', meal.documentId, { items, ...totalsOf(items) });
      toast(said);
    });
  }

  // ----- Fix this -----
  const [fix, setFix] = useState('');
  function sendFix(text: string) {
    const t = text.trim();
    if (!t) return;
    void run('fix', async () => {
      await update('meal-entries', meal.documentId, { correction: t.slice(0, MAX_CORRECTION) });
      setFix('');
      toast('Re-estimated with your fix');
    });
  }

  // ----- amount eaten -----
  const servings = meal.servings && meal.servings > 0 ? meal.servings : 1;
  const [other, setOther] = useState('');
  function eat(f: number) {
    let patch: Record<string, unknown>;
    try {
      patch = eatenPatch(meal, f);
    } catch (e) {
      if (e instanceof EatenTooMuch) return toast(e.message);
      throw e;
    }
    void run('eaten', async () => {
      await update('meal-entries', meal.documentId, patch);
      toast(f === 1 ? 'Set to all of it' : `Set to ${eatenText(f) ?? 'all of it'}`);
    });
  }
  const parent = useMemo<SavedRow | null>(() => {
    if (meal.source !== 'saved' || !meal.savedMeal) return null;
    return saved.find((s) => s.documentId === meal.savedMeal && s.kind === 'leftover') ?? ({ documentId: meal.savedMeal, name: meal.description, expiresAt: null } as unknown as SavedRow);
  }, [meal, saved]);
  const canSaveRest = servings < 1 && meal.calories != null && !restSaved.has(meal.documentId);
  function saveRest() {
    const data = restOf(meal, parent);
    if (!data) return;
    void run('rest', async () => {
      const row = (await create('saved-meals', data)) as SavedRow;
      restSaved.add(meal.documentId);
      toast(`The rest is saved for later · until ${expiryText(row.expiresAt ?? (data.expiresAt as string), tz)}`, {
        label: 'Undo',
        run: () =>
          void remove('saved-meals', row.documentId)
            .then(() => restSaved.delete(meal.documentId))
            .catch(fail),
      });
    });
  }

  // ----- label numbers -----
  const [labelOpen, setLabelOpen] = useState(false);
  const [lab, setLab] = useState({ servingSize: '', kcal: '', protein: '', servings: '1' });
  const openLabel = () => {
    const l = meal.label;
    setLab(l ? { servingSize: l.servingSize, kcal: String(l.kcalPerServing), protein: gramsText(l.proteinPerServing), servings: String(l.servingsEaten) } : { servingSize: 'serving', kcal: '', protein: '', servings: '1' });
    setLabelOpen(true);
  };
  const [labError, setLabError] = useState<string | null>(null);
  function applyLabel(e: FormEvent) {
    e.preventDefault();
    const kcal = Number(lab.kcal);
    const protein = lab.protein.trim() ? Number(lab.protein) : 0;
    const n = Number(lab.servings.replace(',', '.'));
    if (!lab.servingSize.trim()) return setLabError('Add the serving, as the label says.');
    if (lab.kcal.trim() === '' || !Number.isFinite(kcal) || kcal < 0 || kcal > 5000) return setLabError('Add the calories per serving (up to 5,000).');
    if (!Number.isFinite(protein) || protein < 0 || protein > 500) return setLabError('Check the protein per serving (up to 500 g).');
    if (!(n > 0) || n > 20) return setLabError('Servings eaten: more than 0, up to 20.');
    const label = { ...(meal.label?.nutrients ? { nutrients: meal.label.nutrients } : {}), servingSize: lab.servingSize.trim().slice(0, 100), kcalPerServing: kcal, proteinPerServing: round1(protein), servingsEaten: round2(n) };
    void run('label', async () => {
      const row = (await update('meal-entries', meal.documentId, { label })) as MealRow;
      setForm(formOf(row, tz));
      setLabelOpen(false);
      toast('Label numbers used');
    });
  }

  // ----- usual, again, delete -----
  const [usualName, setUsualName] = useState<string | null>(null);
  function saveUsual(e: FormEvent) {
    e.preventDefault();
    const name = (usualName ?? '').trim();
    if (!name) return;
    void run('usual', async () => {
      const row = await create('saved-meals', usualFromMeal(meal, name));
      setUsualName(null);
      toast('Saved to My usuals', { label: 'Undo', run: () => void remove('saved-meals', row.documentId).catch(fail) });
    });
  }
  const [againSlot, setAgainSlot] = useState<Slot>(() => slotNow(tz));
  function logAgain() {
    void run('again', async () => {
      const row = await create('meal-entries', { ...copiedMeal(meal), slot: againSlot, localDate: today, eatenAt: zonedIso(today, nowWall(tz), tz) });
      toast(`Logged again today · ${SLOT_LABEL[againSlot]}`, { label: 'Undo', run: () => void remove('meal-entries', row.documentId).catch(fail) });
    });
  }
  function del() {
    const row = meal;
    void run('delete', async () => {
      await remove('meal-entries', row.documentId);
      if (row.source === 'saved') void reload('saved-meals');
      onClose();
      toast('Meal deleted', {
        label: 'Undo',
        run: () =>
          void restore('meal-entries', row)
            .then(() => (row.source === 'saved' ? reload('saved-meals') : undefined))
            .catch(fail),
      });
    });
  }

  const guesses = amountQuestionsOn ? guessCount(meal.items) : 0;
  const eaten = eatenText(meal.servings);
  const numbersLocked = estimating || pendingRow;

  return (
    <Panel
      open
      onClose={requestClose}
      title={meal.description.length > 48 ? `${meal.description.slice(0, 47)}…` : meal.description}
      wide
      footer={
        leaving ? (
          <div className="leave-bar" ref={leaveRef} role="alert">
            <span>This meal has changes you haven’t saved. Leave without saving?</span>
            <div className="toolbar">
              <Button tone="danger" onClick={onClose}>
                Leave
              </Button>
              <Button onClick={() => setLeaving(false)}>Keep editing</Button>
            </div>
          </div>
        ) : (
          <>
            <Button tone="ghost" onClick={requestClose}>
              {dirty ? 'Cancel' : 'Close'}
            </Button>
            <Button tone="primary" type="submit" form="meal-form" disabled={!dirty || numbersLocked} busy={busy === 'save'}>
              Save
            </Button>
          </>
        )
      }
    >
      {/* Status: honest about where the numbers came from */}
      <div className="meal-status">
        <p className={`status-line num status-${status}`} aria-live="polite">
          {estimating ? <span className="spinner" aria-hidden="true" /> : null}
          {statusLine(status, meal)}
        </p>
        <div className="chips">
          <span className="chip">{SOURCE_LABEL[meal.source]}</span>
          {exact ? <span className="chip accent">From label</span> : null}
          {meal.restaurantPortion ? <span className="chip">Restaurant portion</span> : null}
          {eaten ? <span className="chip">{eaten}</span> : null}
          {guesses ? <span className="chip">{toCheckText(guesses)}</span> : null}
        </div>
        {meal.correction ? (
          <p className="fixed-note">
            <span>Fixed: {meal.correction}</span>
            <Button tone="ghost" className="small" busy={busy === 'unfix'} onClick={() => void run('unfix', () => update('meal-entries', meal.documentId, { correction: null }))}>
              Remove the fix note
            </Button>
          </p>
        ) : null}
        {meal.estimateStatus === 'failed' && meal.correction && meal.calories != null ? (
          <p className="note" role="status">
            {meal.estimateError === 'daily_limit' ? 'Today’s estimates are used up · your numbers are kept' : 'Couldn’t re-estimate with your fix · your numbers are kept'}{' '}
            {meal.estimateError === 'daily_limit' ? null : (
              <Button className="small" onClick={() => sendFix(meal.correction ?? '')} busy={busy === 'fix'}>
                Try again
              </Button>
            )}
          </p>
        ) : null}
        {status === 'failed' || status === 'limit' ? <p className="note">{status === 'limit' ? 'Today’s estimates are used up. Add the numbers by hand below, or fix it tomorrow.' : 'Nokaru couldn’t estimate this one. Add the numbers by hand below, or say what to fix.'}</p> : null}
        {estimating ? <p className="muted t-caption">The numbers appear here as soon as the estimate is in.</p> : null}
      </div>

      <form id="meal-form" className="stack" onSubmit={save} noValidate>
        <Field label="What you ate">{(p) => <TextArea {...p} rows={2} value={form.description} maxLength={MAX_DESCRIPTION} onChange={(e) => set({ description: e.target.value })} />}</Field>
        <div className="form-row three">
          <Field label="Meal">
            {(p) => (
              <Select {...p} value={form.slot} onChange={(e) => set({ slot: e.target.value as Slot })}>
                {SLOTS.map((s) => (
                  <option key={s} value={s}>
                    {SLOT_ONE[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Day">{(p) => <Input {...p} type="date" value={form.date} max={today} onChange={(e) => e.target.value && set({ date: e.target.value })} />}</Field>
          <Field label="Time">{(p) => <Input {...p} type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />}</Field>
        </div>

        {numbersLocked ? null : form.drafts.length ? (
          <ItemsEditor drafts={form.drafts} onChange={(drafts) => set({ drafts })} foods={foods} errorIndex={error?.index ?? null} onAnswer={amountQuestionsOn ? answer : undefined} />
        ) : (
          <div className="stack">
            <div className="form-row">
              <Field label="Calories">{(p) => <Input {...p} className="num" inputMode="numeric" value={form.kcal} onChange={(e) => set({ kcal: kcalInput(e.target.value) })} />}</Field>
              <Field label="Protein in grams">{(p) => <Input {...p} className="num" inputMode="decimal" value={form.protein} onChange={(e) => set({ protein: gramsInput(e.target.value) })} />}</Field>
            </div>
            <div className="toolbar">
              <Button icon="plus" onClick={() => set({ drafts: [blankDraft()] })}>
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
        {!numbersLocked && !exact && dirty ? <p className="field-hint">Changing a number makes it a hand edit. A re-estimate keeps it.</p> : null}
      </form>

      {/* Fix this: a correction in a few words re-estimates the meal (meal-finetune.md §C) */}
      <section className="sub-section" aria-labelledby="fix-h">
        <h3 id="fix-h" className="t-label sub-head">
          Fix this
        </h3>
        {exact ? (
          <p className="muted t-caption">Exact numbers from a label. A re-estimate never replaces them.</p>
        ) : (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              sendFix(fix);
            }}
          >
            <Field label="What to fix" hint={dirty ? 'Re-estimating replaces changes you haven’t saved.' : 'Say what’s off, like “whole milk, not skim”, and it re-estimates.'}>
              {(p) => <Input {...p} value={fix} maxLength={MAX_CORRECTION} onChange={(e) => setFix(e.target.value)} disabled={pendingRow} />}
            </Field>
            <Button type="submit" busy={busy === 'fix'} disabled={!fix.trim() || pendingRow}>
              Re-estimate
            </Button>
          </form>
        )}
      </section>

      {/* Amount eaten (§H) and the rest as a leftover (§G) */}
      <section className="sub-section" aria-labelledby="eaten-h">
        <h3 id="eaten-h" className="t-label sub-head">
          Amount eaten
        </h3>
        <div className="eaten-row" role="group" aria-labelledby="eaten-h">
          {EATEN_CHOICES.map((c) => (
            <button key={c.value} type="button" className="eaten-btn num" aria-pressed={round2(servings) === c.value} onClick={() => eat(c.value)} disabled={busy === 'eaten' || pendingRow || dirty}>
              {c.label}
            </button>
          ))}
        </div>
        <form
          className="inline-form narrow"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(other.replace(',', '.'));
            if (!(n >= MIN_EATEN && n <= MAX_EATEN)) return toast('From 0.1 to 10 times the meal.');
            eat(n);
            setOther('');
          }}
        >
          <Field label="Other, times the meal" hint="From 0.1 to 10 times the meal.">
            {(p) => <Input {...p} className="num" inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 5))} disabled={pendingRow || dirty} />}
          </Field>
          <Button type="submit" disabled={!other || pendingRow || dirty}>
            Apply
          </Button>
        </form>
        {dirty ? <p className="field-hint">Save or cancel your changes first.</p> : null}
        {canSaveRest ? (
          <Button icon="plus" onClick={saveRest} busy={busy === 'rest'}>
            Save the rest for later
          </Button>
        ) : null}
      </section>

      {/* Restaurant portion: re-estimates bigger */}
      <section className="sub-section">
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(meal.restaurantPortion)}
            disabled={exact || pendingRow || busy === 'restaurant'}
            onChange={(e) => {
              const on = e.target.checked;
              void run('restaurant', async () => {
                await update('meal-entries', meal.documentId, { restaurantPortion: on });
                toast(on ? 'Re-estimated as a restaurant portion' : 'Restaurant portion off');
              });
            }}
          />
          <span>
            Restaurant portion
            <span className="field-hint">{exact ? 'Label numbers are exact, so this is off.' : 'On for restaurant and takeout meals. Re-estimates and replaces these numbers.'}</span>
          </span>
        </label>
      </section>

      {/* Label numbers (§A) */}
      <section className="sub-section" aria-labelledby="label-h">
        <h3 id="label-h" className="t-label sub-head">
          Label numbers
        </h3>
        {exact && meal.label && !labelOpen ? (
          <>
            <p className="num">
              {gramsText(meal.label.servingsEaten)} × {meal.label.servingSize} · {groupInt(meal.label.kcalPerServing)} kcal · {gramsText(meal.label.proteinPerServing)} g protein per serving
            </p>
            <p className="muted t-caption">Exact numbers. A re-estimate never replaces them.</p>
            <div className="toolbar">
              <Button icon="edit" onClick={openLabel}>
                Edit label numbers
              </Button>
              <Button tone="ghost" busy={busy === 'clear'} onClick={() => void run('clear', () => update('meal-entries', meal.documentId, { label: null }).then(() => toast('Label cleared')))}>
                Clear label
              </Button>
            </div>
          </>
        ) : labelOpen ? (
          <form className="stack" onSubmit={applyLabel} noValidate>
            <Field label="Serving" hint="As the label says, like “1 bar (40 g)”. Only the totals? Leave “serving” and type the totals.">
              {(p) => <Input {...p} value={lab.servingSize} maxLength={100} onChange={(e) => setLab({ ...lab, servingSize: e.target.value })} />}
            </Field>
            <div className="form-row three">
              <Field label="Calories per serving">{(p) => <Input {...p} className="num" inputMode="numeric" value={lab.kcal} onChange={(e) => setLab({ ...lab, kcal: kcalInput(e.target.value) })} />}</Field>
              <Field label="Protein per serving, g">{(p) => <Input {...p} className="num" inputMode="decimal" value={lab.protein} onChange={(e) => setLab({ ...lab, protein: gramsInput(e.target.value) })} />}</Field>
              <Field label="Servings eaten">{(p) => <Input {...p} className="num" inputMode="decimal" value={lab.servings} onChange={(e) => setLab({ ...lab, servings: e.target.value.replace(/[^0-9.,]/g, '').slice(0, 5) })} />}</Field>
            </div>
            {labError ? (
              <p className="field-error" role="alert">
                {labError}
              </p>
            ) : null}
            <p className="field-hint">Replaces the numbers above, including changes you haven’t saved.</p>
            <div className="toolbar">
              <Button type="submit" tone="primary" busy={busy === 'label'}>
                Use these numbers
              </Button>
              <Button tone="ghost" onClick={() => setLabelOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button onClick={openLabel} disabled={pendingRow}>
            Use the label numbers
          </Button>
        )}
      </section>

      {/* Keep it, repeat it, or delete it */}
      <section className="sub-section" aria-labelledby="more-h">
        <h3 id="more-h" className="t-label sub-head">
          More
        </h3>
        {usualName !== null ? (
          <form className="inline-form" onSubmit={saveUsual}>
            <Field label="Name for My usuals">{(p) => <Input {...p} value={usualName} maxLength={MAX_NAME} onChange={(e) => setUsualName(e.target.value)} autoFocus />}</Field>
            <Button type="submit" tone="primary" busy={busy === 'usual'} disabled={!usualName.trim()}>
              Save usual
            </Button>
            <Button tone="ghost" onClick={() => setUsualName(null)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div>
            <Button icon="star" onClick={() => setUsualName(meal.description.slice(0, MAX_NAME))} disabled={meal.calories == null || pendingRow}>
              Save to My usuals
            </Button>
            {meal.calories == null ? <p className="field-hint">Add the numbers first to save it as a usual.</p> : null}
          </div>
        )}
        <div className="inline-form">
          <Field label="Log again today as">
            {(p) => (
              <Select {...p} value={againSlot} onChange={(e) => setAgainSlot(e.target.value as Slot)}>
                {SLOTS.map((s) => (
                  <option key={s} value={s}>
                    {SLOT_ONE[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button icon="copy" onClick={logAgain} busy={busy === 'again'} disabled={meal.calories == null || pendingRow}>
            Log again today
          </Button>
        </div>
        <p className="field-hint">The same numbers, as a new meal. Nothing is estimated again.</p>
        <div>
          <Button tone="danger" icon="trash" onClick={del} busy={busy === 'delete'} disabled={pendingRow}>
            Delete meal
          </Button>
        </div>
        <p className="muted t-caption">
          Logged for {formatLong(meal.localDate)} at {timeText(meal.eatenAt, tz)}.
        </p>
      </section>
    </Panel>
  );
}
