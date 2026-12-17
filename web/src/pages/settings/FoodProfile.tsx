import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AVOID_SCOPES, CUISINES, DAIRY, EQUIPMENT, FOOD_PROFILE_LIMITS, foldText, LUNCH_REPEATS, BATCH_STYLES, PROTEINS, RATINGS, SPICE_LEVELS, TEXTURES, WEEKNIGHT_MINUTES } from '@nokaru/shared/food-profile';
import { Button, ConfirmButton, Empty, Field, Input, Loading, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { api } from '../../data/api';
import { useAppConfig } from '../../data/store';
import { apiPatch, Section, useProfile } from './common';

/** The food questions' words (app/src/features/foodProfile/copy.ts). */
const C = {
  title: 'Food you like',
  intro: "Answer what you like and skip the rest. We'll show recipes that suit you first.",
  notSafety: "This isn't for allergies: Nokaru can't check ingredients for those.",
  save: 'Save answers',
  saved: 'Saved',
  clear: 'Clear my answers',
  clearConfirm: 'Clear answers',
  cleared: 'Answers cleared',
  avoidPlaceholder: 'A food, e.g. okra',
  avoidTooMany: "That's the most you can add (20).",
  avoidDuplicate: 'Already on your list.',
  off: 'Food questions need a newer Nokaru server.',
  hiddenBySetting: 'The food questions are hidden while the eating-disorder setting is on (set in the phone app).',
} as const;

const LABELS: Record<string, string> = {
  american: 'American', mexican: 'Mexican', italian: 'Italian', chinese: 'Chinese', japanese: 'Japanese', korean: 'Korean', thai: 'Thai', vietnamese: 'Vietnamese', indian: 'Indian', mediterranean: 'Mediterranean', middleEastern: 'Middle Eastern', bbq: 'BBQ',
  chicken: 'Chicken', beef: 'Beef', pork: 'Pork', turkey: 'Turkey', fish: 'Fish', shellfish: 'Shellfish', eggs: 'Eggs', tofu: 'Tofu', beans: 'Beans', lentils: 'Lentils', proteinPowder: 'Protein powder', jerky: 'Jerky',
  milk: 'Milk', cheese: 'Cheese', greekYogurt: 'Greek yogurt', yogurt: 'Yogurt', cottageCheese: 'Cottage cheese', butter: 'Butter',
  mushy: 'Mushy', slimy: 'Slimy', chewy: 'Chewy', crunchy: 'Crunchy', creamy: 'Creamy', gritty: 'Gritty',
  stovetop: 'Stovetop', oven: 'Oven', airFryer: 'Air fryer', microwave: 'Microwave', slowCooker: 'Slow cooker', pressureCooker: 'Pressure cooker', grill: 'Grill', blender: 'Blender', riceCooker: 'Rice cooker', sheetPan: 'Sheet pan',
};
const RATING: Record<string, string> = { love: 'Love', like: 'Like', limited: 'Now and then', hiddenOnly: 'Only mixed in', avoid: 'Avoid' };
const SCOPE: Record<string, string> = { any: 'None at all', visible: 'Fine blended or powdered', plain: 'Fine cooked into something' };
const SPICE: Record<string, string> = { none: 'Not at all', mild: 'Mild', medium: 'Medium', hot: 'Hot' };
const MINUTES: Record<number, string> = { 15: '15 minutes', 30: '30 minutes', 45: '45 minutes', 60: 'An hour or more' };
const BATCH: Record<string, string> = { fresh: 'Fresh each time', components: 'Batch the parts, mix during the week', mealPrep: 'Full meal prep', mix: 'A mix' };
const LUNCH: Record<string, string> = { same: 'Yes, the same is fine', some: 'A few different ones', varied: 'I like it varied' };

type Rated = { item: string; rating: string };
type Avoid = { item: string; scope: string };
interface Answers {
  cuisines: string[] | null;
  proteins: Rated[] | null;
  dairy: Rated[] | null;
  avoid: Avoid[] | null;
  textures: string[] | null;
  spice: string | null;
  weeknightMinutes: number | null;
  equipment: string[] | null;
  batchStyle: string | null;
  lunchRepeat: string | null;
  notes: string | null;
}
const EMPTY: Answers = { cuisines: null, proteins: null, dairy: null, avoid: null, textures: null, spice: null, weeknightMinutes: null, equipment: null, batchStyle: null, lunchRepeat: null, notes: null };
const KEY = ['settings', 'food-profile'] as const;

export function FoodProfilePage() {
  const cfg = useAppConfig();
  const profile = useProfile();
  const on = cfg.foodProfile === true && profile?.eatingDisorderSafe !== true;
  const q = useQuery({
    queryKey: KEY,
    enabled: on,
    queryFn: async () => {
      const r = await api<{ data?: Partial<Answers> | null } & Partial<Answers>>('GET', '/api/me/food-profile');
      const d = r && 'data' in r ? r.data : r;
      return d ? ({ ...EMPTY, ...d } as Answers) : null;
    },
  });
  return (
    <>
      <PageHead title={C.title} sub={C.intro} />
      {cfg.foodProfile !== true ? <p className="note">{C.off}</p> : profile?.eatingDisorderSafe ? <p className="note">{C.hiddenBySetting}</p> : q.isPending ? <Loading /> : q.isError ? <Empty title="Can’t load your answers right now" /> : <FoodForm key={JSON.stringify(q.data)} stored={q.data ?? null} />}
    </>
  );
}

function FoodForm({ stored }: { stored: Answers | null }) {
  const qc = useQueryClient();
  const { toast, fail } = useToast();
  const [a, setA] = useState<Answers>(stored ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [avoidText, setAvoidText] = useState('');
  const [avoidErr, setAvoidErr] = useState<string | null>(null);
  const set = <K extends keyof Answers>(k: K, v: Answers[K]) => setA((x) => ({ ...x, [k]: v }));
  const base = stored ?? EMPTY;
  const changed = (Object.keys(EMPTY) as (keyof Answers)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(base[k]));

  const toggle = (k: 'cuisines' | 'textures' | 'equipment', v: string) => {
    const cur = a[k] ?? [];
    set(k, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  };
  const rate = (k: 'proteins' | 'dairy', item: string, rating: string) => {
    const cur = (a[k] ?? []).filter((x) => x.item !== item);
    set(k, rating ? [...cur, { item, rating }] : cur);
  };
  const addAvoid = () => {
    const t = avoidText.trim();
    const cur = a.avoid ?? [];
    if (!t) return;
    if (cur.length >= FOOD_PROFILE_LIMITS.avoid) return setAvoidErr(C.avoidTooMany);
    if (cur.some((x) => foldText(x.item) === foldText(t))) return setAvoidErr(C.avoidDuplicate);
    set('avoid', [...cur, { item: t.slice(0, FOOD_PROFILE_LIMITS.avoidItem), scope: 'any' }]);
    setAvoidText('');
    setAvoidErr(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const patch: Record<string, unknown> = Object.fromEntries(changed.map((k) => [k, k === 'notes' ? a.notes?.trim() || null : a[k]]));
      patch.finished = true;
      await apiPatch('/api/me/food-profile', patch);
      await qc.invalidateQueries({ queryKey: KEY });
      toast(C.saved);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    setBusy(true);
    try {
      await api('DELETE', '/api/me/food-profile');
      await qc.invalidateQueries({ queryKey: KEY });
      toast(C.cleared);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const chips = (k: 'cuisines' | 'textures' | 'equipment', values: readonly string[], legend: string) => (
    <fieldset className="set-chips">
      <legend className="set-legend">{legend}</legend>
      {values.map((v) => (
        <label key={v} className={`set-chip-check${(a[k] ?? []).includes(v) ? ' on' : ''}`}>
          <input type="checkbox" checked={(a[k] ?? []).includes(v)} onChange={() => toggle(k, v)} />
          {LABELS[v] ?? v}
        </label>
      ))}
      <SkipLine value={a[k]} onSkip={() => set(k, null)} onNone={() => set(k, [])} />
    </fieldset>
  );
  const ratings = (k: 'proteins' | 'dairy', items: readonly string[], title: string) => (
    <Section title={title} sub="Rate the ones you have a view on.">
      <table className="data set-rate-table">
        <caption className="sr-only">{title}</caption>
        <tbody>
          {items.map((item) => {
            const cur = (a[k] ?? []).find((x) => x.item === item)?.rating ?? '';
            return (
              <tr key={item}>
                <th scope="row">{LABELS[item] ?? item}</th>
                <td>
                  <select className="input" aria-label={`${LABELS[item] ?? item}: how you feel about it`} value={cur} onChange={(e) => rate(k, item, e.target.value)}>
                    <option value="">Not rated</option>
                    {RATINGS.map((r) => (
                      <option key={r} value={r}>
                        {RATING[r]}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Section>
  );
  const pick = <K extends 'spice' | 'batchStyle' | 'lunchRepeat'>(k: K, values: readonly string[], words: Record<string, string>, legend: string) => (
    <Field label={legend}>
      {(p) => (
        <select {...p} className="input" value={a[k] ?? ''} onChange={(e) => set(k, (e.target.value || null) as Answers[K])}>
          <option value="">Skipped</option>
          {values.map((v) => (
            <option key={v} value={v}>
              {words[v]}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <form onSubmit={submit} className="set-stack">
      <p className="muted t-caption">{C.notSafety}</p>
      <div className="set-grid">
        <Section title="Which cuisines do you like?">{chips('cuisines', CUISINES, 'Cuisines')}</Section>
        <Section title="Any textures you don't like?">{chips('textures', TEXTURES, 'Textures')}</Section>
        {ratings('proteins', PROTEINS, 'Which proteins do you eat?')}
        {ratings('dairy', DAIRY, 'And dairy?')}
        <Section title="Anything you avoid?" sub="Add a food and say how strictly.">
          <div className="set-inline">
            <Field label="Food to avoid" error={avoidErr}>
              {(p) => (
                <Input
                  {...p}
                  value={avoidText}
                  maxLength={FOOD_PROFILE_LIMITS.avoidItem}
                  placeholder={C.avoidPlaceholder}
                  onChange={(e) => setAvoidText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addAvoid();
                    }
                  }}
                />
              )}
            </Field>
            <Button onClick={addAvoid}>Add</Button>
          </div>
          <ul className="list">
            {(a.avoid ?? []).map((x) => (
              <li key={x.item} className="set-row">
                <span className="title">{x.item}</span>
                <span className="toolbar">
                  <select className="input" aria-label={`${x.item}: how strictly`} value={x.scope} onChange={(e) => set('avoid', (a.avoid ?? []).map((y) => (y.item === x.item ? { ...y, scope: e.target.value } : y)))}>
                    {AVOID_SCOPES.map((s) => (
                      <option key={s} value={s}>
                        {SCOPE[s]}
                      </option>
                    ))}
                  </select>
                  <Button tone="ghost" aria-label={`Remove ${x.item}`} onClick={() => set('avoid', (a.avoid ?? []).filter((y) => y.item !== x.item))}>
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="How you cook">
          <div className="set-stack">
            {pick('spice', SPICE_LEVELS, SPICE, 'How spicy?')}
            <Field label="How long can a weeknight dinner take?">
              {(p) => (
                <select {...p} className="input" value={a.weeknightMinutes ?? ''} onChange={(e) => set('weeknightMinutes', e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Skipped</option>
                  {WEEKNIGHT_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {MINUTES[m]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {pick('batchStyle', BATCH_STYLES, BATCH, 'How do you like to cook?')}
            {pick('lunchRepeat', LUNCH_REPEATS, LUNCH, 'Is the same lunch most days fine?')}
          </div>
        </Section>
        <Section title="What do you cook with?">{chips('equipment', EQUIPMENT, 'Equipment')}</Section>
        <Section title="Anything else?">
          <Field label="Notes" hint={`${FOOD_PROFILE_LIMITS.notes - (a.notes ?? '').length} characters left`}>
            {(p) => <Input {...p} value={a.notes ?? ''} maxLength={FOOD_PROFILE_LIMITS.notes} placeholder="Anything that helps, in one line" onChange={(e) => set('notes', e.target.value.replace(/[\r\n]+/g, ' '))} />}
          </Field>
        </Section>
      </div>
      <div className="toolbar">
        <Button type="submit" tone="primary" busy={busy} disabled={!changed.length}>
          {C.save}
        </Button>
        {stored ? (
          <ConfirmButton confirmLabel={C.clearConfirm} busy={busy} onConfirm={() => void clear()}>
            {C.clear}
          </ConfirmButton>
        ) : null}
      </div>
    </form>
  );
}

function SkipLine({ value, onSkip, onNone }: { value: unknown[] | null; onSkip: () => void; onNone: () => void }) {
  return (
    <p className="muted t-caption set-skip">
      {value === null ? 'Skipped' : value.length === 0 ? 'None of these' : `${value.length} picked`}
      {value !== null ? (
        <button type="button" className="set-textbtn" onClick={onSkip}>
          Mark skipped
        </button>
      ) : (
        <button type="button" className="set-textbtn" onClick={onNone}>
          None of these
        </button>
      )}
    </p>
  );
}
