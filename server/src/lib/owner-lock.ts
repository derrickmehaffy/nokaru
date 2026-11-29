/**
 * One write per key (an owner, for one rule) at a time on this instance (Strapi Cloud runs one),
 * held **until the write's transaction commits or rolls back**: pass the returned release to the
 * transaction's `onCommit` and `onRollback`. The Document Service opens its transaction before a
 * document middleware runs, so releasing when the middleware returns would let the next writer read
 * before this one is committed (QA on #33: 12 concurrent creates passed the gym cap).
 * Calling release more than once is safe.
 */
const locks = new Map<string, Promise<void>>();

export const acquireOwnerLock = async (key: string): Promise<() => void> => {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => held);
  locks.set(key, tail);
  await previous;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    release();
    if (locks.get(key) === tail) locks.delete(key);
  };
};
