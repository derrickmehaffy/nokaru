/**
 * The import flow's pure steps (#955): read a picked file for the chosen app (the row cap first),
 * the names the review asks about, and the payloads that go out (the overlap rule applied). The
 * screen (ImportHistoryScreen) holds only the state between them.
 */
import { dumbbellBasis } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { readExport, type ImportSource, type ParsedFile } from './formats';
import { MAX_ROWS, MAX_SESSIONS, groupRows, type Grouped } from './group';
import { matchLift, resolveName, type NameChoice } from './match';
import { overlapsNokaru, toPayload, type ImportPayload } from './send';

export type ReadError = 'too_large' | 'not_export' | 'other_app';

/** The file as `source`'s export, or why not. Counts lines before parsing (Security: cap the rows first). */
export function readFor(text: string, source: ImportSource): ParsedFile | { error: ReadError } {
  let lines = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) if (++lines > MAX_ROWS + 1) return { error: 'too_large' };
  const f = readExport(text);
  if (!f) return { error: 'not_export' };
  if (f.source !== source) return { error: 'other_app' };
  return f;
}

/** Grouped, or too many sessions for one import (no partial import). */
export function groupFor(f: ParsedFile, unit: 'kg' | 'lb', account: string, now?: number): Grouped | { error: 'too_large' } {
  const g = groupRows(f.rows, f.source, unit, account, now);
  return g.sessions.length > MAX_SESSIONS ? { error: 'too_large' } : g;
}

export interface NameRow {
  name: string;
  /** How many sets use it (shown, and the order: most used first). */
  sets: number;
  /** A lift id, 'skip', or null (still to choose). */
  choice: NameChoice | null;
  /** Matched by name (true) or chosen by the user, now or before (false). */
  auto: boolean;
}

/** Each distinct name in the file with what it maps to; unmatched first, then by use. */
export function nameRows(g: Grouped, source: ImportSource, picked: Readonly<Record<string, NameChoice>> = {}, remembered?: Record<string, NameChoice>): NameRow[] {
  const count = new Map<string, number>();
  for (const s of g.sessions) for (const l of s.lifts) count.set(l.name, (count.get(l.name) ?? 0) + l.sets.length);
  const rows = [...count].map(([name, sets]) => {
    // Own keys only, as resolveName: a name like "constructor" isn't a pick (Security on #1128)
    const p = Object.prototype.hasOwnProperty.call(picked, name) ? picked[name] : undefined;
    if (p) return { name, sets, choice: p, auto: false };
    const r = resolveName(source, name, remembered);
    return { name, sets, choice: r, auto: r !== null && r !== 'skip' && matchLift(name) === r };
  });
  return rows.sort((a, b) => Number(a.choice !== null) - Number(b.choice !== null) || b.sets - a.sets || a.name.localeCompare(b.name));
}

export interface Ready {
  payloads: ImportPayload[];
  /** Skipped: within 10 minutes of a Nokaru session. */
  overlap: number;
  /** Skipped: every lift in it skipped. */
  empty: number;
}

/** The sessions to send, with each name's choice. */
export function readyPayloads(g: Grouped, choiceOf: (name: string) => NameChoice | null, starts: readonly number[], opts: { dumbbellPairs?: boolean } = {}): Ready {
  const out: Ready = { payloads: [], overlap: 0, empty: 0 };
  for (const s of g.sessions) {
    if (overlapsNokaru(s.startedAt, starts)) {
      out.overlap++;
      continue;
    }
    const p = toPayload(s, choiceOf, opts);
    if (p) out.payloads.push(p);
    else out.empty++;
  }
  return out;
}

/** One real working set of a two-dumbbell lift in the file, shown beside the dumbbell question; null: no such lift (no question). */
export function dumbbellSample(g: Grouped, choiceOf: (name: string) => NameChoice | null): { name: string; weight: number; unit: 'kg' | 'lb'; reps: number } | null {
  for (const s of g.sessions)
    for (const l of s.lifts) {
      const id = choiceOf(l.name);
      if (!id || id === 'skip' || dumbbellBasis(id) !== 'per_dumbbell') continue;
      const set = l.sets.find((x) => !x.warmup && x.weight > 0);
      if (set) return { name: l.name, weight: set.weight, unit: set.unit, reps: set.reps };
    }
  return null;
}

/** What the user said a source's files show for dumbbells: each hand's weight, or both together. Per app, on this phone. */
export type DumbbellAnswer = 'each' | 'pair';
const DB_KEY = (source: ImportSource) => `gym.importDumbbells.${source}`;
export function rememberedDumbbells(source: ImportSource): DumbbellAnswer | null {
  try {
    const v = Storage.getItemSync(DB_KEY(source));
    return v === 'each' || v === 'pair' ? v : null;
  } catch {
    return null;
  }
}
export function rememberDumbbells(source: ImportSource, a: DumbbellAnswer): void {
  try {
    Storage.setItemSync(DB_KEY(source), a);
  } catch {
    // Asked again next time
  }
}
