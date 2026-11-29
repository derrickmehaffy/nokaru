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
