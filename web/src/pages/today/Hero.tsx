/**
 * The page's one bold moment: what's left of today's calories, as one large number, over the
 * meal-segment bar (app/src/features/today/Hero.tsx and SegmentBar.tsx). Over the target is plain
 * text, never red; past the target the bar continues as a neutral hatch.
 */
import { group, heroState, type DailyTargets } from './logic';
import type { Meal } from './useToday';

const TINTS = ['var(--seg1)', 'var(--seg2)', 'var(--seg3)', 'var(--seg4)'];

export function Hero({ meals, eaten, protein, targets, week }: { meals: Meal[]; eaten: number; protein: number; targets: DailyTargets | null; week: { avgKcal: number; days: number } | null }) {
  const target = targets?.calories ?? null;
  const state = target != null ? heroState(eaten, target) : null;
  let big = group(eaten);
  let unit = 'kcal eaten';
  if (state?.kind === 'left') {
    big = group(state.n);
    unit = 'kcal left';
  } else if (state?.kind === 'over') {
    big = `~${group(state.n)}`;
    unit = 'over';
  } else if (state?.kind === 'at') {
    big = '';
    unit = 'Right around your target';
  }

  // Segments, cut at the target; the rest is the hatched overflow.
  const scale = Math.max(target ?? 0, eaten, 1);
  let used = 0;
  const parts: { w: number; tint: string; name: string }[] = [];
  meals.forEach((m, i) => {
    const kcal = m.calories ?? 0;
    const room = target == null ? kcal : Math.max(0, target - used);
    const w = Math.min(kcal, room);
    used += kcal;
    if (w > 0) parts.push({ w, tint: TINTS[i % TINTS.length], name: m.description });
  });
  const overflow = target != null && eaten > target ? eaten - target : 0;
  const pct = (n: number) => `${(n / scale) * 100}%`;
  const proteinTarget = targets?.proteinG ?? null;

  return (
    <section className="card td-hero" aria-labelledby="td-hero-h">
      <h2 id="td-hero-h" className="td-kicker">
        Calories today
      </h2>
      <p className="td-hero-figure">
        {big ? <span className="td-hero-num">{big}</span> : null}
        <span className={big ? 'td-hero-unit' : 'td-hero-at'}>{unit}</span>
      </p>
      {target != null ? (
        <p className="td-hero-ratio num">
          <span>{group(eaten)}</span> <span className="muted">/ {group(target)} kcal eaten</span>
        </p>
      ) : null}

      <div className="td-seg" aria-hidden="true">
        {parts.map((p, i) => (
          <span key={i} className="td-seg-part" style={{ width: pct(p.w), background: p.tint }} title={p.name} />
        ))}
        {overflow > 0 ? <span className="td-seg-over" style={{ width: pct(overflow) }} /> : null}
        {target != null && eaten > target ? <span className="td-seg-tick" style={{ left: pct(target) }} /> : null}
      </div>

      <div className="td-hero-foot">
        <div className="td-protein">
          <div className="td-row-between t-label">
            <span>Protein</span>
            <span className="num">
              {group(protein)}
              {proteinTarget != null ? ` / ${group(proteinTarget)}` : ''} g
            </span>
          </div>
          <div className="meter protein" aria-hidden="true">
            <span style={{ width: `${proteinTarget ? Math.min(100, (protein / proteinTarget) * 100) : 0}%` }} />
          </div>
        </div>
        {week && target != null ? (
          <p className="td-week-avg t-caption muted">
            Past 7 days: {group(week.avgKcal)} a day on average ({week.days} logged days) · target {group(target)}
          </p>
        ) : null}
      </div>
    </section>
  );
}
