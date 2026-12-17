import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useOptionalDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { Row } from '@/features/settings/ui';

import { addedLiftsCopy } from './AddedLiftsScreen';
import { useKeptLifts } from './keptLifts';

/** Settings › Gym: the kept lifts, with how many. Only while the server takes them (app-config `liftLibrary`). */
export function AddedLiftsRow() {
  const on = useAppConfig((c) => c.liftLibrary);
  const db = useOptionalDb();
  if (!on) return null;
  return db ? <CountedRow db={db} /> : <AddedRow sub={null} />;
}

function CountedRow({ db }: { db: Db }) {
  const n = useKeptLifts(db).length;
  return <AddedRow sub={addedLiftsCopy.rowSub(n)} />;
}

function AddedRow({ sub }: { sub: string | null }) {
  const router = useRouter();
  return (
    <Row
      testID="added-lifts-row"
      icon="playlist_add"
      title={addedLiftsCopy.title}
      sub={sub ?? undefined}
      onPress={() => router.push('/settings/added-lifts' as Href)}
    />
  );
}
