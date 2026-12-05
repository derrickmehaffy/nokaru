import { Pressable, Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { imageSearchUrl, MACHINE_NAMES, machineSearchUrl, openImageSearch, openMachineSearch } from './imageSearch';

export const imageSearchCopy = {
  text: 'What it looks like ↗',
  a11y: 'Search images of {name}, opens browser',
} as const;

/**
 * "What it looks like ↗": opens an image search for the exercise (or a cardio card's machine) in the
 * browser (imageSearch.ts).
 * A link, underlined (not colour alone), with a 48 dp target. Nothing for an id without a query.
 */
export function ImageSearchLink({
  exerciseId,
  machine,
  name,
  testID,
}: {
  name: string;
  testID?: string;
} & ({ exerciseId: string; machine?: undefined } | { machine: string; exerciseId?: undefined })) {
  const { t } = useTheme();
  const url = machine !== undefined ? machineSearchUrl(machine) : imageSearchUrl(exerciseId!);
  if (!url) return null;
  const open = () => (machine !== undefined ? openMachineSearch(machine) : openImageSearch(exerciseId!));
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      // A cardio card is spoken by its machine, not the card's whole line (QA on #243)
      accessibilityLabel={imageSearchCopy.a11y.replace('{name}', machine !== undefined ? (MACHINE_NAMES[machine] ?? name) : name)}
      onPress={open}
      style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={[label, { color: t.accent, textDecorationLine: 'underline' }]}>{imageSearchCopy.text}</Text>
    </Pressable>
  );
}
