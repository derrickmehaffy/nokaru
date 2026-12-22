import { useRouter, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { Row } from '@/features/settings/ui';

import { importCopy } from './copy';

/** Settings › Gym: Import lift history (#955). Only while the server takes imports (app-config `liftImport`). */
export function ImportHistoryRow() {
  const on = useAppConfig((c) => c.liftImport);
  const router = useRouter();
  if (!on) return null;
  return <Row testID="import-history-row" icon="upload_file" title={importCopy.row} sub={importCopy.rowSub} onPress={() => router.push('/settings/import-history' as Href)} />;
}
