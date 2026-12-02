/**
 * The only way a progress photo is drawn (S2): React Native's Image from the photo's name in the
 * module's private folder, never another URI. React Native decodes a `file://` image from the file
 * and keeps it only in memory: nothing is written to an image disk cache. No sharing, saving or
 * long-press menu.
 */
import { Image, type ImageStyle, type StyleProp } from 'react-native';

import { photoUri } from './data';

export function BodyImage({ file, style, label, testID }: { file: string; style?: StyleProp<ImageStyle>; label?: string; testID?: string }) {
  const uri = photoUri(file);
  if (!uri) return null;
  return <Image testID={testID} source={{ uri }} style={style} resizeMode="cover" accessible={!!label} accessibilityLabel={label} />;
}
