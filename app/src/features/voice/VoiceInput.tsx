import { useCallback, useEffect } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { useTheme } from '@/theme/ThemeProvider';
import { caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';

import { cancelVoice, checkVoice, openAppSettings, toggleVoice, useVoice, VOICE_COPY } from './voice';

/**
 * The mic in Today's log box (#384 P12). Hidden unless on-device recognition is ready. It stops
 * listening when the screen loses focus, unmounts, or the app leaves the foreground.
 */
export function VoiceButton({ style }: { style?: object }) {
  const { t } = useTheme();
  const status = useVoice((s) => s.status);
  useEffect(() => {
    void checkVoice();
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') cancelVoice();
    });
    return () => {
      sub.remove();
      cancelVoice();
    };
  }, []);
  useFocusEffect(useCallback(() => () => cancelVoice(), []));
  if (status !== 'idle' && status !== 'listening') return null;
  const on = status === 'listening';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? VOICE_COPY.stop : VOICE_COPY.mic}
      accessibilityState={{ selected: on }}
      onPress={() => void toggleVoice()}
      style={style}
    >
      <View style={[styles.micDot, { backgroundColor: on ? t.accent : 'transparent' }]}>
        <Icon name={on ? 'stop' : 'mic'} size={22} color={on ? t.onAccent : t.accent} />
      </View>
    </Pressable>
  );
}

/** Under the box: "Listening… two eggs and" while listening, or why it stopped. */
export function VoiceStatus() {
  const { t } = useTheme();
  const status = useVoice((s) => s.status);
  const partial = useVoice((s) => s.partial);
  const message = useVoice((s) => s.message);
  const blocked = useVoice((s) => s.blocked);
  if (status === 'listening') {
    return (
      <View testID="voice-listening" accessibilityLiveRegion="polite" style={styles.row}>
        <Icon name="graphic_eq" size={18} color={t.accent} />
        <Text maxFontSizeMultiplier={1.6} style={[caption, { color: t.text, flex: 1 }]}>
          {partial ? `${VOICE_COPY.listening} ${partial}` : VOICE_COPY.listening}
        </Text>
      </View>
    );
  }
  if (!message) return null;
  return (
    <View testID="voice-message" accessibilityLiveRegion="polite" style={styles.row}>
      <Text maxFontSizeMultiplier={1.6} style={[caption, { color: t.text, flex: 1 }]}>
        {message}
      </Text>
      {blocked ? (
        <Pressable accessibilityRole="button" onPress={openAppSettings} style={styles.link}>
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{VOICE_COPY.openSettings}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  micDot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 24 },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
});
