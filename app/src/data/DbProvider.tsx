import { createContext, useContext, type ReactNode } from 'react';
import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';

import migrations from '../../drizzle/migrations';
import { createDb, type Db } from './db';

const DbContext = createContext<Db | null>(null);

/** Read the app database. Only valid under <DbProvider>, i.e. after migrations. */
export function useDb(): Db {
  const db = useContext(DbContext);
  if (!db) throw new Error('useDb must be used inside <DbProvider>');
  return db;
}

/** The app database, or null outside <DbProvider> (screens that also render without it, e.g. in shells). */
export function useOptionalDb(): Db | null {
  return useContext(DbContext);
}

// Opened once per JS runtime; the root layout and the provider share it.
let appDb: Db | null = null;
export function getAppDb(): Db {
  appDb ??= createDb('expo');
  return appDb;
}

/**
 * Runs pending migrations against the app database. `ready` is true once
 * they've been applied; `error` is set if they failed.
 */
export function useDbMigrations(): { ready: boolean; error: Error | undefined } {
  // useMigrations is typed for the expo driver; at runtime this is that driver.
  const { success, error } = useMigrations(getAppDb() as Parameters<typeof useMigrations>[0], migrations);
  return { ready: success, error };
}

/** `db` is for tests (a memory DB); the app always uses getAppDb(). */
export function DbProvider({ children, db: given }: { children: ReactNode; db?: Db }) {
  const db = given ?? getAppDb();
  return <DbContext.Provider value={db}>{children}</DbContext.Provider>;
}
