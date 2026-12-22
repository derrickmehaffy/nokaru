/**
 * "My foods" (docs/contracts/my-foods.md): the add/edit form's draft and how it becomes a food.
 * Numbers are per serving. Label nutrients are only for a food from a label, never estimated; a
 * manual food has kcal and protein only (§2). Nothing here touches the database.
 */
import { MyFoodInput, NUTRIENT_KEYS, NUTRIENT_MAX, type Nutrients } from '@nokaru/shared';

import { gramsInput, kcalInput } from '@/features/meal/logic';

export type NutrientKey = (typeof NUTRIENT_KEYS)[number];
export type FoodSource = 'label' | 'manual';

export interface FoodDraft {
  name: string;
  brand: string;
  servingSize: string;
  kcal: string;
  protein: string;
  source: FoodSource;
  /** As typed; only kept for a label food. */
  nutrients: Record<NutrientKey, string>;
  /** A food started from a barcode scan (foods-barcode.md §4): not shown, sent with a label food only. */
  barcode?: string;
  /**
   * Where the numbers came from with that barcode: Open Food Facts ("Add the rest?"), or absent for
   * package photos (package-photos.md §3: no `dataSource`).
   */
  dataSource?: 'openfoodfacts';
}

/** The form's labels and units, in the label's own order. */
export const NUTRIENT_FIELDS: readonly { key: NutrientKey; label: string; unit: 'g' | 'mg' }[] = [
  { key: 'fatG', label: 'Fat', unit: 'g' },
  { key: 'carbsG', label: 'Carbs', unit: 'g' },
  { key: 'sugarG', label: 'Sugar', unit: 'g' },
  { key: 'fibreG', label: 'Fibre', unit: 'g' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
];

const noNutrients = (): Record<NutrientKey, string> => ({ fatG: '', carbsG: '', sugarG: '', fibreG: '', sodiumMg: '' });

export const MAX_FOOD_NAME = 200;
export const MAX_BRAND = 100;
export const MAX_SERVING_SIZE = 100;

export function blankFood(source: FoodSource = 'label'): FoodDraft {
  return { name: '', brand: '', servingSize: '', kcal: '', protein: '', source, nutrients: noNutrients() };
}

const numText = (n: number | null | undefined) => (n == null ? '' : String(n));

/** A stored food back into the form. */
export function draftFromFood(f: {
  name: string;
  brand: string | null;
  servingSize: string;
  kcalPerServing: number;
  proteinPerServing: number;
  source: FoodSource;
  nutrients: Nutrients | null;
}): FoodDraft {
  const nutrients = noNutrients();
  for (const k of NUTRIENT_KEYS) nutrients[k] = numText(f.nutrients?.[k]);
  return {
    name: f.name,
    brand: f.brand ?? '',
    servingSize: f.servingSize,
    kcal: numText(f.kcalPerServing),
    protein: numText(f.proteinPerServing),
    source: f.source,
    nutrients,
  };
}

/**
 * The form after a label photo is read: the serving and its numbers, and the nutrients the label
 * printed (a transcription the user checks before saving, my-foods.md decision 1). Name and brand
 * stay the user's; nutrients the read didn't return are kept as typed.
 */
export function draftFromRead(
  d: FoodDraft,
  read: { servingSize: string; kcalPerServing: number; proteinPerServing: number; nutrients?: Nutrients },
): FoodDraft {
  const nutrients = { ...d.nutrients };
  for (const k of NUTRIENT_KEYS) {
    const v = read.nutrients?.[k];
    if (typeof v === 'number') nutrients[k] = String(v);
  }
  return {
    ...d,
    source: 'label',
    servingSize: read.servingSize,
    kcal: String(read.kcalPerServing),
    protein: String(Math.round(read.proteinPerServing * 10) / 10),
    nutrients,
  };
}

/** What a nutrient field keeps as typed: grams to 0.1, sodium in whole mg. */
export const nutrientInput = (key: NutrientKey, s: string) =>
  // Sodium is whole mg: anything after a decimal point is dropped, never joined on ("150.6" → "150")
  // (a comma is a thousands separator here: "1,500" is 1500; the field opens a number pad anyway)
  key === 'sodiumMg' ? (s.split('.')[0] ?? '').replace(/[^0-9]/g, '').slice(0, 5) : gramsInput(s);
export { gramsInput, kcalInput };

const parseNum = (s: string): number | null | 'bad' => {
  const t = s.trim();
  if (t === '') return null;
  if (t === '.') return 'bad';
  const n = Number(t);
  return Number.isFinite(n) ? n : 'bad';
};

export type ParsedFood =
  | { ok: true; food: Omit<MyFoodInput, 'clientId'> }
  | { ok: false; field: keyof FoodDraft | NutrientKey; message: string };

/**
 * The draft as the server takes it (MyFoodInput without clientId), or the first problem.
 * Unknown nutrients are left out, never 0 (§1); a manual food sends `nutrients: null`.
 */
export function parseFood(d: FoodDraft): ParsedFood {
  const name = d.name.trim();
  if (!name) return { ok: false, field: 'name', message: 'Add a name.' };
  if (name.length > MAX_FOOD_NAME) return { ok: false, field: 'name', message: `A name is at most ${MAX_FOOD_NAME} characters.` };
  const brand = d.brand.trim();
  if (brand.length > MAX_BRAND) return { ok: false, field: 'brand', message: `A brand is at most ${MAX_BRAND} characters.` };
  const servingSize = d.servingSize.trim();
  if (!servingSize) return { ok: false, field: 'servingSize', message: 'Add the serving, as the label says (like "1 bar (40 g)").' };
  if (servingSize.length > MAX_SERVING_SIZE) return { ok: false, field: 'servingSize', message: `A serving is at most ${MAX_SERVING_SIZE} characters.` };
  const kcal = parseNum(d.kcal);
  if (kcal === null || kcal === 'bad') return { ok: false, field: 'kcal', message: 'Add the calories per serving.' };
  if (kcal > 5000) return { ok: false, field: 'kcal', message: 'A serving holds up to 5,000 kcal.' };
  const protein = parseNum(d.protein);
  if (protein === null || protein === 'bad') return { ok: false, field: 'protein', message: 'Add the protein per serving (0 if none).' };
  if (protein > 500) return { ok: false, field: 'protein', message: 'A serving holds up to 500 g protein.' };

  let nutrients: Nutrients | null = null;
  if (d.source === 'label') {
    const out: Nutrients = {};
    for (const { key, label, unit } of NUTRIENT_FIELDS) {
      const v = parseNum(d.nutrients[key]);
      if (v === null) continue;
      if (v === 'bad') return { ok: false, field: key, message: `Check the ${label.toLowerCase()}.` };
      if (v > NUTRIENT_MAX[key]) {
        return { ok: false, field: key, message: `${label}: up to ${NUTRIENT_MAX[key].toLocaleString('en-US')} ${unit} a serving.` };
      }
      out[key] = key === 'sodiumMg' ? Math.round(v) : Math.round(v * 10) / 10;
    }
    nutrients = Object.keys(out).length > 0 ? out : null;
  }

  const food = {
    name,
    brand: brand || null,
    servingSize,
    kcalPerServing: Math.round(kcal),
    proteinPerServing: Math.round(protein * 10) / 10,
    nutrients,
    source: d.source,
  };
  // The shared schema has the last word (the server checks the same)
  const checked = MyFoodInput.omit({ clientId: true }).safeParse(food);
  if (!checked.success) return { ok: false, field: 'name', message: "Couldn't save that · check the numbers" };
  return { ok: true, food: checked.data as Omit<MyFoodInput, 'clientId'> };
}

/** "190 kcal · 20 g protein per 1 bar (40 g)". */
export const foodNumbers = (f: { kcalPerServing: number; proteinPerServing: number; servingSize: string }) =>
  `${f.kcalPerServing.toLocaleString('en-US')} kcal · ${Math.round(f.proteinPerServing * 10) / 10} g protein per ${f.servingSize}`;

/** "Fat 9 g · Carbs 22 g · Sodium 150 mg": only the known ones, in the label's order. */
export function nutrientsText(n: Nutrients | null | undefined): string {
  if (!n) return '';
  return NUTRIENT_FIELDS.filter(({ key }) => n[key] != null)
    .map(({ key, label, unit }) => `${label} ${(n[key] as number).toLocaleString('en-US')} ${unit}`)
    .join(' · ');
}
