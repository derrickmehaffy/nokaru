import { Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

/** Themed stub screen with the cover header, until each tab is built. */
export function PlaceholderScreen({
  title,
  eyebrow,
  message,
  back,
}: {
  title: string;
  eyebrow?: string;
  message?: string;
  back?: boolean;
}) {
  const { t } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={title} eyebrow={eyebrow} back={back} />
      {message ? (
        <Text style={[body, { color: t.muted, paddingHorizontal: 20, paddingTop: 12 }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
