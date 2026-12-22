/**
 * Strong and Hevy workout exports (#955; columns from their public export descriptions, matched by
 * header name, never by position). Each data row is one set; this reads them into one shape. The
 * file's own text never leaves the phone.
 */
import { parseCsv, parseNumber } from './csv';

export type ImportSource = 'strong' | 'hevy';

/** One set as the file has it, before matching and grouping. */
export interface ImportRow {
  /** The session it belongs to: its start as written (local time) and its title. */
  sessionKey: string;
  /** The start, as the file writes it (Strong: "YYYY-MM-DD HH:MM:SS", local; Hevy: its start_time). */
  start: string;
  /** The end when the file has one (Hevy), else null; Strong gives a duration instead. */
  end: string | null;
  /** Strong's `Duration` ("1h 5m", "45m"), in minutes; null without. */
  durationMin: number | null;
  title: string;
  exercise: string;
  /** The set's order in its exercise, from 1. */
  order: number;
  warmup: boolean;
  /** Hevy's dropset / failure set types. */
  tag: 'drop' | 'failure' | null;
  /** null: no weight (bodyweight). */
  weight: number | null;
  /** kg or lb when the file says (Hevy's column); null for Strong (the user picks). */
  unit: 'kg' | 'lb' | null;
  reps: number | null;
  rpe: number | null;
  /** A distance or time only row (cardio): counted and skipped. */
  cardio: boolean;
}

export interface ParsedFile {
  source: ImportSource;
  rows: ImportRow[];
}

const norm = (h: string) => h.trim().toLowerCase();

/** Strong's "1h 5m" / "45m" / "1h" → minutes; null otherwise. */
export function durationMinutes(raw: string | undefined): number | null {
  const m = /^\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*$/.exec(raw ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

/** The format, from the header row: null when it's neither (refused). */
export function detectFormat(header: readonly string[]): ImportSource | null {
  const h = new Set(header.map(norm));
  if (h.has('date') && h.has('exercise name') && h.has('weight') && h.has('reps')) return 'strong';
  if (h.has('start_time') && h.has('exercise_title') && h.has('reps') && (h.has('weight_kg') || h.has('weight_lbs'))) return 'hevy';
  return null;
}

/** Reads a whole export. null: not a Strong or Hevy export (no usable header). */
export function readExport(text: string): ParsedFile | null {
  const [header, ...data] = parseCsv(text);
  if (!header) return null;
  const source = detectFormat(header);
  if (!source) return null;
  const col = new Map(header.map((h, i) => [norm(h), i] as const));
  const get = (r: string[], name: string) => {
    const i = col.get(name);
    return i === undefined ? '' : (r[i] ?? '').trim();
  };
  const rows: ImportRow[] = [];
  for (const r of data) {
    if (source === 'strong') {
      const start = get(r, 'date');
      const title = get(r, 'workout name');
      const order = get(r, 'set order');
      const weight = parseNumber(get(r, 'weight'));
      const reps = parseNumber(get(r, 'reps'));
      const cardio = reps === null && (parseNumber(get(r, 'distance')) !== null || parseNumber(get(r, 'seconds')) !== null);
      rows.push({
        sessionKey: `${start}\u0000${title}`,
        start,
        end: null,
        durationMin: durationMinutes(get(r, 'duration')),
        title,
        exercise: get(r, 'exercise name'),
        // A lettered set order marks a warm-up (W), a drop (D) or a failure set (F), when present
        order: parseNumber(order) ?? 0,
        warmup: /^w/i.test(order),
        tag: /^d/i.test(order) ? 'drop' : /^f/i.test(order) ? 'failure' : null,
        weight,
        unit: null,
        reps,
        rpe: parseNumber(get(r, 'rpe')),
        cardio,
      });
    } else {
      const start = get(r, 'start_time');
      const title = get(r, 'title');
      const kg = col.has('weight_kg');
      const type = get(r, 'set_type').toLowerCase();
      const reps = parseNumber(get(r, 'reps'));
      const cardio = reps === null && (parseNumber(get(r, 'distance_km') || get(r, 'distance_miles')) !== null || parseNumber(get(r, 'duration_seconds')) !== null);
      rows.push({
        sessionKey: `${start}\u0000${title}`,
        start,
        end: get(r, 'end_time') || null,
        durationMin: null,
        title,
        exercise: get(r, 'exercise_title'),
        order: (parseNumber(get(r, 'set_index')) ?? 0) + 1,
        warmup: type === 'warmup',
        tag: type === 'dropset' ? 'drop' : type === 'failure' ? 'failure' : null,
        weight: parseNumber(get(r, kg ? 'weight_kg' : 'weight_lbs')),
        unit: kg ? 'kg' : 'lb',
        reps,
        rpe: parseNumber(get(r, 'rpe')),
        cardio,
      });
    }
  }
  return { source, rows: rows.filter((x) => x.exercise !== '' && x.start !== '') };
}
