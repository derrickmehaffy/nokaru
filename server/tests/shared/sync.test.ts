import { TOMBSTONE_RETENTION_DAYS, needsFullResync } from '../../src/shared';

const now = new Date('2026-11-29T12:00:00.000Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000).toISOString();

describe('needsFullResync (tombstones are kept 90 days)', () => {
  it('is 90 days', () => {
    expect(TOMBSTONE_RETENTION_DAYS).toBe(90);
  });

  it('never pulled, or an unreadable time: full re-pull', () => {
    expect(needsFullResync(null, now)).toBe(true);
    expect(needsFullResync(undefined, now)).toBe(true);
    expect(needsFullResync('yesterday', now)).toBe(true);
  });

  it('up to 83 days (90 minus a 7-day margin): incremental pull; beyond: full re-pull', () => {
    expect(needsFullResync(daysAgo(1), now)).toBe(false);
    expect(needsFullResync(daysAgo(83), now)).toBe(false);
    expect(needsFullResync(daysAgo(83.01), now)).toBe(true);
    expect(needsFullResync(daysAgo(120), now)).toBe(true);
  });
});
