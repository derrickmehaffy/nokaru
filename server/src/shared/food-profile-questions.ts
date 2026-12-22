import { AVOID_SCOPES, BATCH_STYLES, CUISINES, DAIRY, EQUIPMENT, FOOD_PROFILE_FIELDS, LUNCH_REPEATS, PROTEINS, RATINGS, SPICE_LEVELS, TEXTURES, WEEKNIGHT_MINUTES, type FoodProfileField } from './food-profile';

/**
 * The food questions as Claude asks them (mcp-food-profile.md §3, #984): the app form's own words
 * (app/src/features/foodProfile/copy.ts), in its order, fixed server copy. health-copy.md applies:
 * no "healthy", "good" or "bad" food, and no promise of a result.
 */
export type QuestionPick = 'any' | 'rate' | 'list' | 'one' | 'text';
export interface FoodQuestion {
  key: FoodProfileField;
  ask: string;
  pick: QuestionPick;
}

export const FOOD_QUESTIONS: readonly FoodQuestion[] = [
  { key: 'cuisines', ask: 'Which cuisines do you like?', pick: 'any' },
  { key: 'proteins', ask: 'Which proteins do you eat?', pick: 'rate' },
  { key: 'dairy', ask: 'And dairy?', pick: 'rate' },
  { key: 'avoid', ask: 'Anything you avoid?', pick: 'list' },
  { key: 'textures', ask: 'Any textures you don’t like?', pick: 'any' },
  { key: 'spice', ask: 'How spicy?', pick: 'one' },
  { key: 'weeknightMinutes', ask: 'How long can a weeknight dinner take?', pick: 'one' },
  { key: 'equipment', ask: 'What do you cook with?', pick: 'any' },
  { key: 'batchStyle', ask: 'How do you like to cook?', pick: 'one' },
  { key: 'lunchRepeat', ask: 'Is the same lunch most days fine?', pick: 'one' },
  { key: 'notes', ask: 'Anything else?', pick: 'text' },
];

const LABEL: Record<string, string> = {
  american: 'American', mexican: 'Mexican', italian: 'Italian', chinese: 'Chinese', japanese: 'Japanese', korean: 'Korean', thai: 'Thai', vietnamese: 'Vietnamese', indian: 'Indian', mediterranean: 'Mediterranean', middleEastern: 'Middle Eastern', bbq: 'BBQ',
  chicken: 'Chicken', beef: 'Beef', pork: 'Pork', turkey: 'Turkey', fish: 'Fish', shellfish: 'Shellfish', eggs: 'Eggs', tofu: 'Tofu', beans: 'Beans', lentils: 'Lentils', proteinPowder: 'Protein powder', jerky: 'Jerky',
  milk: 'Milk', cheese: 'Cheese', greekYogurt: 'Greek yogurt', yogurt: 'Yogurt', cottageCheese: 'Cottage cheese', butter: 'Butter',
  mushy: 'Mushy', slimy: 'Slimy', chewy: 'Chewy', crunchy: 'Crunchy', creamy: 'Creamy', gritty: 'Gritty',
  stovetop: 'Stovetop', oven: 'Oven', airFryer: 'Air fryer', microwave: 'Microwave', slowCooker: 'Slow cooker', pressureCooker: 'Pressure cooker', grill: 'Grill', blender: 'Blender', riceCooker: 'Rice cooker', sheetPan: 'Sheet pan',
};
const RATING: Record<string, string> = { love: 'Love', like: 'Like', limited: 'Now and then', hiddenOnly: 'Only mixed in', avoid: 'Avoid' };
const SCOPE: Record<string, string> = { any: 'None at all', visible: 'Fine blended or powdered', plain: 'Fine cooked into something' };
const ONE: Record<string, Record<string, string>> = {
  spice: { none: 'Not at all', mild: 'Mild', medium: 'Medium', hot: 'Hot' },
  weeknightMinutes: { 15: '15 minutes', 30: '30 minutes', 45: '45 minutes', 60: 'An hour or more' },
  batchStyle: { fresh: 'Fresh each time', components: 'Batch the parts, mix during the week', mealPrep: 'Full meal prep', mix: 'A mix' },
  lunchRepeat: { same: 'Yes, the same is fine', some: 'A few different ones', varied: 'I like it varied' },
};

type Choice = { value: string | number; label: string };
const choices = (values: readonly (string | number)[], labels: Record<string, string>): Choice[] => values.map((value) => ({ value, label: labels[String(value)] ?? String(value) }));

/** A question's closed sets, as `get_food_profile` answers them (§3). */
export function choicesOf(key: FoodProfileField): { choices?: Choice[]; items?: Choice[]; scale?: Choice[]; scopes?: Choice[] } {
  switch (key) {
    case 'cuisines':
      return { choices: choices(CUISINES, LABEL) };
    case 'textures':
      return { choices: choices(TEXTURES, LABEL) };
    case 'equipment':
      return { choices: choices(EQUIPMENT, LABEL) };
    case 'proteins':
      return { items: choices(PROTEINS, LABEL), scale: choices(RATINGS, RATING) };
    case 'dairy':
      return { items: choices(DAIRY, LABEL), scale: choices(RATINGS, RATING) };
    case 'avoid':
      return { scopes: choices(AVOID_SCOPES, SCOPE) };
    case 'spice':
      return { choices: choices(SPICE_LEVELS, ONE.spice) };
    case 'weeknightMinutes':
      return { choices: choices(WEEKNIGHT_MINUTES, ONE.weeknightMinutes) };
    case 'batchStyle':
      return { choices: choices(BATCH_STYLES, ONE.batchStyle) };
    case 'lunchRepeat':
      return { choices: choices(LUNCH_REPEATS, ONE.lunchRepeat) };
    default:
      return {};
  }
}

/** A question's stored value on a profile (null when there's none). */
export const storedAnswer = (profile: object | null, key: FoodProfileField): unknown => (profile ? ((profile as Record<string, unknown>)[key] ?? null) : null);

/** A stored value re-checked against its question's rules (§3): one that fails reads as unanswered. */
export function checkedAnswer(key: FoodProfileField, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const parsed = FOOD_PROFILE_FIELDS[key].safeParse(value);
  return parsed.success ? parsed.data : null;
}
