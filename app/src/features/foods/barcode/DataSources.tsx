import { Text, View } from 'react-native';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';

import { Attribution } from './BarcodeResultScreen';
import { BARCODE_COPY } from './copy';

/**
 * Settings › About › Data sources (barcode-lookup.md §1): "Data from Open Food Facts (ODbL)", both
 * linked. Shown wherever barcode lookups are (`barcodeLookup`), so the attribution ships with them.
 */
export function DataSources() {
  const { t } = useTheme();
  const on = useAppConfig((s) => s.barcodeLookup);
  if (!on) return null;
  return (
    <View testID="data-sources" style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[label, { color: t.muted, paddingHorizontal: 6 }]}>
        {BARCODE_COPY.dataSources}
      </Text>
      <Attribution />
    </View>
  );
}
