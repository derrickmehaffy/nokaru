import { BANDS, ingredientGroup, type Band, type Dish } from './fixtures';

/**
 * The E4 analysis (Research's SPEC.md, as amended by the PM): aggregates only. Every function here is
 * pure; the output has no dish ids, no per-dish rows and no model text.
 */

/** One call's outcome, as kept in results.jsonl (numbers, confidence and status only: no model text). */
export interface CallRecord {
  id: string;
  kind: 'photo' | 'typed';
  dishId: string;
  run: number;
  /** ok: an estimate; low: an estimate the model marked low confidence; failed: none; not_food: the photo was refused as not a meal; skipped: no image. */
  status: 'ok' | 'low' | 'failed' | 'not_food' | 'skipped';
  error?: string;
  /** Total kcal as the model returned it (photos: before the calibration factor). */
  kcalRaw?: number;
  /** Photos: the total after calibrateMealPhoto (production's ×factor). */
  kcalCalibrated?: number;
  /** Photos: the displayed range calibrateMealPhoto gives. */
  range?: { low: number; high: number };
  proteinG?: number;
  /** Photos: high/medium/low as returned. Typed meals: 'low', or 'not-low' (the text estimator reports only low vs done). */
  confidence?: 'high' | 'medium' | 'low' | 'not-low';
  items?: Array<{ calories: number; proteinG: number }>;
  /** callCostUsd of the usage the API reported; undefined when no usage came back. */
  costUsd?: number;
}

export type PathName = 'photoRaw' | 'photoCalibrated' | 'typed';
export const PATH_LABEL: Record<PathName, string> = {
  photoRaw: 'Photo, raw',
  photoCalibrated: 'Photo, calibrated',
  typed: 'Typed (low-detail)',
};

// ---- basic statistics -------------------------------------------------------------------------

export const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export const median = (xs: number[]): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** Coefficient of variation in % (population SD over the mean). */
export const cv = (xs: number[]): number => {
  const m = mean(xs);
  return m ? (100 * Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))) / m : 0;
};
/** Signed % error of an estimate against the truth. */
export const pctErr = (est: number, truth: number): number => (100 * (est - truth)) / truth;

