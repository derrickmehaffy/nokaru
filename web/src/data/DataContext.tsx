import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { localToday } from './dates';
import { loadLocal, signIn, signOutLocal } from './localStrapi';
import { sampleDataset } from './sample';
import type { Dataset } from './types';

interface DataState {
  data: Dataset;
  /** Sign in to a local Strapi and load that account's data. */
  connectLocal: (email: string, password: string) => Promise<void>;
  /** Back to the synthetic sample. */
  useSample: () => void;
}

const Ctx = createContext<DataState | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Dataset>(() => sampleDataset(localToday()));

  const connectLocal = useCallback(async (email: string, password: string) => {
    await signIn(email, password);
    setData(await loadLocal());
  }, []);

  const useSample = useCallback(() => {
    signOutLocal();
    setData(sampleDataset(localToday()));
  }, []);

  const value = useMemo(() => ({ data, connectLocal, useSample }), [data, connectLocal, useSample]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData outside DataProvider');
  return v;
}
