/**
 * E4 (scripts/estimate-accuracy): the ledger's hard cap, settling and restart; the fixture's sha256,
 * the band-balanced pick and the typed description; and the analysis on small known figures.
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BANDS, FIXTURE_FILE, ingredientGroup, loadFixture, pickDishes, typedDescription, type Dish } from '../../../scripts/estimate-accuracy/fixtures';
import { HARD_CAP_USD, Ledger, RESERVED_INPUT_TOKENS, worstCaseUsd } from '../../../scripts/estimate-accuracy/ledger';
import { aggregate, bandFactors, bootstrapCi, consistency, cv, itemEstimates, summarise, type CallRecord } from '../../../scripts/estimate-accuracy/stats';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'e4-ledger-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ledger', () => {
  it('refuses a call that would take spent + reserved past the cap, and settles to the actual usage', () => {
    const ledger = Ledger.open(join(dir, 'ledger.json'), 1);
    expect(ledger.reserve('a', 0.6)).toEqual({ ok: true });
    // 0.6 reserved + 0.5 > 1: refused, and nothing is recorded for it
    expect(ledger.reserve('b', 0.5)).toMatchObject({ ok: false, reason: 'cap', reservedUsd: 0.6 });
    ledger.settle('a', 0.1);
    expect(ledger.spentUsd).toBeCloseTo(0.1);
    expect(ledger.reservedUsd).toBe(0);
    expect(ledger.reserve('b', 0.5)).toEqual({ ok: true });
    // Billing unknown (no usage): the reservation stands
    ledger.settle('b', undefined);
    expect(ledger.spentUsd).toBeCloseTo(0.6);
    expect(ledger.reserve('c', 0.41)).toMatchObject({ ok: false });
  });

  it('never takes a cap above $25', () => {
    expect(Ledger.open(join(dir, 'ledger.json'), 100).capUsd).toBe(HARD_CAP_USD);
    expect(HARD_CAP_USD).toBe(25);
  });

  it('survives a restart: resumes the spend, and a call in flight at the crash keeps its reservation', () => {
    const file = join(dir, 'ledger.json');
    const first = Ledger.open(file);
    first.reserve('a', 0.3);
    first.settle('a', 0.02);
    first.reserve('b', 0.3); // the process "dies" here
    const second = Ledger.open(file);
    expect(second.has('a')).toBe(true);
    expect(second.has('b')).toBe(true);
    expect(second.spentUsd).toBeCloseTo(0.32);
    expect(second.reservedUsd).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8')).entries[1].basis).toBe('crash');
    // A lower cap in the file is kept on reopening
    Ledger.open(join(dir, 'low.json'), 2);
    expect(Ledger.open(join(dir, 'low.json')).capUsd).toBe(2);
  });

  it('projects the total from the first 10 settled calls', () => {
    const ledger = Ledger.open(join(dir, 'ledger.json'));
    for (let i = 0; i < 9; i++) {
      ledger.reserve(`c${i}`, 0.3);
      ledger.settle(`c${i}`, 0.05);
    }
    expect(ledger.projectionUsd(600)).toBeNull();
    ledger.reserve('c9', 0.3);
    ledger.settle('c9', 0.05);
    expect(ledger.projectionUsd(600)).toBeCloseTo(30);
  });

  it("reserves production's worst case: 4,000 input + 8,000 output tokens, plus the dearest price for a model with fallbacks", () => {
    // Sonnet 5.5 ($2/$10) + the dearest listed ($5/$25) = 0.088 + 0.22
    expect(worstCaseUsd('claude-sonnet-5-5')).toBeCloseTo(0.308, 6);
    // A longer prompt reserves more, never less than the floor
    expect(worstCaseUsd('claude-sonnet-5-5', 100)).toBeCloseTo(0.308, 6);
    expect(worstCaseUsd('claude-sonnet-5-5', 5000)).toBeGreaterThan(0.308);
    // The floor mirrors the production ledger's constant
    const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'services', 'ledger.ts'), 'utf8');
    expect(src).toMatch(new RegExp(`const RESERVED_INPUT_TOKENS = ${RESERVED_INPUT_TOKENS.toLocaleString('en-US').replace(',', '_')};`));
  });
});

describe('fixture', () => {
  it("loads Research's picks only when the sha256 matches", () => {
    const fixture = loadFixture();
    expect(fixture.dishes).toHaveLength(100);
    for (const band of BANDS) expect(fixture.dishes.filter((d) => d.band === band)).toHaveLength(20);
    const copy = join(dir, 'tampered.json');
    copyFileSync(FIXTURE_FILE, copy);
    writeFileSync(copy, readFileSync(copy, 'utf8').replace('"kcal": 142.6', '"kcal": 142.7'));
    expect(() => loadFixture(copy)).toThrow(/does not match its sha256/);
  });

  it('picks dishes deterministically, the bands in turn', () => {
    const { dishes } = loadFixture();
    const ten = pickDishes(dishes, 10);
    expect(ten.map((d) => d.id)).toEqual(pickDishes(dishes, 10).map((d) => d.id));
    for (const band of BANDS) expect(ten.filter((d) => d.band === band)).toHaveLength(2);
    expect(new Set(pickDishes(dishes, 100).map((d) => d.id)).size).toBe(100);
  });

  it('types a dish as its ingredient names, comma-joined in order, with no amounts', () => {
    expect(typedDescription({ ingredients: ['bacon', 'strawberries'] })).toBe('bacon, strawberries');
    const { dishes } = loadFixture();
    for (const d of dishes) {
      expect(typedDescription(d)).not.toMatch(/\d+\s*g\b/);
      expect(typedDescription(d).length).toBeLessThanOrEqual(500);
    }
    expect([1, 2, 3, 4, 5, 19].map(ingredientGroup)).toEqual(['1-2', '1-2', '3-4', '3-4', '5+', '5+']);
  });
});

describe('stats', () => {
  it('MAPE, median abs %, bias and the ±10/20/30% shares on known figures', () => {
    // % errors: -10, +20, 0, +50
    const s = summarise([
      { est: 90, truth: 100 },
      { est: 120, truth: 100 },
      { est: 100, truth: 100 },
      { est: 150, truth: 100 },
    ]);
    expect(s).toMatchObject({ n: 4, mape: 20, mdape: 15, biasPct: 15, within10: 50, within20: 75, within30: 75, mae: 20, biasAbs: 15 });
  });

  it('CV, the >20% share, per-band factors and a reproducible bootstrap', () => {
    expect(cv([90, 100, 110])).toBeCloseTo(8.165, 3);
    const dish = (id: string, band: Dish['band'], kcal: number): Dish => ({ id, band, kcal, massG: 100, proteinG: 10, fatG: 1, carbG: 1, ingredients: ['a'] });
    const dishes = [dish('dish_100001', '30-150', 100), dish('dish_100002', '30-150', 120), dish('dish_100003', '650-', 800)];
    const rec = (dishId: string, run: number, kcalRaw: number): CallRecord => ({
      id: `photo:${dishId}:${run}`,
      kind: 'photo',
      dishId,
      run,
      status: 'ok',
      kcalRaw,
      kcalCalibrated: Math.round(kcalRaw * 1.2),
      proteinG: 10,
      confidence: 'medium',
      range: { low: Math.round(kcalRaw * 1.2 * 0.8), high: Math.round(kcalRaw * 1.2 * 1.25) },
    });
    const records = [
      rec('dish_100001', 1, 80),
      rec('dish_100001', 2, 80),
      rec('dish_100001', 3, 80),
      rec('dish_100002', 1, 100),
      rec('dish_100002', 2, 140), // spread 50 / ~113 > 20%
      rec('dish_100002', 3, 100),
      rec('dish_100003', 1, 400),
      { id: 'photo:dish_100003:2', kind: 'photo', dishId: 'dish_100003', run: 2, status: 'failed', error: 'model' } as CallRecord,
    ];
    const items = itemEstimates(records, dishes, 'photoRaw');
    expect(items.map((i) => i.kcal)).toEqual([80, 100, 400]);
    const c = consistency(items);
    expect(c.n).toBe(2);
    expect(c.over20).toBe(50);
    const factors = bandFactors(items, (i) => i.dish.band);
    expect(factors[0]).toMatchObject({ band: '30-150', n: 2, factor: (100 / 80 + 120 / 100) / 2 });
    expect(factors[4]).toMatchObject({ band: '650-', n: 1, factor: 2, ci: null });
    const xs = [1, 1.1, 1.2, 1.3, 1.5];
    const ci = bootstrapCi(xs, (s) => s.reduce((a, b) => a + b, 0) / s.length) as [number, number];
    expect(ci).toEqual(bootstrapCi(xs, (s) => s.reduce((a, b) => a + b, 0) / s.length));
    expect(ci[0]).toBeLessThan(1.22);
    expect(ci[1]).toBeGreaterThan(1.22);

    const a = aggregate({
      records,
      dishes,
      stopped: null,
      spentUsd: 0.1,
      capUsd: 25,
      plan: { dishes: 3, runs: 3, plannedCalls: 9, photoModel: 'm', textModel: 'm', photoEffort: 'low', textEffort: 'low', photoFactor: 1.2 },
    });
    expect(a.calls.byKind.photo).toMatchObject({ ok: 7, failed: 1 });
    expect(a.energy.photoRaw.n).toBe(3);
    expect(a.energy.photoCalibrated.biasPct).toBeCloseTo((((96 - 100) / 100 + (120 - 120) / 120 + (480 - 800) / 800) / 3) * 100, 5);
    // The range at ×0.8–1.25 of the calibrated total: 96 → 77–120 covers 100; 120 → 96–150 covers 120 (twice); 168 → 134–210 misses 120; 480 → 384–600 misses 800
    expect(a.confidence.photo.find((x) => x.level === 'medium')).toMatchObject({ calls: 7 });
    expect(a.confidence.photo.find((x) => x.level === 'medium')?.rangeCovers).toBeCloseTo((5 / 7) * 100, 5);
  });
});
