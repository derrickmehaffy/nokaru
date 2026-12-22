/**
 * An import's exercise names → our lifts (#955). Matched only to the library (a main, a swap) or the
 * catalogue, never kept as free text (Security's condition): a name is normalised and tried as it
 * is, with a bracketed equipment word moved in front ("Bench Press (Barbell)" → "barbell bench
 * press"), then without it. What the user picks for an unmatched name (a lift, or skip) is
 * remembered on this phone per source and name.
 */
import { exerciseLoad } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { ALL_LIFTS, LIBRARY_EXERCISES } from '../library';
import type { ImportSource } from './formats';

/** Lower case, "&" as "and", punctuation dropped, spaces collapsed. */
export function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let index: Map<string, string> | null = null;
function byName(): Map<string, string> {
  if (index) return index;
  index = new Map();
  // The library first: a name both have keeps the library's id
  for (const e of LIBRARY_EXERCISES) {
    const k = normaliseName(e.name).replace(/[()]/g, '').trim();
    if (!index.has(k)) index.set(k, e.id);
  }
  for (const l of ALL_LIFTS) {
    const k = normaliseName(l.name).replace(/[()]/g, '').trim();
    if (!index.has(k)) index.set(k, l.id);
  }
  return index;
}

/** The forms a file's name is tried in, best first. */
export function nameForms(name: string): string[] {
  const n = normaliseName(name);
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(n);
  const flat = n.replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
  if (!m) return [flat];
  const base = m[1]!.trim();
  const paren = m[2]!.trim();
  return [...new Set([flat, `${paren} ${base}`.trim(), base])].filter((f) => f !== '');
}

/**
 * Our lift for a file's name, or null (unmatched: the review asks). An assisted name ("Pull Up
 * (Assisted)") only ever matches an assisted lift of ours: its weight is help, and on a bodyweight
 * or loaded lift it would read as load (#1125, owner feedback 2026-12-21). Unmatched, the user picks.
 */
export function matchLift(name: string): string | null {
  const idx = byName();
  const assistedName = /\bassist/.test(normaliseName(name));
  for (const f of nameForms(name)) {
    const id = idx.get(f);
    if (id && (exerciseLoad(id) === 'assisted') === assistedName) return id;
  }
  return null;
}

// --- What the user picked for unmatched names, remembered per source ---

const KEY = (source: ImportSource) => `gym.importNames.${source}`;
export type NameChoice = string | 'skip';

export function rememberedChoices(source: ImportSource): Record<string, NameChoice> {
  try {
    const raw = Storage.getItemSync(KEY(source));
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    // Only a known lift id or "skip" is trusted back
    const ids = new Set([...LIBRARY_EXERCISES.map((e) => e.id), ...ALL_LIFTS.map((l) => l.id)]);
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, c]) => c === 'skip' || (typeof c === 'string' && ids.has(c)))) as Record<string, NameChoice>;
  } catch {
    return {};
  }
}

export function rememberChoice(source: ImportSource, name: string, choice: NameChoice): void {
  const all = { ...rememberedChoices(source), [normaliseName(name)]: choice };
  try {
    Storage.setItemSync(KEY(source), JSON.stringify(all));
  } catch {
    // Only lost for the next import
  }
}

/** A name's lift: a remembered choice first, then a match; null still unmatched; 'skip' skipped. */
export function resolveName(source: ImportSource, name: string, remembered = rememberedChoices(source)): NameChoice | null {
  // Own keys only: a file's exercise named "constructor" or "toString" is never Object.prototype's (Security on #1128)
  const key = normaliseName(name);
  return (Object.prototype.hasOwnProperty.call(remembered, key) ? remembered[key] : undefined) ?? matchLift(name);
}
