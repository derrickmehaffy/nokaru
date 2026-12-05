/**
 * The food questions' words (docs/contracts/food-profile.md §3). health-copy.md applies: no
 * "healthy", "good" or "bad" food, no "eat better", no promise of a result. Every question can be
 * skipped, and nothing here is about allergies or safety (§3 "No allergy question").
 */
export const FOOD_PROFILE_COPY = {
  rowTitle: 'Food you like',
  rowSubNone: 'Ten quick questions, all optional',
  rowSubSome: 'Recipes that suit you show first',
  rowSubPending: 'Saved on this phone · syncs when online',
  screenTitle: 'Food you like',
  intro: "Answer what you like and skip the rest. We'll show recipes that suit you first.",
  notSafety: "This isn't for allergies: Nokaru can't check ingredients for those.",
  start: 'Answer the questions',
  restart: 'Go through them again',
  edit: (q: string) => `Change: ${q}`,
  notAnswered: 'Not answered',
  none: 'None',
  next: 'Next',
  noneOfThese: 'None of these',
  skip: 'Skip',
  done: 'Done',
  back: 'Back',
  picked: 'Picked',
  stepOf: (n: number, of: number) => `Question ${n} of ${of}`,
  clear: 'Clear my answers',
  clearTitle: 'Clear your answers?',
  clearMessage: "Your food answers are deleted from this phone and the server. Recipes go back to their usual order.",
  clearConfirm: 'Clear answers',
  clearCancel: 'Keep them',
  clearOffline: "Couldn't reach the server. Your answers are still here; try again when you're online.",
  cleared: 'Answers cleared',
  saved: 'Saved',
  refused: "Some answers couldn't be saved. Check them and try again.",
  avoidPlaceholder: 'A food, e.g. okra',
  avoidAdd: 'Add',
  avoidRemove: (item: string) => `Remove ${item}`,
  avoidTooMany: "That's the most you can add (20).",
  avoidDuplicate: 'Already on your list.',
  avoidEmpty: 'Type a food first.',
  notesPlaceholder: 'Anything that helps, in one line',
  charsLeft: (n: number) => `${n} characters left`,
} as const;

/** The questions, in order (§3). `key` is the profile field each one writes. */
export const QUESTIONS = [
  { key: 'cuisines', title: 'Which cuisines do you like?', hint: 'Pick any.' },
  { key: 'proteins', title: 'Which proteins do you eat?', hint: 'Rate the ones you have a view on.' },
  { key: 'dairy', title: 'And dairy?', hint: 'Same scale.' },
  { key: 'avoid', title: 'Anything you avoid?', hint: 'Add a food and say how strictly.' },
  { key: 'textures', title: "Any textures you don't like?", hint: 'Pick any.' },
  { key: 'spice', title: 'How spicy?', hint: undefined },
  { key: 'weeknightMinutes', title: 'How long can a weeknight dinner take?', hint: undefined },
  { key: 'equipment', title: 'What do you cook with?', hint: 'Pick any.' },
  { key: 'batchStyle', title: 'How do you like to cook?', hint: undefined },
  { key: 'lunchRepeat', title: 'Is the same lunch most days fine?', hint: undefined },
  { key: 'notes', title: 'Anything else?', hint: 'Optional.' },
] as const;

export type QuestionKey = (typeof QUESTIONS)[number]['key'];

export const LABELS: Record<string, string> = {
  // Cuisine
  american: 'American',
  mexican: 'Mexican',
  italian: 'Italian',
  chinese: 'Chinese',
  japanese: 'Japanese',
  korean: 'Korean',
  thai: 'Thai',
  vietnamese: 'Vietnamese',
  indian: 'Indian',
  mediterranean: 'Mediterranean',
  middleEastern: 'Middle Eastern',
  bbq: 'BBQ',
  // Protein
  chicken: 'Chicken',
  beef: 'Beef',
  pork: 'Pork',
  turkey: 'Turkey',
  fish: 'Fish',
  shellfish: 'Shellfish',
  eggs: 'Eggs',
  tofu: 'Tofu',
  beans: 'Beans',
  lentils: 'Lentils',
  proteinPowder: 'Protein powder',
  jerky: 'Jerky',
  // Dairy
  milk: 'Milk',
  cheese: 'Cheese',
  greekYogurt: 'Greek yogurt',
  yogurt: 'Yogurt',
  cottageCheese: 'Cottage cheese',
  butter: 'Butter',
  // Texture
  mushy: 'Mushy',
  slimy: 'Slimy',
  chewy: 'Chewy',
  crunchy: 'Crunchy',
  creamy: 'Creamy',
  gritty: 'Gritty',
  // Equipment
  stovetop: 'Stovetop',
  oven: 'Oven',
  airFryer: 'Air fryer',
  microwave: 'Microwave',
  slowCooker: 'Slow cooker',
  pressureCooker: 'Pressure cooker',
  grill: 'Grill',
  blender: 'Blender',
  riceCooker: 'Rice cooker',
  sheetPan: 'Sheet pan',
};

export const RATING_LABELS: Record<string, string> = {
  love: 'Love',
  like: 'Like',
  limited: 'Now and then',
  hiddenOnly: 'Only mixed in',
  avoid: 'Avoid',
};

export const SCOPE_LABELS: Record<string, string> = {
  any: 'None at all',
  visible: 'Fine blended or powdered',
  plain: 'Fine cooked into something',
};

export const SPICE_LABELS: Record<string, string> = { none: 'Not at all', mild: 'Mild', medium: 'Medium', hot: 'Hot' };
export const MINUTES_LABELS: Record<number, string> = { 15: '15 minutes', 30: '30 minutes', 45: '45 minutes', 60: 'An hour or more' };
export const BATCH_LABELS: Record<string, string> = {
  fresh: 'Fresh each time',
  components: 'Batch the parts, mix during the week',
  mealPrep: 'Full meal prep',
  mix: 'A mix',
};
export const LUNCH_LABELS: Record<string, string> = { same: 'Yes, the same is fine', some: 'A few different ones', varied: 'I like it varied' };
