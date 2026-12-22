/**
 * When the weigh-in and drink writers run (#957, writer.ts): on start, after any change to
 * weight_entries or water_entries (a log, an edit, a delete, or a pull from another device), when a
 * switch turns on, and when the app comes back to the foreground (a permission granted again). Each
 * run reads only its "mine to write" ids. Mounted with the sync triggers (auth/memberSync.tsx).
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { Db } from '@/data/db';
import { subscribeTableChanges } from '@/data/live';
import { waterWrite, weightWrite } from './store';
import { writeDrinks, writeWeighIns } from './writer';

export function useRecordWriters(db: Db): void {
  useEffect(() => {
    const weight = () => void writeWeighIns(db);
    const water = () => void writeDrinks(db);
    weight();
    water();
    const offTables = subscribeTableChanges((table) => {
      if (table === 'weight_entries') weight();
      if (table === 'water_entries') water();
    });
    const offWeight = weightWrite.use.subscribe((s, prev) => {
      if (s.on && !prev.on) weight();
    });
    const offWater = waterWrite.use.subscribe((s, prev) => {
      if (s.on && !prev.on) water();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      weight();
      water();
    });
    return () => {
      offTables();
      offWeight();
      offWater();
      app.remove();
    };
  }, [db]);
}
