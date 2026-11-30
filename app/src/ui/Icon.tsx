import { Text, type TextStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

export interface IconProps {
  /** Material Symbols ligature name, e.g. `directions_walk`. */
  name: string;
  /** Filled variant (FILL 1); outlined (FILL 0) by default. */
  filled?: boolean;
  size?: number;
  color?: string;
  testID?: string;
}

// The Filled package variant is a separate font file, so `filled` just picks
// the family. Icons are decorative; callers add accessibility labels.
export const ICON_FAMILY = 'MaterialSymbolsRounded_400Regular';
export const ICON_FAMILY_FILLED = 'MaterialSymbolsRounded_400Regular_Filled';

export function Icon({ name, filled = false, size = 24, color, testID }: IconProps) {
  const { t } = useTheme();
  const style: TextStyle = {
    fontFamily: filled ? ICON_FAMILY_FILLED : ICON_FAMILY,
    fontSize: size,
    lineHeight: size,
    color: color ?? t.text,
    includeFontPadding: false,
  };
  return (
    <Text
      testID={testID}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      allowFontScaling={false}
      style={style}
    >
      {name}
    </Text>
  );
}
