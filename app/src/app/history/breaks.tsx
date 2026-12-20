import { Redirect, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { PausesScreen } from '@/features/pauses/PausesScreen';

/** History › Planned breaks (pauses.md, #981): only while the server offers breaks. */
export default function BreaksRoute() {
  const on = useAppConfig((c) => c.pauses);
  return on ? <PausesScreen /> : <Redirect href={'/history' as Href} />;
}
