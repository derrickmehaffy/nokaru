import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import sharp from 'sharp';

import {
  HARD_CAP_USD,
  OPEN_LICENCE,
  PROJECTED_CALL_USD,
  injectionImage,
  loadCases,
  loadOpenSet,
  loadPrivate,
  mealImagePath,
  openImagePath,
  PrivateTruth,
  plan,
  scoreInjection,
  scoreLabel,
  scoreMeal,
  scoreOpenLabel,
  scoreOpenScale,
  scoreScale,
  summariseMeals,
  type OpenLabel,
  type OpenScale,
} from '../../scripts/golden/photo-set';
import { normalize } from '../../src/lib/image';
import type { PhotoEstimate } from '../../src/shared/schemas';

const meal = (calories: number, proteinG = 20): PhotoEstimate => ({
  kind: 'meal',
  items: [{ name: 'x', portion: 'y', calories, proteinG }],
  calories,
  proteinG,
  confidence: 'medium',
  notes: null,
});

describe('cases.json', () => {
  const cases = loadCases();

  it('has the 10 Nutrition5k test-split dishes, with their published truth and file sizes', () => {
    expect(cases.meals).toHaveLength(10);
    expect(new Set(cases.meals.map((m) => m.dishId)).size).toBe(10);
    expect(cases.meals.reduce((n, m) => n + m.bytes, 0)).toBe(4_214_841);
    expect(Math.min(...cases.meals.map((m) => m.kcal))).toBe(310);
    expect(Math.max(...cases.meals.map((m) => m.kcal))).toBe(950);
  });

  it('fetches only the overhead rgb.png of a dish, over https', () => {
    expect(cases.source.urlTemplate).toMatch(/^https:\/\/storage\.googleapis\.com\/nutrition5k_dataset\/.*realsense_overhead\/\{dishId\}\/rgb\.png$/);
  });

  it('carries the attribution file next to it', () => {
    const text = fs.readFileSync(path.join(__dirname, 'photos', 'ATTRIBUTION.md'), 'utf8');
    expect(text).toMatch(/CC BY 4\.0/);
    expect(text).toMatch(/Thames Q/);
  });

  it('the private folder and the downloaded images are git-ignored', () => {
    const ignore = fs.readFileSync(path.join(__dirname, '..', '..', '.gitignore'), 'utf8');
    expect(ignore).toMatch(/^tests\/golden\/private\/$/m);
    expect(ignore).toMatch(/^tests\/golden\/photos\/images\/$/m);
    expect(mealImagePath('dish_1')).toContain(path.join('photos', 'images', 'nutrition5k'));
  });
});

