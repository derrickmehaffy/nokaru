#!/usr/bin/env node
/**
 * recipe-equipment.md §3 (#959): derives `equipment`, `keepsDays` and `freezes` for the seed library
 * (data/recipes.json) from each recipe's steps, title and tags, and writes the review list
 * (data/recipes.keeping.md) a person reads before merge. Conservative: anything doubtful stays null.
 * Run once by hand (`node scripts/tag-recipe-keeping.mjs`); it rewrites both files.
 *
 * - equipment: the methods the steps name. `[]` only when no step heats, cooks or blends anything.
 *   Alternatives in one sentence ("stovetop or microwave") can't be one list of needs, so null.
 * - keepsDays / freezes: only on `meal-prep` recipes (cooked leftovers keep 3–4 days in the fridge:
 *   4, or 3 for salads, wraps and sandwiches). Freezes only for dishes that classically freeze.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'data', 'recipes.json');
const review = path.join(root, 'data', 'recipes.keeping.md');
const recipes = JSON.parse(fs.readFileSync(file, 'utf8'));

const METHODS = [
  ['airFryer', /\bair[- ]?fr(y|ier|yer)\b/],
  ['slowCooker', /\bslow[- ]cooker\b|\bcrock[- ]?pot\b/],
  ['pressureCooker', /\bpressure[- ]cook|\binstant pot\b/],
  ['riceCooker', /\brice cooker\b/],
  ['sheetPan', /\bsheet[- ]pan\b|\bbaking sheet\b|\brimmed sheet\b/],
  ['oven', /\boven\b|\bbake[sd]?\b|\bbaking\b|\broast(ed|ing|s)?\b|\bbroil/],
  ['grill', /\bgrill(ed|ing)?\b(?! cheese)/],
  ['blender', /\bblend(er|ed|ing)?\b|\bpuree\b/],
  ['microwave', /\bmicrowav/],
  ['stovetop', /\bskillet\b|\bfrying pan\b|\bsaucepan\b|\bsaute|\bsauté|\bsimmer|\bboil|\bsear\b|\bstir[- ]fr|\bwok\b|\bpan[- ]fr|\bpoach|\bscrambl|\bnonstick pan\b|\bpot\b|\bheat (the )?(oil|butter|pan)|\bmedium heat|\bhigh heat|\blow heat|\bbrown(ed|ing)? (the|it|them)\b|\bcrisp (the|it|them|up)\b/],
];
const HEATS = /\bcook|\bheat|\bwarm|\btoast|\bmelt|\bfry\b|\bfried\b|\bbrown|\bsear|\bgrill/;
// Two methods offered as alternatives in one step: one list of needs can't say "either"
const ALTERNATIVE = /\bor (on |in |under )?(the |a |an )?(very hot )?(microwave|oven|air[- ]?fryer|stovetop|stove|skillet|pan|grill|broiler)\b|\b(grill|bake|roast|microwave|air[- ]?fry|pan[- ]fry|broil|toast) or\b/;
const FREEZES = /\bsoup\b|\bstew\b|\bchil(i|li)\b|\bcurry\b|\bcasserole\b|\bmeatballs?\b|\bburritos?\b|\blasagn|\bmuffins?\b|\bpancakes?\b|\bwaffles?\b|\bpatt(y|ies)\b|\bburgers?\b|\benchiladas?\b|\bbolognese\b|\bbreakfast sandwich/;
const SHORT_KEEP = /\bsalad\b|\bwrap\b|\bsandwich\b|\bpita\b|\bbowl with greens\b/;

const rows = [];
for (const r of recipes) {
  const steps = (Array.isArray(r.steps) ? r.steps : []).map((s) => String(s).toLowerCase());
  const text = steps.join(' \n ');
  const found = METHODS.filter(([, re]) => re.test(text)).map(([id]) => id);
  if (found.includes('sheetPan') && !found.includes('oven')) found.push('oven');
  let equipment;
  if (steps.some((s) => ALTERNATIVE.test(s))) equipment = null;
  else if (found.length > 0) equipment = [...new Set(found)].sort();
  else if (HEATS.test(text)) equipment = null;
  else equipment = [];
  const prep = Array.isArray(r.tags) && r.tags.includes('meal-prep');
  const title = String(r.title).toLowerCase();
  const keepsDays = prep ? (SHORT_KEEP.test(title) ? 3 : 4) : null;
  const freezes = prep && FREEZES.test(title) ? true : null;
  r.equipment = equipment;
  r.keepsDays = keepsDays;
  r.freezes = freezes;
  rows.push(`| ${r.title} | ${equipment === null ? '—' : equipment.length === 0 ? 'no cooking' : equipment.join(', ')} | ${keepsDays ?? '—'} | ${freezes ? 'yes' : '—'} |`);
}

fs.writeFileSync(file, `${JSON.stringify(recipes, null, 2)}\n`);
const known = recipes.filter((r) => r.equipment !== null).length;
fs.writeFileSync(
  review,
  [
    '# Seed recipes: equipment and keeping (review list, #959)',
    '',
    'Derived by `scripts/tag-recipe-keeping.mjs` from each recipe\'s steps, title and tags (recipe-equipment.md §3), for a person to read before merge. "—" is not known (null). Correct a value in `data/recipes.json`, not here, and re-run the script only when the rules change.',
    '',
    `${recipes.length} recipes: equipment known for ${known}, keeping for ${recipes.filter((r) => r.keepsDays !== null).length}, freezes for ${recipes.filter((r) => r.freezes).length}.`,
    '',
    '| Recipe | Needs | Keeps (days) | Freezes |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n')
);
console.log(`tagged ${recipes.length} recipes; equipment known for ${known}`);
