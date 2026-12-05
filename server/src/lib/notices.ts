/**
 * Notices (docs/contracts/notices.md): the rules every write must meet, the same as the app's zod
 * (app/src/features/notices/schema.ts), and what is active.
 */
export const NOTICE_UID = 'api::notice.notice';
export const KINDS = ['announcement', 'maintenance', 'compat'] as const;
/** At most this many notices that haven't ended (active or scheduled), so the answer holds them all. */
export const MAX_UNENDED = 20;
export const NOTICE_FIELDS = ['documentId', 'title', 'body', 'kind', 'important', 'startsAt', 'endsAt', 'minVersionCode', 'maxVersionCode', 'link'] as const;

export type NoticeRow = {
  documentId: string;
  title: string;
  body: string;
  kind: (typeof KINDS)[number];
  important: boolean;
  startsAt: string | Date;
  endsAt: string | Date | null;
  minVersionCode: number | null;
  maxVersionCode: number | null;
  link: string | null;
};

const httpsUrl = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && Boolean(u.hostname);
  } catch {
    return false;
  }
};
const time = (v: unknown) => (v === null || v === undefined || v === '' ? null : new Date(v as string).getTime());
const versionCode = (v: unknown) => v === null || v === undefined || (Number.isInteger(v) && (v as number) >= 0);

/** What's wrong with a notice (merged with its stored fields on an update), or null. */
export function noticeProblem(n: Partial<Record<string, unknown>>): string | null {
  const title = typeof n.title === 'string' ? n.title.trim() : '';
  const body = typeof n.body === 'string' ? n.body.trim() : '';
  if (title.length < 1 || title.length > 80) return 'title must be 1 to 80 characters';
  if (body.length < 1 || body.length > 1000) return 'body must be 1 to 1,000 characters';
  if (!KINDS.includes(n.kind as never)) return `kind must be one of ${KINDS.join(', ')}`;
  const starts = time(n.startsAt);
  if (starts === null || Number.isNaN(starts)) return 'startsAt is required';
  const ends = time(n.endsAt);
  if (ends !== null && (Number.isNaN(ends) || !(starts < ends))) return 'endsAt must be after startsAt';
  if (!versionCode(n.minVersionCode) || !versionCode(n.maxVersionCode)) return 'version codes must be whole numbers, 0 or more';
  if (typeof n.minVersionCode === 'number' && typeof n.maxVersionCode === 'number' && n.minVersionCode > n.maxVersionCode) {
    return 'minVersionCode must not be above maxVersionCode';
  }
  if (n.link !== null && n.link !== undefined && n.link !== '') {
    if (typeof n.link !== 'string' || n.link.length > 512 || !httpsUrl(n.link)) return 'link must be an https address of at most 512 characters';
  }
  return null;
}

/** The answer's shape for one notice (the contract's field names). */
export const toNotice = (r: NoticeRow) => ({
  id: r.documentId,
  title: r.title,
  body: r.body,
  kind: r.kind,
  important: r.important === true,
  startsAt: new Date(r.startsAt).toISOString(),
  endsAt: r.endsAt ? new Date(r.endsAt).toISOString() : null,
  minVersionCode: r.minVersionCode ?? null,
  maxVersionCode: r.maxVersionCode ?? null,
  link: r.link || null,
});