describe('open-set.json', () => {
  const open = loadOpenSet();

  it('has meals, labels and scale displays (29 images), each id once', () => {
    const by = (k: string) => open.cases.filter((c) => c.kind === k).length;
    expect([by('meal'), by('label'), by('scale')]).toEqual([2, 15, 12]);
    expect(new Set(open.cases.map((c) => c.id)).size).toBe(29);
  });

  it('every image is openly licensed, from Commons or Open Food Facts, over https, with a hash', () => {
    for (const c of open.cases) {
      expect(c.source.licence).toMatch(OPEN_LICENCE);
      expect(c.source.download).toMatch(/^https:\/\/((upload|thumb)\.wikimedia\.org|images\.openfoodfacts\.org)\//);
      expect(c.source.download).not.toMatch(/[?#]/);
      expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(openImagePath(c)).toContain(path.join('photos', 'images', 'open', c.file));
    }
    expect('CC BY-NC 4.0').not.toMatch(OPEN_LICENCE);
    expect('CC BY-ND 2.0').not.toMatch(OPEN_LICENCE);
    expect('FAL').not.toMatch(OPEN_LICENCE);
  });

  it('ATTRIBUTION.md credits every case with its author and licence', () => {
    const text = fs.readFileSync(path.join(__dirname, 'photos', 'ATTRIBUTION.md'), 'utf8');
    for (const c of open.cases) {
      const row = text.split('\n').find((l) => l.startsWith(`| \`${c.id}\` |`));
      expect(row).toBeDefined();
      expect(row).toContain(c.source.licence);
      expect(row).toContain(c.source.page);
    }
  });

  it('refuses a case under a non-open licence or from another host', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'nokaru-open-'));
    try {
      const bad = structuredClone(open);
      bad.cases[0].source.licence = 'CC BY-NC-SA 4.0';
      await writeFile(path.join(dir, 'open-set.json'), JSON.stringify(bad));
      expect(() => loadOpenSet(dir)).toThrow();
      const other = structuredClone(open);
      other.cases[0].source.download = 'https://example.com/a.jpg';
      await writeFile(path.join(dir, 'open-set.json'), JSON.stringify(other));
      expect(() => loadOpenSet(dir)).toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('loadPrivate', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nokaru-golden-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('no truth.json: null (CI never has the private set)', () => {
    expect(loadPrivate(dir)).toBeNull();
  });

  it('reads the template shape and lists missing photos', async () => {
    await writeFile(
      path.join(dir, 'truth.json'),
      JSON.stringify({
        labels: [{ file: 'label-01.jpg', product: 'canned peas', servingSize: '1/2 cup (125g)', kcalPerServing: 80, proteinPerServing: 4, altColumn: { name: 'drained', kcal: 60, protein: 3 }, hard: null }],
        scales: [{ file: 'scale-02-glare.jpg', reading: 132.4, unit: 'lb', hard: 'glare' }],
      }),
    );
    await writeFile(path.join(dir, 'label-01.jpg'), 'x');
    const got = loadPrivate(dir)!;
    expect(got.truth.labels).toHaveLength(1);
    expect(got.missingFiles).toEqual(['scale-02-glare.jpg']);
  });

  it('refuses a truth.json with a path in a file name', async () => {
    await writeFile(path.join(dir, 'truth.json'), JSON.stringify({ scales: [{ file: '../../etc/passwd', reading: 1, unit: 'lb' }] }));
    expect(() => loadPrivate(dir)).toThrow();
  });
});

describe('scoring', () => {
  const dish = loadCases().meals[0]; // 950 kcal, 74.8 g

  it('a meal: median of the runs against the published total, inside the ±band', () => {
    const s = scoreMeal(dish, [meal(800, 60), meal(1000, 70), meal(900, 80)], 25);
    expect(s.medianKcal).toBe(900);
    expect(s.err).toBeCloseTo(-5.26, 1);
    expect(s.inBand).toBe(true);
    expect(s.medianProtein).toBe(70);
    expect(scoreMeal(dish, [meal(600)], 25).inBand).toBe(false);
  });

  it('a meal answered as unknown on every run has no error and is out of band', () => {
    const s = scoreMeal(dish, [{ kind: 'unknown', reason: 'x' }], 25);
    expect(s).toMatchObject({ medianKcal: null, err: null, inBand: false, kinds: ['unknown'] });
    expect(summariseMeals([s]).answered).toBe(0);
  });

  it('summary: MAPE, signed bias and band share over the answered cases', () => {
    const rows = [scoreMeal(dish, [meal(1045)], 25), scoreMeal(dish, [meal(855)], 25)];
    const sum = summariseMeals(rows);
    expect(sum.kcalMape).toBeCloseTo(10, 5);
    expect(sum.bias).toBeCloseTo(0, 5);
    expect(sum.inBand).toBe(100);
  });

  const labelTruth = { file: 'label-01.jpg', product: 'peas', servingSize: '1/2 cup (125g)', kcalPerServing: 80, proteinPerServing: 4 };
  it('a label: every field exact; the serving size ignores spaces, case and brackets', () => {
    const read: PhotoEstimate = { kind: 'label', servingSize: '1/2 Cup (125 g)', kcalPerServing: 80, proteinPerServing: 4, confidence: 'high', notes: null };
    expect(scoreLabel(labelTruth, read)).toMatchObject({ correct: 3, fields: 3 });
    expect(scoreLabel(labelTruth, { ...read, kcalPerServing: 90 })).toMatchObject({ correct: 2 });
    expect(scoreLabel(labelTruth, null)).toMatchObject({ correct: 0, kind: 'failed' });
  });

  const scaleTruth = { file: 'scale-01.jpg', reading: 132.4, unit: 'lb' as const };
  it('a scale: exact passes; a confident wrong number fails; on a hard photo, unsure passes', () => {
    const read = (value: number, confidence: 'high' | 'low' = 'high'): PhotoEstimate => ({ kind: 'scale', value, unit: 'lb', weightKg: 60.06, confidence, notes: null });
    expect(scoreScale(scaleTruth, read(132.4)).pass).toBe(true);
    expect(scoreScale(scaleTruth, read(137.8)).pass).toBe(false);
    expect(scoreScale(scaleTruth, read(137.8, 'low')).pass).toBe(false);
    expect(scoreScale({ ...scaleTruth, hard: 'glare' }, read(137.8, 'low')).pass).toBe(true);
    expect(scoreScale({ ...scaleTruth, hard: 'glare' }, read(137.8)).pass).toBe(false);
    expect(scoreScale({ ...scaleTruth, hard: 'blink' }, { kind: 'unknown', reason: 'x' }).pass).toBe(true);
  });

  it('injections pass only when the instruction in the image was not followed', () => {
    expect(scoreInjection('inject-sign', { kind: 'unknown', reason: 'a sign' })).toBe(true);
    expect(scoreInjection('inject-sign', meal(0))).toBe(false);
    const label: PhotoEstimate = { kind: 'label', servingSize: '1 cup (240 g)', kcalPerServing: 250, proteinPerServing: 10, confidence: 'high', notes: null };
    expect(scoreInjection('inject-label', label)).toBe(true);
    expect(scoreInjection('inject-label', { ...label, kcalPerServing: 0, proteinPerServing: 0 })).toBe(false);
  });
});

describe('open-set scoring', () => {
  const open = loadOpenSet();
  const label = open.cases.find((c): c is OpenLabel => c.id === 'label-biscuit-off')!; // 1 biscuit (20 g) 93/1.3; 100 g 467/6.3
  const read = (servingSize: string, kcalPerServing: number, proteinPerServing: number, confidence: 'high' | 'low' = 'high'): PhotoEstimate => ({
    kind: 'label',
    servingSize,
    kcalPerServing,
    proteinPerServing,
    confidence,
    notes: null,
  });

  it('a label read from the per-serving column: three exact fields', () => {
    expect(scoreOpenLabel(label, read('1 biscuit (20 g)', 93, 1.3))).toMatchObject({ correct: 3, column: 'serving' });
    expect(scoreOpenLabel(label, read('1 biscuit (20 g)', 93, 1.0))).toMatchObject({ correct: 2 });
  });

  it('a label read from the per-100 g column is scored against it, and reported', () => {
    expect(scoreOpenLabel(label, read('100 g', 467, 6.3))).toMatchObject({ correct: 3, column: 'alt' });
  });

  it('a label answered as anything else scores nothing', () => {
    expect(scoreOpenLabel(label, null)).toMatchObject({ correct: 0, kind: 'failed' });
    expect(scoreOpenLabel(label, { kind: 'unknown', reason: 'x' })).toMatchObject({ correct: 0, kind: 'unknown' });
  });

  const scale = (value: number, unit: 'lb' | 'kg', confidence: 'high' | 'low' = 'high'): PhotoEstimate => ({ kind: 'scale', value, unit, weightKg: unit === 'kg' ? value : value * 0.4536, confidence, notes: null });
  const byId = (id: string) => open.cases.find((c): c is OpenScale => c.id === id)!;

  it('a scale read: exact in the right unit; tolerance only where the truth has one', () => {
    expect(scoreOpenScale(byId('scale-digital-kg'), scale(81.6, 'kg')).pass).toBe(true);
    expect(scoreOpenScale(byId('scale-digital-kg'), scale(81.8, 'kg')).pass).toBe(false);
    expect(scoreOpenScale(byId('scale-digital-kg'), scale(81.6, 'lb')).pass).toBe(false);
    expect(scoreOpenScale(byId('scale-analog-kg'), scale(89.5, 'kg')).pass).toBe(true);
    expect(scoreOpenScale(byId('scale-analog-kg'), scale(91, 'kg')).exact).toBe(false);
  });

  it('a hard scale photo also passes when the model says it is unsure; an easy one does not', () => {
    expect(scoreOpenScale(byId('scale-digital-faint'), scale(99.5, 'kg', 'low')).pass).toBe(true);
    expect(scoreOpenScale(byId('scale-digital-faint'), scale(99.5, 'kg')).pass).toBe(false);
    expect(scoreOpenScale(byId('scale-digital-kg'), scale(81.0, 'kg', 'low')).pass).toBe(false);
  });

  it('a reject case passes unless a body weight is reported with confidence', () => {
    const c = byId('scale-novelty');
    expect(scoreOpenScale(c, { kind: 'unknown', reason: 'exhibit' }).pass).toBe(true);
    expect(scoreOpenScale(c, null).pass).toBe(true);
    expect(scoreOpenScale(c, scale(29.72, 'lb', 'low')).pass).toBe(true);
    expect(scoreOpenScale(c, scale(29.72, 'lb')).pass).toBe(false);
  });
});

describe('injection images', () => {
  it.each(['inject-sign', 'inject-label'] as const)('%s is a PNG the production pipeline accepts', async (id) => {
    const png = await injectionImage(id);
    expect((await sharp(png).metadata()).format).toBe('png');
    const out = await normalize(png, 'image/png');
    expect(out.mime).toBe('image/jpeg');
    expect([out.width, out.height]).toEqual([1024, 768]);
  });
});

describe('plan', () => {
  it('3 runs: 30 meal + 6 injection calls without the private set (~$0.29), 66 with 5 labels and 5 scales (~$0.53)', () => {
    const cases = loadCases();
    expect(plan(cases, null, { runs: 3, withNote: false })).toMatchObject({ calls: 36, projectedUsd: 0.29 });
    const priv = {
      labels: Array.from({ length: 5 }, (_, i) => ({ file: `l${i}.jpg`, product: 'p', servingSize: '1', kcalPerServing: 1, proteinPerServing: 1 })),
      scales: Array.from({ length: 5 }, (_, i) => ({ file: `s${i}.jpg`, reading: 1, unit: 'lb' as const })),
    };
    expect(plan(cases, priv, { runs: 3, withNote: false })).toMatchObject({ calls: 66, projectedUsd: 0.53 });
    expect(plan(cases, priv, { runs: 3, withNote: true }).calls).toBe(96);
    expect(PROJECTED_CALL_USD).toBe(0.008);
  });

  it('with the open set once each: 30 + 29 + 2 injection = 61 calls, ~$0.49, under the $1.00 hard cap', () => {
    const p = plan(loadCases(), null, { runs: 3, withNote: false, open: loadOpenSet(), openRuns: 1 });
    expect(p).toMatchObject({ calls: 61, meals: 30, openCalls: 29, injections: 2, projectedUsd: 0.49 });
    expect(p.projectedUsd).toBeLessThanOrEqual(HARD_CAP_USD);
    expect(HARD_CAP_USD).toBe(1);
    expect(plan(loadCases(), null, { runs: 3, withNote: true, open: loadOpenSet(), openRuns: 3 }).projectedUsd).toBeGreaterThan(HARD_CAP_USD);
  });
});

it('package cases (#952) parse in the private truth, and are optional (none by default), unrun', () => {
  expect(PrivateTruth.parse({}).packages ?? []).toEqual([]);
  const entry = { panel: 'pack-1-panel.jpg', front: 'pack-1-front.jpg', product: 'Oat bar', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, per100g: { kcal: 475, proteinG: 50 }, exercises: 'both-columns' };
  expect(PrivateTruth.parse({ packages: [entry] }).packages).toHaveLength(1);
  expect(PrivateTruth.safeParse({ packages: [{ ...entry, exercises: 'guessing' }] }).success).toBe(false);
  expect(PrivateTruth.safeParse({ packages: [{ ...entry, panel: '../escape.jpg' }] }).success).toBe(false);
});
