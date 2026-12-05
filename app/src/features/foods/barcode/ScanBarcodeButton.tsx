import { useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';

import { BARCODE_COPY } from './copy';
import { canScan, scanBarcode } from './scan';

/**
 * "Scan a barcode" (#384 P9): beside "Photograph the label". Only where the server looks barcodes
 * up (`barcodeLookup`) and this build can scan. Offline it says so instead of taking a photo that
 * couldn't be looked up.
 */
export function ScanBarcodeButton() {
  const { t } = useTheme();
  const router = useRouter();
  const on = useAppConfig((s) => s.barcodeLookup);
  const offline = useNetwork((s) => s.online === false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!on || !canScan()) return null;

  const scan = async () => {
    setBusy(true);
    setMessage(null);
    const r = await scanBarcode('camera');
    setBusy(false);
    if (r.ok) {
      router.push(`/foods/barcode/${r.code}` as Href);
      return;
    }
    if (r.reason === 'cancelled') return;
    const m = r.reason === 'denied' ? BARCODE_COPY.cameraOff : r.reason === 'none' ? BARCODE_COPY.noBarcode : BARCODE_COPY.couldntRead;
    setMessage(m);
    AccessibilityInfo.announceForAccessibility(m);
  };

  const disabled = busy || offline;
  const color = disabled ? t.muted : t.accent;
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={BARCODE_COPY.scan}
        accessibilityState={{ disabled, busy }}
        disabled={disabled}
        onPress={() => void scan()}
        style={styles.button}
      >
        <Icon name="barcode_scanner" size={20} color={color} />
        <Text style={[label, { color, fontFamily: fonts.body600 }]}>{busy ? BARCODE_COPY.scanning : BARCODE_COPY.scan}</Text>
      </Pressable>
      {offline ? <Text style={[caption, { color: t.muted }]}>{BARCODE_COPY.scanOffline}</Text> : null}
      {message ? (
        <Text testID="barcode-scan-message" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
});
