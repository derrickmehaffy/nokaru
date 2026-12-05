import { Parser } from 'htmlparser2';
import { z } from 'zod';

import type { ModelRecipeEstimate } from '../services/estimator/recipe-photo';

/**
 * Reading a fetched page (docs/contracts/recipe-import.md §5.6): a real HTML parser, never regular
 * expressions over the markup. It keeps the JSON-LD blocks (at most 20, each at most 512 KB) and the
 * visible text (at most 20,000 characters); nothing in the page is followed.
 */
export const PAGE_LIMITS = { blocks: 20, blockBytes: 512 * 1024, depth: 20, textChars: 20_000, lines: 200, lineChars: 500 } as const;

/** A JSON-LD line (an ingredient or a step) cut short before any pattern reads it (security on #464). */
const line = (value: string) => value.trim().slice(0, PAGE_LIMITS.lineChars);

const HIDDEN_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'svg', 'iframe', 'object']);

export interface Page {
  jsonLd: string[];
  text: string;
}

export function readPage(html: string): Page {
  const jsonLd: string[] = [];
  let text = '';
  let hiddenDepth = 0;
  let inLd = false;
  let ld = '';
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === 'script' && (attribs.type ?? '').trim().toLowerCase() === 'application/ld+json') {
          inLd = true;
          ld = '';
        }
        if (HIDDEN_TAGS.has(name)) hiddenDepth++;
        if (['p', 'li', 'br', 'div', 'h1', 'h2', 'h3', 'h4', 'tr'].includes(name) && hiddenDepth === 0) text += '\n';
      },
      ontext(data) {
        if (inLd) {
          if (ld.length <= PAGE_LIMITS.blockBytes) ld += data;
          return;
        }
        if (hiddenDepth === 0 && text.length < PAGE_LIMITS.textChars) text += data;
      },
      onclosetag(name) {
        if (name === 'script' && inLd) {
          inLd = false;
          if (jsonLd.length < PAGE_LIMITS.blocks && ld.length <= PAGE_LIMITS.blockBytes) jsonLd.push(ld);
        }
        if (HIDDEN_TAGS.has(name) && hiddenDepth > 0) hiddenDepth--;
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return { jsonLd, text: text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, PAGE_LIMITS.textChars) };
}

/** Whether a parsed JSON value nests deeper than `max` (§5.6's cap), without recursion limits of its own. */
function tooDeep(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (d > max) return true;
    if (v && typeof v === 'object') for (const child of Object.values(v as object)) stack.push([child, d + 1]);
  }
  return false;
}

const Text = z.string();
const Step = z.union([Text, z.object({ text: Text }).passthrough(), z.object({ itemListElement: z.array(z.union([Text, z.object({ text: Text }).passthrough()])) }).passthrough()]);
/** The fields read from a schema.org `Recipe` (§5.6), strictly; anything else in the object is ignored. */
const LdRecipe = z.object({
  name: Text.optional(),
  recipeIngredient: z.array(Text).optional(),
  recipeInstructions: z.union([Text, z.array(Step)]).optional(),
  recipeYield: z.union([Text, z.number(), z.array(z.union([Text, z.number()]))]).optional(),
  prepTime: Text.optional(),
  totalTime: Text.optional(),
  nutrition: z.object({ calories: z.union([Text, z.number()]).optional(), proteinContent: z.union([Text, z.number()]).optional() }).optional(),
});

const isRecipeType = (t: unknown) => t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'));

/** The first `Recipe` object in a JSON-LD value (top level, an array, or `@graph`), else null. */
function findRecipe(value: unknown): Record<string, unknown> | null {
  const candidates: unknown[] = [];
  const add = (v: unknown) => {
    if (Array.isArray(v)) candidates.push(...v);
    else candidates.push(v);
  };
  add(value);
  for (const c of [...candidates]) if (c && typeof c === 'object' && Array.isArray((c as { '@graph'?: unknown })['@graph'])) add((c as { '@graph': unknown[] })['@graph']);
  for (const c of candidates) if (c && typeof c === 'object' && isRecipeType((c as { '@type'?: unknown })['@type'])) return c as Record<string, unknown>;
  return null;
}

/** ISO 8601 duration (PT1H20M) as whole minutes, or null. */
export function durationMinutes(value: string | undefined): number | null {
  const m = value ? /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(value.trim()) : null;
  if (!m || value!.trim().toUpperCase() === 'P' || value!.trim().toUpperCase() === 'PT') return null;
  const [d, h, min] = [m[1], m[2], m[3]].map((x) => Number(x ?? 0));
  return d * 1_440 + h * 60 + min;
}

