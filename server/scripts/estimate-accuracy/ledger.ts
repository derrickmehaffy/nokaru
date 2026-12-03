import fs from 'node:fs';
import path from 'node:path';

import { MAX_TOKENS } from '../../src/services/estimator';
import { hasFallbacks } from '../../src/services/estimator/anthropic';
import { costUsd, dearestCostUsd } from '../../src/services/estimator/prices';

/**
 * The E4 run's own spend ledger: a JSON file in the run directory, written after every change, so
 * a stopped or crashed run resumes with what it has already spent. Every call reserves its worst
 * case first and is refused when spent + reserved would pass the cap; it is then settled to the
 * usage the API reported. A reservation still open when the file is reopened (the process died
 * mid-call) is settled at its reserved amount: it may have been billed.
 */

/** The owner's hard cap for the whole E4 run, in USD. A run may set a lower one, never a higher. */
export const HARD_CAP_USD = 25;

/** Mirrors RESERVED_INPUT_TOKENS in src/services/ledger.ts (not exported there; a test keeps them equal). */
export const RESERVED_INPUT_TOKENS = 4_000;

/** Calls whose average sets the projection gate. */
export const PROJECTION_CALLS = 10;

/**
 * A call's worst case, as production's ledger reserves it: `inputTokens` (at least
 * RESERVED_INPUT_TOKENS) plus a full MAX_TOKENS answer at the model's price, plus the same again at
 * the dearest listed price when the model has server-side fallbacks (a declined call re-runs).
 */
export const worstCaseUsd = (model: string, inputTokens = RESERVED_INPUT_TOKENS, maxOutputTokens = MAX_TOKENS): number => {
  const input = Math.max(RESERVED_INPUT_TOKENS, Math.ceil(inputTokens));
  return costUsd(model, input, maxOutputTokens) + (hasFallbacks(model) ? dearestCostUsd(input, maxOutputTokens) : 0);
};

export interface LedgerEntry {
  id: string;
  reservedUsd: number;
  /** Null while the call is in flight. */
  actualUsd: number | null;
  /** How the actual figure was set: the API's usage, or the reservation kept (billing unknown, or a crash). */
  basis?: 'usage' | 'reserved' | 'crash';
  at: string;
}

interface LedgerFile {
  version: 1;
  capUsd: number;
  entries: LedgerEntry[];
}

export type ReserveOutcome = { ok: true } | { ok: false; reason: 'cap'; spentUsd: number; reservedUsd: number; requestUsd: number; capUsd: number };

export class Ledger {
  private constructor(
    private readonly file: string,
    private data: LedgerFile,
  ) {}

  /** Opens (or creates) the ledger at `file`. The cap is the lowest of HARD_CAP_USD, `capUsd` and the file's own. */
  static open(file: string, capUsd = HARD_CAP_USD): Ledger {
    const cap = Math.min(HARD_CAP_USD, capUsd);
    let data: LedgerFile = { version: 1, capUsd: cap, entries: [] };
    if (fs.existsSync(file)) {
      const read = JSON.parse(fs.readFileSync(file, 'utf8')) as LedgerFile;
      if (read.version !== 1 || !Array.isArray(read.entries)) throw new Error(`${file} is not an E4 ledger`);
      data = { version: 1, capUsd: Math.min(cap, Number(read.capUsd) || cap), entries: read.entries };
    }
    const ledger = new Ledger(file, data);
    // A call that was in flight when the process stopped may have been billed: keep its reservation
    let crashed = false;
    for (const e of ledger.data.entries) {
      if (e.actualUsd === null) {
        e.actualUsd = e.reservedUsd;
        e.basis = 'crash';
        crashed = true;
      }
    }
    if (crashed || !fs.existsSync(file)) ledger.save();
    return ledger;
  }

  get capUsd(): number {
    return this.data.capUsd;
  }

  /** What settled calls cost. */
  get spentUsd(): number {
    return this.data.entries.reduce((s, e) => s + (e.actualUsd ?? 0), 0);
  }

  /** What calls in flight have reserved. */
  get reservedUsd(): number {
    return this.data.entries.reduce((s, e) => s + (e.actualUsd === null ? e.reservedUsd : 0), 0);
  }

  get settledCount(): number {
    return this.data.entries.filter((e) => e.actualUsd !== null).length;
  }

  /** Whether the call `id` has been settled (a resumed run skips it). */
  has(id: string): boolean {
    return this.data.entries.some((e) => e.id === id && e.actualUsd !== null);
  }

  /** Reserves `usd` for call `id`, or refuses when spent + reserved + usd would pass the cap. */
  reserve(id: string, usd: number): ReserveOutcome {
    if (!(usd >= 0) || !Number.isFinite(usd)) throw new Error('A reservation must be a finite amount ≥ 0');
    if (this.data.entries.some((e) => e.id === id)) throw new Error(`Call ${id} is already on the ledger`);
    const spent = this.spentUsd;
    const reserved = this.reservedUsd;
    if (spent + reserved + usd > this.data.capUsd) {
      return { ok: false, reason: 'cap', spentUsd: spent, reservedUsd: reserved, requestUsd: usd, capUsd: this.data.capUsd };
    }
    this.data.entries.push({ id, reservedUsd: usd, actualUsd: null, at: new Date().toISOString() });
    this.save();
    return { ok: true };
  }

  /** Settles call `id` to `actualUsd` (the API's usage), or to its reservation when billing is unknown (undefined). */
  settle(id: string, actualUsd: number | undefined): void {
    const entry = this.data.entries.find((e) => e.id === id && e.actualUsd === null);
    if (!entry) throw new Error(`No open reservation for ${id}`);
    if (actualUsd === undefined || !Number.isFinite(actualUsd) || actualUsd < 0) {
      entry.actualUsd = entry.reservedUsd;
      entry.basis = 'reserved';
    } else {
      entry.actualUsd = actualUsd;
      entry.basis = 'usage';
    }
    this.save();
  }

  /**
   * The projected total of a run of `plannedCalls`, from the average of the first PROJECTION_CALLS
   * settled calls; null until that many are settled.
   */
  projectionUsd(plannedCalls: number): number | null {
    const first = this.data.entries.filter((e) => e.actualUsd !== null).slice(0, PROJECTION_CALLS);
    if (first.length < PROJECTION_CALLS) return null;
    const avg = first.reduce((s, e) => s + (e.actualUsd as number), 0) / first.length;
    return avg * plannedCalls;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
