import { Linking, Pressable, StyleSheet, Text } from 'react-native';

import { imageCredits } from '@/features/gym/images';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, fonts, title } from '@/theme/type';
import NOTICES from '../../../THIRD_PARTY_NOTICES.md';
import { SettingsScreen } from './ui';

export { NOTICES };

const URL_RE = /https:\/\/[^\s)>\]]+/;

/**
 * THIRD_PARTY_NOTICES.md, bundled as a string, shown as plain text with tappable links, then the
 * exercise drawings' credits (from assets/exercises/images.json, so they follow the drawing set).
 */
export function LicencesScreen() {
  const { t } = useTheme();
  // The screen header already says it: drop the document's own top heading.
  const credits = imageCredits();
  const lines = [
    ...NOTICES.split('\n').filter((l) => !/^#\s/.test(l)),
    ...(credits.length ? ['', '## Exercise drawings', ...credits.map((c) => `- ${c}`)] : []),
  ];
  return (
    <SettingsScreen title="Open-source licences">
      {lines.map((line, i) => {
        const key = `l${i}`;
        if (!line.trim()) return null;
        const h = /^(#{1,3})\s+(.*)$/.exec(line);
        if (h) {
          return (
            <Text key={key} accessibilityRole="header" style={[h[1].length === 1 ? title : body, { color: t.text, fontFamily: fonts.body600 }]}>
              {h[2]}
            </Text>
          );
        }
        const url = URL_RE.exec(line)?.[0];
        const text = line.replace(/^[-*]\s+/, '• ').replace(/[<>]/g, '');
        if (url) {
          // A 48 dp target, and underlined: a link isn't shown by colour alone (WCAG 1.4.1, 2.5.8)
          return (
            <Pressable
              key={key}
              accessibilityRole="link"
              accessibilityLabel={text}
              onPress={() => void Linking.openURL(url).catch(() => undefined)}
              style={styles.link}
            >
              <Text style={[caption, { color: t.accent, fontSize: 13, lineHeight: 18, textDecorationLine: 'underline' }]}>{text}</Text>
            </Pressable>
          );
        }
        return (
          <Text key={key} selectable style={[caption, { color: t.muted, fontSize: 13, lineHeight: 18 }]}>
            {text}
          </Text>
        );
      })}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 48, justifyContent: 'center' },
});
