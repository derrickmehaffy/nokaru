/**
 * The music row (media controls level 1): Previous · Play or pause · Next, three icon-only 56 dp
 * buttons that press a media key for the music app that's playing (modules/nokaru-media-keys).
 * Shown only with Settings › Gym › "Music buttons on gym screens" on (off by default).
 *
 * There is no play state to show (the keys can't read one), so the middle button is one toggle that
 * never changes look. A press that sends nothing (no player, no native module) does nothing visible.
 */
import { View, type ViewStyle } from 'react-native';

import { send, type MediaKey } from '../../../modules/nokaru-media-keys';
import { copy, type CopyKey } from './copy';
import { useMusicButtons } from './musicButtons';
import { GymButton } from './ui';

/** Three 56 dp buttons and two 8 dp gaps: fits the 360 dp cover's bar with room to spare. */
export const MUSIC_ROW_WIDTH = 3 * 56 + 2 * 8;

const BUTTONS: { key: MediaKey; icon: string; label: CopyKey; id: string }[] = [
  { key: 'previous', icon: 'skip_previous', label: 'music.previous', id: 'previous' },
  { key: 'playPause', icon: 'play_pause', label: 'music.playPause', id: 'play-pause' },
  { key: 'next', icon: 'skip_next', label: 'music.next', id: 'next' },
];

/** Press a media key; a failure (or nothing to send to) is swallowed, never shown and never thrown. */
export function pressMediaKey(key: MediaKey): void {
  try {
    send(key);
  } catch {
    // Nothing to do: the music app just doesn't react.
  }
}

/** The row, or nothing while the setting is off. `testID` prefixes each button's id. */
export function MusicRow({ testID, style }: { testID: string; style?: ViewStyle }) {
  const on = useMusicButtons();
  if (!on) return null;
  return (
    <View testID={testID} style={[{ flexDirection: 'row', justifyContent: 'center', gap: 8, width: '100%' }, style]}>
      {BUTTONS.map((b) => (
        <GymButton
          key={b.key}
          testID={`${testID}-${b.id}`}
          iconOnly
          icon={b.icon}
          label={copy[b.label]}
          onPress={() => pressMediaKey(b.key)}
        />
      ))}
    </View>
  );
}