/**
 * The first number in a JSON-LD value such as "1,200 calories", "12,5 g" or "450". Thousands
 * separators (`1,200`, `1 200`, `1.200,5`) are dropped and a comma before 1–2 final digits is a
 * decimal point. A number that stays ambiguous (`1.200`: 1.2 or 1200?) is null, so it isn't shown as
 * printed and the estimator fills it in (QA 2, #464).
 */
const firstNumber = (value: unknown): number | null => {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (typeof text !== 'string') return null;
  // A nutrition value is short: only its first 100 characters are read, and the token is bounded,
  // so a long run of digits or separators can't make the patterns below quadratic
  const m = /\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,6}(?![\d.,])|\d[\d.,]{0,30}/.exec(text.slice(0, 100));
  if (!m) return null;
  const token = m[0].replace(/[ \u00a0\u202f]/g, '').replace(/[.,]+$/, '');
  let plain: string | null = null;
  if (/^\d+(?:\.\d+)?$/.test(token) && !/^\d{1,3}\.\d{3}$/.test(token)) plain = token;
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(token)) plain = token.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(token)) plain = token.replace(',', '.');
  else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(token)) plain = token.replace(/\./g, '').replace(',', '.');
  return plain === null ? null : Number(plain);
};

/** "300 g chicken breast" as { qty: "300 g", name: "chicken breast" }; no leading amount leaves qty empty. */
const QTY = /^((?:\d+(?:[.,/]\d+)?|[¼½¾⅓⅔⅛])(?:\s*(?:-|to)\s*\d+(?:[.,/]\d+)?)?\s*(?:g|kg|mg|ml|l|oz|lb|lbs|cups?|tbsp|tsp|tablespoons?|teaspoons?|cloves?|cans?|pinch(?:es)?|slices?|pieces?)?\.?)\s+(.+)$/i;
const ingredient = (raw: string) => {
  const text = line(raw);
  const m = QTY.exec(text);
  return m ? { qty: m[1], name: m[2] } : { qty: '', name: text };
};

const stepsOf = (instructions: z.infer<typeof LdRecipe>['recipeInstructions']): string[] => {
  if (instructions === undefined) return [];
  if (typeof instructions === 'string') return [instructions];
  return instructions.flatMap((s) => {
    if (typeof s === 'string') return [s];
    if ('text' in s && typeof s.text === 'string') return [s.text];
    if ('itemListElement' in s && Array.isArray(s.itemListElement)) return s.itemListElement.map((i) => (typeof i === 'string' ? i : i.text));
    return [];
  });
};

/**
 * The page's recipe from its JSON-LD (§5.6), in the model's answer shape so the same trim applies, or
 * null when there's none. Plain `JSON.parse` only: no JSON-LD processor, so `@context` is never
 * fetched; a block too large or too deep is skipped; the object is read through a strict schema and
 * never spread.
 */
export function recipeFromJsonLd(blocks: string[]): ModelRecipeEstimate | null {
  for (const block of blocks.slice(0, PAGE_LIMITS.blocks)) {
    if (block.length > PAGE_LIMITS.blockBytes) continue;
    let value: unknown;
    try {
      value = JSON.parse(block);
    } catch {
      continue;
    }
    if (tooDeep(value, PAGE_LIMITS.depth)) continue;
    const found = findRecipe(value);
    if (!found) continue;
    const parsed = LdRecipe.safeParse(found);
    if (!parsed.success) continue;
    const r = parsed.data;
    const kcal = firstNumber(r.nutrition?.calories);
    const protein = firstNumber(r.nutrition?.proteinContent);
    return {
      kind: 'recipe',
      title: r.name ?? '',
      servings: firstNumber(r.recipeYield),
      prepMinutes: durationMinutes(r.totalTime) ?? durationMinutes(r.prepTime),
      // At most 200 lines of at most 500 characters each before the trim (toRecipe) applies its own limits
      ingredients: (r.recipeIngredient ?? []).slice(0, PAGE_LIMITS.lines).map(ingredient),
      steps: stepsOf(r.recipeInstructions).slice(0, PAGE_LIMITS.lines).map(line),
      tags: [],
      // Per serving only when the page states both (a missing protein isn't 0)
      perServing: kcal !== null && protein !== null ? { kcal, proteinG: protein } : null,
      reason: '',
    };
  }
  return null;
}
