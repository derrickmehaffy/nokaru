/**
 * The check-in clash merge (plan K3, "one per weekOf"). The server keeps no uniqueness on
 * `weekOf`, so two rows for one week can meet on pull (another device, an earlier install, or
 * this device's offline row next to one the server already had). sync.ts keeps the server row
 * and removes the local rival; this decides what of the rival is carried over onto the kept row,
 * as ONE update. Pure: no db, no clock.
 *
 * Answers (`suggestionResponse`, `adjustmentResponse`, `stepsChange`, `completedAt`):
 *  - a non-null local answer fills a null on the server row ("the server row is kept": an
 *    answer the server already has stands, so a merge never rewrites what another device showed
 *    as done, and completedAt keeps the first completion);
 *  - one exception: a decisive local `accepted` / `declined` replaces the server's `later`.
 *    Later records nothing (A14), while accepted is a target change and declined starts the
 *    cooldown; dropping either would make the history wrong;
 *  - an offer answered locally brings its offer along when the server row has none
 *    (`suggestion` with `suggestionResponse`, `adjustmentOffered` with `adjustmentResponse`).
 *
 * If-then events: the server's list is kept as is, in order, and the rival's events whose key
 * ({@link ifThenEventKey}) isn't on it are appended in their own order (each key once), within
 * the shared schema's 50-event cap. The update sends the whole list (a PUT replaces JSON).
 */
import type { IfThenEventRecord } from '@nokaru/shared';

type Row = Record<string, unknown>;

/** The shared CheckInInput's cap on `ifThenEvents`. */
const MAX_EVENTS = 50;

const ANSWERS = ['suggestionResponse', 'adjustmentResponse', 'stepsChange', 'completedAt'] as const;
const OFFER_OF: Partial<Record<(typeof ANSWERS)[number], string>> = {
  suggestionResponse: 'suggestion',
  adjustmentResponse: 'adjustmentOffered',
};

/**
 * What makes two stored if-then events "the same event", stable across devices:
 *  - `checkIn`: its week (one check-in event a week; `safetyMessage` is that week's fact);
 *  - `tryIt`: week + area + kind (kind defaults to 'plan', as ifThenReduce does). The words
 *    (`cue`, `action`) aren't part of it: the same plan typed twice is still one plan;
 *  - `stuckYes` / `stuckNo`: week + plan id, under one "stick answer" key, so a plan gets one
 *    answer a week and the server's answer wins over a contrary local one;
 *  - `remove`: week + plan id.
 * Plan ids are stable across devices: ifThenReduce numbers plans by replaying the synced
 * history, and a week's stick answers and removals name plans from earlier weeks.
 * Anything else (a type a newer app wrote) is keyed by its whole content.
 */
export function ifThenEventKey(e: IfThenEventRecord): string {
  switch (e.type) {
    case 'checkIn':
      return `checkIn:${e.week}`;
    case 'tryIt':
      return `tryIt:${e.week}:${e.area ?? ''}:${e.kind ?? 'plan'}`;
    case 'stuckYes':
    case 'stuckNo':
      return `stick:${e.week}:${e.id ?? ''}`;
    case 'remove':
      return `remove:${e.week}:${e.id ?? ''}`;
    default:
      return `other:${canonical(e)}`;
  }
}

/** JSON with sorted object keys, for comparing values. */
function canonical(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      return Object.fromEntries(
        Object.keys(x as Row)
          .sort()
          .map((k) => [k, norm((x as Row)[k])]),
      );
    }
    return x;
  };
  return JSON.stringify(norm(v ?? null));
}

const events = (v: unknown): IfThenEventRecord[] => (Array.isArray(v) ? (v as IfThenEventRecord[]) : []);

/**
 * The update to put on the kept server row `srv` for the removed local `rival` (both of the same
 * `weekOf`), or null when the rival holds nothing the server row lacks.
 */
export function checkInCarryOver(rival: Row, srv: Row): Row | null {
  const carry: Row = {};
  for (const field of ANSWERS) {
    const mine = rival[field];
    if (mine == null) continue;
    const theirs = srv[field];
    const replacesLater = field === 'adjustmentResponse' && theirs === 'later' && (mine === 'accepted' || mine === 'declined');
    if (theirs != null && !replacesLater) continue;
    if (canonical(mine) === canonical(theirs)) continue;
    carry[field] = mine;
    const offer = OFFER_OF[field];
    if (offer && srv[offer] == null && rival[offer] != null) carry[offer] = rival[offer];
  }

  const kept = events(srv.ifThenEvents);
  const seen = new Set(kept.map(ifThenEventKey));
  const extra: IfThenEventRecord[] = [];
  for (const e of events(rival.ifThenEvents)) {
    const key = ifThenEventKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    extra.push(e);
  }
  const room = Math.max(0, MAX_EVENTS - kept.length);
  if (extra.length > 0 && room > 0) carry.ifThenEvents = [...kept, ...extra.slice(0, room)];

  return Object.keys(carry).length > 0 ? carry : null;
}