/** A seeded PRNG (mulberry32), so the bootstrap is reproducible. */
export const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const quantile = (sorted: number[], q: number): number => {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** A 95% percentile-bootstrap interval for `stat` over `xs`. */
export function bootstrapCi(xs: number[], stat: (s: number[]) => number, opts: { resamples?: number; seed?: number } = {}): [number, number] | null {
  if (xs.length < 2) return null;
  const next = rng(opts.seed ?? 20261202);
  const out: number[] = [];
  for (let r = 0; r < (opts.resamples ?? 2000); r++) {
    const sample = Array.from({ length: xs.length }, () => xs[Math.floor(next() * xs.length)]);
    out.push(stat(sample));
  }
  out.sort((a, b) => a - b);
  return [quantile(out, 0.025), quantile(out, 0.975)];
}

// ---- error summaries --------------------------------------------------------------------------

export interface ErrorSummary {
  n: number;
  /** Mean absolute % error */
  mape: number;
  /** Median absolute % error */
  mdape: number;
  /** Mean signed % error (bias): negative = underestimates */
  biasPct: number;
  /** Shares (0–100) within ±10, ±20, ±30% */
  within10: number;
  within20: number;
  within30: number;
  /** Mean absolute error and mean signed error in the measure's own unit (kcal or g) */
  mae: number;
  biasAbs: number;
}

/** The SPEC's four measures (plus MAE and the signed mean in units) over pairs of estimate and truth. */
export function summarise(pairs: Array<{ est: number; truth: number }>): ErrorSummary {
  const errs = pairs.map((p) => pctErr(p.est, p.truth));
  const abs = errs.map(Math.abs);
  const share = (lim: number) => (abs.length ? (100 * abs.filter((e) => e <= lim).length) / abs.length : NaN);
  return {
    n: pairs.length,
    mape: mean(abs),
    mdape: median(abs),
    biasPct: mean(errs),
    within10: share(10),
    within20: share(20),
    within30: share(30),
    mae: mean(pairs.map((p) => Math.abs(p.est - p.truth))),
    biasAbs: mean(pairs.map((p) => p.est - p.truth)),
  };
}

// ---- per item (dish × path) -------------------------------------------------------------------

const estimated = (r: CallRecord) => (r.status === 'ok' || r.status === 'low') && typeof r.kcalRaw === 'number';

interface ItemEstimate {
  dish: Dish;
  /** Median over the item's successful runs */
  kcal: number;
  proteinG: number;
  runsKcal: number[];
}

/** Each dish's median estimate on a path, over its successful runs (dishes with none are left out). */
export function itemEstimates(records: CallRecord[], dishes: Dish[], path: PathName): ItemEstimate[] {
  const kind = path === 'typed' ? 'typed' : 'photo';
  const out: ItemEstimate[] = [];
  for (const dish of dishes) {
    const ok = records.filter((r) => r.kind === kind && r.dishId === dish.id && estimated(r));
    if (!ok.length) continue;
    const runsKcal = ok.map((r) => (path === 'photoCalibrated' ? (r.kcalCalibrated as number) : (r.kcalRaw as number)));
    out.push({ dish, kcal: median(runsKcal), proteinG: median(ok.map((r) => r.proteinG ?? 0)), runsKcal });
  }
  return out;
}

// ---- the report's aggregates ------------------------------------------------------------------

export interface Consistency {
  /** Items with at least two successful runs */
  n: number;
  /** Mean within-item CV, % */
  meanCv: number;
  medianCv: number;
  /** Share (0–100) of items whose runs differ by more than 20%: (max − min) / mean > 0.2 */
  over20: number;
}

export function consistency(items: ItemEstimate[]): Consistency {
  const multi = items.filter((i) => i.runsKcal.length >= 2);
  const cvs = multi.map((i) => cv(i.runsKcal));
  const over = multi.filter((i) => (Math.max(...i.runsKcal) - Math.min(...i.runsKcal)) / mean(i.runsKcal) > 0.2).length;
  return { n: multi.length, meanCv: mean(cvs), medianCv: median(cvs), over20: multi.length ? (100 * over) / multi.length : NaN };
}

export interface BandFactor {
  band: Band;
  n: number;
  /** Median of truth ÷ raw estimate: the factor that zeroes the band's median signed error */
  factor: number;
  ci: [number, number] | null;
}

/** Per band, the photo factor that would zero the median bias of the RAW estimate, with a bootstrap CI. */
export function bandFactors(items: ItemEstimate[], bandOf: (i: ItemEstimate) => Band): BandFactor[] {
  return BANDS.map((band) => {
    const ratios = items.filter((i) => bandOf(i) === band && i.kcal > 0).map((i) => i.dish.kcal / i.kcal);
    return { band, n: ratios.length, factor: median(ratios), ci: bootstrapCi(ratios, median) };
  });
}

/** The band a kcal figure falls in (used to band the photos by their own raw estimate, as production would have to). */
export const bandOfKcal = (kcal: number): Band => (kcal < 150 ? '30-150' : kcal < 300 ? '150-300' : kcal < 450 ? '300-450' : kcal < 650 ? '450-650' : '650-');

export interface Aggregates {
  generatedAt: string;
  plan: { dishes: number; runs: number; plannedCalls: number; photoModel: string; textModel: string; photoEffort: string; textEffort: string; photoFactor: number };
  calls: { attempted: number; byKind: Record<'photo' | 'typed', Record<CallRecord['status'], number>>; errors: Record<string, number> };
  stopped: string | null;
  energy: Record<PathName, ErrorSummary>;
  protein: Record<PathName, ErrorSummary>;
  photoByBand: Array<{ band: Band; raw: ErrorSummary; calibrated: ErrorSummary }>;
  typedByBand: Array<{ band: Band; summary: ErrorSummary }>;
  typedByIngredients: Array<{ group: string; summary: ErrorSummary }>;
  e3: { byTruthBand: BandFactor[]; byEstimateBand: BandFactor[]; currentFactor: number };
  paired: {
    n: number;
    /** Mean and median of |photo calibrated % err| − |typed % err|, in points (negative = photo closer) */
    meanDiff: number;
    medianDiff: number;
    photoCloser: number;
    byBand: Array<{ band: Band; n: number; meanDiff: number; photoCloser: number }>;
  };
  confidence: {
    photo: Array<{ level: string; calls: number; mape: number; rangeCovers: number; rangeExpected: string }>;
    typed: Array<{ level: string; calls: number; mape: number }>;
  };
  consistency: Record<PathName, Consistency>;
  cost: { spentUsd: number; capUsd: number; meanPerCall: Record<'photo' | 'typed', number | null>; callsWithUsage: Record<'photo' | 'typed', number> };
}

const STATUSES: CallRecord['status'][] = ['ok', 'low', 'failed', 'not_food', 'skipped'];

export function aggregate(input: {
  records: CallRecord[];
  dishes: Dish[];
  plan: Aggregates['plan'];
  stopped: string | null;
  spentUsd: number;
  capUsd: number;
  now?: Date;
}): Aggregates {
  const { records, dishes } = input;
  const items = {
    photoRaw: itemEstimates(records, dishes, 'photoRaw'),
    photoCalibrated: itemEstimates(records, dishes, 'photoCalibrated'),
    typed: itemEstimates(records, dishes, 'typed'),
  };
  const kcalPairs = (list: ItemEstimate[]) => list.map((i) => ({ est: i.kcal, truth: i.dish.kcal }));
  // A dish weighed with (almost) no protein has no meaningful % error: left out of protein measures
  const proteinPairs = (list: ItemEstimate[]) => list.filter((i) => i.dish.proteinG >= 1).map((i) => ({ est: i.proteinG, truth: i.dish.proteinG }));
  const paths: PathName[] = ['photoRaw', 'photoCalibrated', 'typed'];
  const per = <T>(f: (p: PathName) => T) => Object.fromEntries(paths.map((p) => [p, f(p)])) as Record<PathName, T>;

  const byKind = { photo: {}, typed: {} } as Aggregates['calls']['byKind'];
  for (const kind of ['photo', 'typed'] as const) for (const s of STATUSES) byKind[kind][s] = records.filter((r) => r.kind === kind && r.status === s).length;
  const errors: Record<string, number> = {};
  for (const r of records) if (r.error) errors[`${r.kind}:${r.error}`] = (errors[`${r.kind}:${r.error}`] ?? 0) + 1;

  // Paired: the same dish on both paths (photo as the user sees it, calibrated)
  const typedById = new Map(items.typed.map((i) => [i.dish.id, i]));
  const pairs = items.photoCalibrated
    .filter((p) => typedById.has(p.dish.id))
    .map((p) => {
      const t = typedById.get(p.dish.id) as ItemEstimate;
      return { band: p.dish.band, diff: Math.abs(pctErr(p.kcal, p.dish.kcal)) - Math.abs(pctErr(t.kcal, t.dish.kcal)) };
    });
  const closer = (list: typeof pairs) => (list.length ? (100 * list.filter((x) => x.diff < 0).length) / list.length : NaN);

  // Confidence: per call, as each estimate was shown
  const truthOf = new Map(dishes.map((d) => [d.id, d]));
  const estimatedCalls = records.filter(estimated);
  const photoCalls = estimatedCalls.filter((r) => r.kind === 'photo');
  const typedCalls = estimatedCalls.filter((r) => r.kind === 'typed');
  const callMape = (list: CallRecord[], field: 'kcalRaw' | 'kcalCalibrated') =>
    mean(list.map((r) => Math.abs(pctErr(r[field] as number, (truthOf.get(r.dishId) as Dish).kcal))));

  const costOf = (kind: 'photo' | 'typed') => records.filter((r) => r.kind === kind && typeof r.costUsd === 'number').map((r) => r.costUsd as number);

  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    plan: input.plan,
    calls: { attempted: records.filter((r) => r.status !== 'skipped').length, byKind, errors },
    stopped: input.stopped,
    energy: per((p) => summarise(kcalPairs(items[p]))),
    protein: per((p) => summarise(proteinPairs(items[p === 'photoCalibrated' ? 'photoRaw' : p]))),
    photoByBand: BANDS.map((band) => ({
      band,
      raw: summarise(kcalPairs(items.photoRaw.filter((i) => i.dish.band === band))),
      calibrated: summarise(kcalPairs(items.photoCalibrated.filter((i) => i.dish.band === band))),
    })),
    typedByBand: BANDS.map((band) => ({ band, summary: summarise(kcalPairs(items.typed.filter((i) => i.dish.band === band))) })),
    typedByIngredients: (['1-2', '3-4', '5+'] as const).map((group) => ({
      group,
      summary: summarise(kcalPairs(items.typed.filter((i) => ingredientGroup(i.dish.ingredients.length) === group))),
    })),
    e3: {
      byTruthBand: bandFactors(items.photoRaw, (i) => i.dish.band),
      byEstimateBand: bandFactors(items.photoRaw, (i) => bandOfKcal(i.kcal)),
      currentFactor: input.plan.photoFactor,
    },
    paired: {
      n: pairs.length,
      meanDiff: mean(pairs.map((x) => x.diff)),
      medianDiff: median(pairs.map((x) => x.diff)),
      photoCloser: closer(pairs),
      byBand: BANDS.map((band) => {
        const list = pairs.filter((x) => x.band === band);
        return { band, n: list.length, meanDiff: mean(list.map((x) => x.diff)), photoCloser: closer(list) };
      }),
    },
    confidence: {
      photo: (['high', 'medium', 'low'] as const).map((level) => {
        const list = photoCalls.filter((r) => r.confidence === level);
        const covers = list.filter((r) => r.range && (truthOf.get(r.dishId) as Dish).kcal >= r.range.low && (truthOf.get(r.dishId) as Dish).kcal <= r.range.high).length;
        return {
          level,
          calls: list.length,
          mape: callMape(list, 'kcalCalibrated'),
          rangeCovers: list.length ? (100 * covers) / list.length : NaN,
          rangeExpected: level === 'low' ? '×0.7–1.4' : '×0.8–1.25',
        };
      }),
      typed: (['not-low', 'low'] as const).map((level) => {
        const list = typedCalls.filter((r) => r.confidence === level);
        return { level, calls: list.length, mape: callMape(list, 'kcalRaw') };
      }),
    },
    consistency: per((p) => consistency(items[p])),
    cost: {
      spentUsd: input.spentUsd,
      capUsd: input.capUsd,
      meanPerCall: { photo: costOf('photo').length ? mean(costOf('photo')) : null, typed: costOf('typed').length ? mean(costOf('typed')) : null },
      callsWithUsage: { photo: costOf('photo').length, typed: costOf('typed').length },
    },
  };
}
