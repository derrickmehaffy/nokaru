import { useLocalSearchParams } from 'expo-router';

import { BarcodeResultScreen } from '@/features/foods/barcode/BarcodeResultScreen';

/** A scanned barcode, looked up (#384 P9). Only digits are ever in the route. */
export default function BarcodeResult() {
  const { code } = useLocalSearchParams<{ code: string }>();
  return <BarcodeResultScreen code={String(code ?? '').replace(/\D/g, '').slice(0, 14)} />;
}
