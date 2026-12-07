/**
 * When the gym session writer runs (writer.ts): on start, after a session is saved or edited here
 * (onSessionsChanged), after each workout_sessions pull (edits and tombstones from other devices
 * or the server), when the setting turns on, and when the app comes back to the foreground (a
 * permission granted again in Health Connect). Each run is cheap: it reads only the "mine to write"
 * ids and writes only what moved. Mounted with the sync triggers (auth/memberSync.tsx).
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { Db } from '@/data/db';
import { onPulled } from '@/data/sync';
import { onSessionsChanged } from '@/features/gym/data';
import { useGymWriteState } from './store';
import { writeGymSessions } from './writer';

export function useGymWriter(db: Db): void {
  useEffect(() => {
    const run = () => void writeGymSessions(db);
    run();
    const offSessions = onSessionsChanged(run);
    const offPulled = onPulled((entity) => {
      if (entity === 'workout_sessions') run();
    });
    const offOn = useGymWriteState.subscribe((s, prev) => {
      if (s.on && !prev.on) run();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') run();
    });
    return () => {
      offSessions();
      offPulled();
      offOn();
      app.remove();
    };
  }, [db]);
}
