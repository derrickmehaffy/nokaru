/**
 * gym.md `setsRev`: a session stored before the field existed holds NULL, and is answered as 0, so
 * an app always has a revision to send and the first stale save on such a row is refused too (QA 2
 * on #845; no data migration). The checks read NULL as 0 as well (validate-input, the past-set tools
 * and their undo), and the first write that changes `sets` stores 1.
 */
const SESSION = 'api::workout-session.workout-session';

type Context = { uid: string; action: string };

const withRev = (row: unknown): unknown => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const r = row as Record<string, unknown>;
  return 'setsRev' in r && (r.setsRev === null || r.setsRev === undefined) ? { ...r, setsRev: 0 } : row;
};

export const setsRevDefaultMiddleware =
  () =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    const result = await next();
    if (context.uid !== SESSION) return result;
    if (Array.isArray(result)) return result.map(withRev);
    if (result && typeof result === 'object' && Array.isArray((result as { results?: unknown }).results)) {
      const paged = result as { results: unknown[] };
      return { ...paged, results: paged.results.map(withRev) };
    }
    return withRev(result);
  };
