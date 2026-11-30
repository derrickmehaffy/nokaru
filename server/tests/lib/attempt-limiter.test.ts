import { createAttemptLimiter } from '../../src/lib/attempt-limiter';

describe('createAttemptLimiter', () => {
  it('blocks after max failures inside the window, per key, and forgets them after it', () => {
    const limiter = createAttemptLimiter({ max: 3, windowMs: 1000 });
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.blocked('a', 100)).toBe(false);
      limiter.fail('a', 100);
    }
    expect(limiter.blocked('a', 200)).toBe(true);
    expect(limiter.blocked('b', 200)).toBe(false);
    expect(limiter.blocked('a', 1200)).toBe(false);
  });

  it('reset clears a key', () => {
    const limiter = createAttemptLimiter({ max: 1, windowMs: 1000 });
    limiter.fail('a', 0);
    expect(limiter.blocked('a', 1)).toBe(true);
    limiter.reset('a');
    expect(limiter.blocked('a', 1)).toBe(false);
  });
});

describe('consume (check and record in one step)', () => {
  it('lets exactly max attempts through, however many arrive at once', () => {
    const limiter = createAttemptLimiter({ max: 5, windowMs: 1000 });
    const passed = Array.from({ length: 20 }, () => limiter.consume('a', 100)).filter(Boolean);
    expect(passed).toHaveLength(5);
    expect(limiter.blocked('a', 100)).toBe(true);
  });
});

describe('the key cap', () => {
  it('drops keys with nothing left in the window first, then the oldest last attempt', () => {
    const limiter = createAttemptLimiter({ max: 3, windowMs: 1000, maxKeys: 3 });
    limiter.fail('old', 0);
    limiter.fail('a', 5000);
    limiter.fail('b', 5000);
    limiter.fail('c', 5000); // full: 'old' has expired and goes first
    expect(limiter.size()).toBe(3);
    expect(limiter.blocked('old', 5000)).toBe(false);
    limiter.fail('a', 5100); // 'a' now has the newest attempt, so 'b' is the oldest
    limiter.fail('d', 5200);
    expect(limiter.size()).toBe(3);
    limiter.fail('a', 5300);
    limiter.fail('a', 5300);
    expect(limiter.blocked('a', 5300)).toBe(true); // a live key keeps its count
    limiter.fail('b', 5300);
    expect(limiter.blocked('b', 5300)).toBe(false); // 'b' was dropped: one attempt only
  });

  it('never drops a key that is blocked now, and never refuses a new key', () => {
    const limiter = createAttemptLimiter({ max: 2, windowMs: 1000, maxKeys: 2 });
    for (const k of ['x', 'y']) {
      limiter.fail(k, 0);
      limiter.fail(k, 0);
    }
    expect(limiter.consume('z', 10)).toBe(true); // a new key still counts
    expect(limiter.size()).toBe(3); // over the cap rather than lift a block
    expect(limiter.blocked('x', 10)).toBe(true);
    expect(limiter.blocked('y', 10)).toBe(true);
    // Once a block's window has passed, its key can go again
    limiter.fail('w', 2000);
    expect(limiter.size()).toBeLessThanOrEqual(2);
  });
});
