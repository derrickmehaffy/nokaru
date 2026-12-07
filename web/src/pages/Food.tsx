import { Link, useNavigate, useParams } from 'react-router';
import { useMemo, useState } from 'react';
import { useData } from '../data/DataContext';
import { addDays, formatLong, formatMedium, formatTime } from '../data/dates';
import { dayTotals, loggedAverage } from '../data/select';
import { SLOTS, type Meal, type MealSource } from '../data/types';
import { BarChart } from '../ui/charts';
import { Icon } from '../ui/Icon';
import { Card, InTheApp, PageHead, Seg, Stat, fmt1, fmtInt } from '../ui/parts';

const RANGES = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
] as const;
type Range = (typeof RANGES)[number]['value'];

const SOURCE_LABEL: Record<MealSource, string> = {
  ai: 'Estimated',
  photo: 'From a photo',
  label: 'From a label',
  recipe: 'Recipe',
  saved: 'My usual',
  manual: 'Typed numbers',
};
const SLOT_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' } as const;

function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : String(c))).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

export function Food() {
  const { data } = useData();
  const [range, setRange] = useState<Range>('30');
  const { today, targets } = data;
  const from = addDays(today, -Number(range) + 1);

  const days = useMemo(() => dayTotals(data, from, today), [data, from, today]);
  const avgCal = loggedAverage(days, 'calories');
  const avgPro = loggedAverage(days, 'proteinG');
  const logged = days.filter((d) => d.meals > 0).length;
  const onTarget = days.filter((d) => d.meals > 0 && d.date !== today && Math.abs(d.calories - targets.calories) <= targets.calories * 0.1).length;

  const sources = useMemo(() => {
    const ms = data.meals.filter((m) => m.localDate >= from);
    const by = new Map<MealSource, number>();
    for (const m of ms) by.set(m.source, (by.get(m.source) ?? 0) + 1);
    return { total: ms.length, rows: [...by.entries()].sort((a, b) => b[1] - a[1]) };
  }, [data, from]);

  const topMeals = useMemo(() => {
    const by = new Map<string, { n: number; kcal: number }>();
    for (const m of data.meals.filter((x) => x.localDate >= from)) {
      const h = by.get(m.description) ?? { n: 0, kcal: 0 };
      by.set(m.description, { n: h.n + 1, kcal: h.kcal + m.calories });
    }
    return [...by.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6);
  }, [data, from]);

  return (
    <>
      <PageHead
        title="Food"
        sub={`${formatMedium(from)} – ${formatMedium(today)}`}
        actions={<Seg label="Range" options={[...RANGES]} value={range} onChange={setRange} />}
      />
      <div className="grid">
        <Card className="span-12">
          <div className="stat-row">
            <Stat value={avgCal === null ? '–' : fmtInt(avgCal)} unit="kcal" label={`Average a logged day (target ${fmtInt(targets.calories)})`} />
            <Stat value={avgPro === null ? '–' : fmtInt(avgPro)} unit="g" label={`Protein a logged day (target ${targets.proteinG})`} color="var(--protein)" />
            <Stat value={`${logged}`} unit={`/ ${days.length}`} label="Days logged" />
            <Stat value={`${onTarget}`} unit="days" label="Within 10% of target" />
          </div>
        </Card>

        <Card title="Calories" className="span-6">
          <BarChart
            title={`Calories a day, ${RANGES.find((r) => r.value === range)!.label}`}
            data={days.map((d) => ({ date: d.date, value: d.meals ? d.calories : null, muted: d.date === today }))}
            target={targets.calories}
            color="var(--accent)"
          />
          <div className="legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Logged
            </span>
            <span>
              <i style={{ border: '1px dashed var(--muted)' }} />
              Target
            </span>
          </div>
        </Card>
        <Card title="Protein" className="span-6">
          <BarChart
            title="Protein a day"
            data={days.map((d) => ({ date: d.date, value: d.meals ? d.proteinG : null, muted: d.date === today, label: `${d.proteinG} g` }))}
            target={targets.proteinG}
            color="var(--protein)"
            format={(n) => `${Math.round(n)}`}
          />
          <div className="legend">
            <span>
              <i style={{ background: 'var(--protein)' }} />
              Grams
            </span>
            <span>
              <i style={{ border: '1px dashed var(--muted)' }} />
              Target
            </span>
          </div>
        </Card>

        <Card
          title="Day by day"
          className="span-8"
          action={
            <button
              type="button"
              className="btn small"
              onClick={() =>
                downloadCsv(`nokaru-food-${from}-to-${today}.csv`, [
                  ['date', 'meals', 'calories', 'protein_g', 'day_off'],
                  ...days.map((d) => [d.date, d.meals, d.calories, d.proteinG, d.dayOff ? 'yes' : '']),
                ])
              }
            >
              <Icon name="download" size={16} /> CSV
            </button>
          }
        >
          <div className="table-wrap" tabIndex={0}>
            <table className="data">
              <caption className="sr-only">Calories and protein for each day in the range, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col" className="r">
                    Meals
                  </th>
                  <th scope="col" className="r">
                    kcal
                  </th>
                  <th scope="col" className="r">
                    Protein
                  </th>
                  <th scope="col" className="r">
                    vs target
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...days].reverse().map((d) => {
                  const diff = d.calories - targets.calories;
                  return (
                    <tr key={d.date}>
                      <th scope="row" style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'var(--text)', fontSize: 14, borderBottom: '1px solid var(--border)' }}>
                        <Link to={`/food/${d.date}`}>{formatMedium(d.date)}</Link>
                        {d.dayOff ? (
                          <span className="chip" style={{ marginLeft: 8 }}>
                            Day off
                          </span>
                        ) : null}
                      </th>
                      <td className="r">{d.meals || '–'}</td>
                      <td className="r">{d.meals ? fmtInt(d.calories) : '–'}</td>
                      <td className="r">{d.meals ? `${d.proteinG} g` : '–'}</td>
                      <td className="r" style={{ color: d.meals && d.date !== today ? (Math.abs(diff) <= targets.calories * 0.1 ? 'var(--accent)' : 'var(--muted)') : 'var(--muted)' }}>
                        {d.meals && d.date !== today ? `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${fmtInt(Math.abs(diff))}` : '–'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="span-4" style={{ display: 'grid', gap: 'var(--gap)', alignContent: 'start' }}>
          <Card title="How meals were logged">
            <ul className="list">
              {sources.rows.map(([src, n]) => (
                <li key={src} style={{ padding: '8px 0' }}>
                  <span>{SOURCE_LABEL[src]}</span>
                  <span className="figure">
                    {n} <span className="muted">· {Math.round((n / sources.total) * 100)}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Most often">
            <ul className="list">
              {topMeals.map(([desc, v]) => (
                <li key={desc} style={{ padding: '8px 0' }}>
                  <div className="main-col">
                    <div className="title">{desc}</div>
                    <div className="sub">about {fmtInt(v.kcal / v.n)} kcal</div>
                  </div>
                  <span className="figure">{v.n}×</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

export function FoodDay() {
  const { date = '' } = useParams();
  const { data } = useData();
  const nav = useNavigate();
  const meals = data.meals.filter((m) => m.localDate === date);
  const total = meals.reduce((s, m) => s + m.calories, 0);
  const protein = meals.reduce((s, m) => s + m.proteinG, 0);
  const off = data.daysOff.some((d) => d.localDate === date);
  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);

  if (!valid) return <p className="empty">That isn’t a date.</p>;

  return (
    <>
      <PageHead
        title={formatLong(date)}
        sub={
          <>
            <Link to="/food">Food</Link> · {meals.length} meals{off ? ' · day off' : ''}
          </>
        }
        actions={
          <>
            <button type="button" className="icon-btn" onClick={() => nav(`/food/${prev}`)} aria-label={`Previous day, ${formatMedium(prev)}`}>
              <Icon name="chevronLeft" />
            </button>
            <button type="button" className="icon-btn" onClick={() => nav(`/food/${next}`)} disabled={next > data.today} aria-label={`Next day, ${formatMedium(next)}`}>
              <Icon name="chevronRight" />
            </button>
          </>
        }
      />
      <div className="split">
        <div style={{ display: 'grid', gap: 'var(--gap)' }}>
          {meals.length === 0 ? (
            <Card>
              <p className="empty">{off ? 'A day off: nothing to log.' : 'Nothing logged this day.'}</p>
            </Card>
          ) : (
            SLOTS.map((slot) => {
              const ms = meals.filter((m) => m.slot === slot);
              if (!ms.length) return null;
              return (
                <Card key={slot} title={SLOT_LABEL[slot]}>
                  {ms.map((m) => (
                    <MealBlock key={m.id} meal={m} />
                  ))}
                </Card>
              );
            })
          )}
        </div>
        <div className="sticky" style={{ display: 'grid', gap: 'var(--gap)' }}>
          <Card title="Day total">
            <div className="stat-row" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <Stat value={fmtInt(total)} unit={`/ ${fmtInt(data.targets.calories)}`} label="kcal" />
              <Stat value={fmtInt(protein)} unit={`/ ${data.targets.proteinG} g`} label="Protein" color="var(--protein)" />
            </div>
          </Card>
          <InTheApp what="Adding, editing or deleting a meal" />
        </div>
      </div>
    </>
  );
}

function MealBlock({ meal }: { meal: Meal }) {
  return (
    <div style={{ padding: '4px 0 12px', borderBottom: '1px solid var(--border)', marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <div>
          <div className="t-title" style={{ fontSize: 16 }}>
            {meal.description}
          </div>
          <div className="toolbar" style={{ marginTop: 4 }}>
            <span className="t-caption muted">{formatTime(meal.eatenAt)}</span>
            <span className="chip">{SOURCE_LABEL[meal.source]}</span>
            {meal.edited ? <span className="chip gold">Edited by you</span> : null}
          </div>
        </div>
        <div className="num" style={{ textAlign: 'right' }}>
          <div className="t-title num">{fmtInt(meal.calories)} kcal</div>
          <div className="t-label" style={{ color: 'var(--protein)' }}>
            {fmt1(meal.proteinG)} g protein
          </div>
        </div>
      </div>
      {meal.items.length ? (
        <div className="table-wrap" style={{ marginTop: 8 }} tabIndex={0}>
          <table className="data">
            <caption className="sr-only">Items in {meal.description}</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Amount</th>
                <th scope="col" className="r">
                  kcal
                </th>
                <th scope="col" className="r">
                  Protein
                </th>
              </tr>
            </thead>
            <tbody>
              {meal.items.map((i) => (
                <tr key={i.name}>
                  <td>{i.name}</td>
                  <td className="muted">{i.portion}</td>
                  <td className="r">{fmtInt(i.calories)}</td>
                  <td className="r">{fmt1(i.proteinG)} g</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
