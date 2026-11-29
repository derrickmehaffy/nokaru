import { useCallback, useEffect, useState } from 'react';

/** Seconds left until a deadline, ticking once a second. `start(s)` or `startUntil(ms)` arms it. */
export function useCountdown(initialSeconds = 0) {
  const [until, setUntil] = useState(() => (initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : 0));
  const [remaining, setRemaining] = useState(initialSeconds);

  useEffect(() => {
    if (!until) return;
    const id = setInterval(() => {
      const r = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setRemaining(r);
      if (r === 0) setUntil(0);
    }, 1000);
    return () => clearInterval(id);
  }, [until]);

  const startUntil = useCallback((ms: number) => {
    setRemaining(Math.max(0, Math.ceil((ms - Date.now()) / 1000)));
    setUntil(ms);
  }, []);
  const start = useCallback((seconds: number) => startUntil(Date.now() + seconds * 1000), [startUntil]);

  return { remaining, start, startUntil };
}

/** 125 → "2:05". */
export function formatSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Cooldown before a link or code can be sent again. */
export const RESEND_COOLDOWN_S = 60;
