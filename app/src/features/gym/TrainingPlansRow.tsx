import { useRouter, type Href } from 'expo-router';

import type { Db } from '@/data/db';
import { useOptionalDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { Row } from '@/features/settings/ui';

import { copy } from './copy';
import { useActivePlan } from './trainingPlans';

/**
 * Settings › Gym: "Your plan", with the plan the next Start runs. Only while the server announces
 * `trainingPlans` (training-plans.md §7). The plan's name is the user's own text, shown as it is.
 */
export function TrainingPlansRow() {
  const on = useAppConfig((c) => c.trainingPlans);
  const db = useOptionalDb();
  if (!on) return null;
  return db ? <ActiveRow db={db} /> : <PlanRow sub={null} />;
}

function ActiveRow({ db }: { db: Db }) {
  const active = useActivePlan(db);
  return <PlanRow sub={active ? active.plan.name : copy['plans.builtIn']} />;
}

function PlanRow({ sub }: { sub: string | null }) {
  const router = useRouter();
  return (
    <Row
      testID="training-plans-row"
      icon="event_note"
      title={copy['plans.title']}
      sub={sub ?? undefined}
      onPress={() => router.push('/settings/plans' as Href)}
    />
  );
}
