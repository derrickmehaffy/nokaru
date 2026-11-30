import { Pressable, Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { imageSearchUrl, openImageSearch } from './imageSearch';

export const imageSearchCopy = {
  text: 'What it looks like ↗',
  a11y: 'Search images of {name}, opens browser',
} as const;

/**
 * "What it looks like ↗": opens an image search for the exercise in the browser (imageSearch.ts).
 * A link, underlined (not colour alone), with a 48 dp target. Nothing for an id without a query.
 */
export function ImageSearchLink({ exerciseId, name, testID }: { exerciseId: string; name: string; testID?: string }) {
  const { t } = useTheme();
  if (!imageSearchUrl(exerciseId)) return null;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      accessibilityLabel={imageSearchCopy.a11y.replace('{name}', name)}
      onPress={() => openImageSearch(exerciseId)}
      style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{imageSearchCopy.text}</Text>
    </Pressable>
  );
}
