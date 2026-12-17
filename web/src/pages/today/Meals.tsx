/**
 * Today's meals by slot, each slot with its own "Add", and the "Log meal" panel. A typed meal is
 * sent with its description only (`source: 'ai'`, no numbers), so the server estimates it inside
 * the create, as the app's typed flow does (app/src/features/today/logic.ts logTextMeal).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { defaultSlot } from '@nokaru/shared/dates';
import { useWrites } from '../../data/store';
import { formatTime } from '../../data/dates';
import { Button, Field, Panel, TextArea, useToast } from '../../ui/kit';
import { Seg } from '../../ui/parts';
import { group, mealFigure, mealStatus, SLOT_LABEL, SLOTS, type Slot } from './logic';
import type { Meal } from './useToday';

export function Meals({ meals, onLog }: { meals: Meal[]; onLog: (slot: Slot) => void }) {
  return (
    <section className="card td-meals" aria-labelledby="td-meals-h">
      <div className="card-head">
        <h2 id="td-meals-h">Meals</h2>
        <Link to="/food">Food</Link>
      </div>
      <div className="td-slots">
        {SLOTS.map((slot) => {
          const list = meals.filter((m) => m.slot === slot);
          const kcal = list.reduce((s, m) => s + (m.calories ?? 0), 0);
          return (
            <section key={slot} className="td-slot" aria-labelledby={`td-slot-${slot}`}>
              <div className="td-slot-head">
                <h3 id={`td-slot-${slot}`}>{SLOT_LABEL[slot]}</h3>
                {list.length ? <span className="num muted t-label">{group(kcal)} kcal</span> : null}
                <button type="button" className="btn btn-ghost td-add" onClick={() => onLog(slot)}>
                  + Add<span className="sr-only"> {SLOT_LABEL[slot].toLowerCase()}</span>
                </button>
              </div>
              {list.length ? (
                <ul className="list td-meal-list">
                  {list.map((m) => {
                    const st = mealStatus(m);
                    return (
                      <li key={m.documentId}>
                        <div className="main-col">
                          <div className="title td-meal-name">{m.description}</div>
                          <div className="sub">
                            {formatTime(m.eatenAt)}
                            {m.calories != null ? ` · ${Math.round(m.proteinG ?? 0)} g protein` : ''}
                          </div>
                        </div>
                        <div className={`figure${st === 'estimating' ? ' muted td-pulse' : ''}`}>{mealFigure(st, m.calories)}</div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="td-slot-empty t-caption muted">Nothing yet</p>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function LogMealPanel({ open, slot: initial, today, tz, onClose }: { open: boolean; slot: Slot | null; today: string; tz: string; onClose: () => void }) {
  const { create, remove } = useWrites();
  const { toast, fail } = useToast();
  const [text, setText] = useState('');
  const [slot, setSlot] = useState<Slot>('breakfast');
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    setText('');
    setError(null);
    setSlot(initial ?? defaultSlot(new Date(), tz));
    window.setTimeout(() => ref.current?.querySelector('textarea')?.focus(), 0);
  }, [open, initial, tz]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const description = text.trim();
    if (!description) {
      setError('Say what you ate, in a few words.');
      return;
    }
    if (description.length > 500) {
      setError('Keep it under 500 characters.');
      return;
    }
    onClose();
    create('meal-entries', {
      eatenAt: new Date().toISOString(),
      localDate: today,
      slot,
      description,
      calories: null,
      proteinG: null,
      source: 'ai',
    })
      .then((row) => {
        const kcal = row.calories as number | null | undefined;
        toast(kcal != null ? `Meal logged · ~${group(kcal)} kcal` : 'Meal logged', {
          label: 'Undo',
          run: () => void remove('meal-entries', row.documentId).catch(fail),
        });
      })
      .catch(fail);
  };

  return (
    <Panel
      open={open}
      onClose={onClose}
      title="Log meal"
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" type="submit" form="td-log-meal">
            Log meal
          </Button>
        </>
      }
    >
      <form id="td-log-meal" ref={ref} className="td-form" onSubmit={submit}>
        <Field label="What did you eat?" hint="A few words is enough: Nokaru estimates the calories and protein." error={error}>
          {(p) => (
            <TextArea
              {...p}
              rows={3}
              maxLength={500}
              value={text}
              placeholder="Two eggs on toast and a coffee"
              onChange={(e) => {
                setText(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          )}
        </Field>
        <div className="field">
          <span className="td-field-label" id="td-slot-label">
            Meal
          </span>
          <Seg label="Meal" value={slot} onChange={setSlot} options={SLOTS.map((s) => ({ value: s, label: SLOT_LABEL[s] }))} />
        </div>
      </form>
    </Panel>
  );
}
