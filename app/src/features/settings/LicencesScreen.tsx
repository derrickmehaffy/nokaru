import { Linking, Text } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, fonts, title } from '@/theme/type';
import NOTICES from '../../../THIRD_PARTY_NOTICES.md';
import { SettingsScreen } from './ui';

export { NOTICES };

const URL_RE = /https:\/\/[^\s)>\]]+/;

/** THIRD_PARTY_NOTICES.md, bundled as a string, shown as plain text with tappable links. */
export function LicencesScreen() {
  const { t } = useTheme();
  // The screen header already says it: drop the document's own top heading.
  const lines = NOTICES.split('\n').filter((l) => !/^#\s/.test(l));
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
        return (
          <Text
            key={key}
            selectable
            accessibilityRole={url ? 'link' : undefined}
            onPress={url ? () => void Linking.openURL(url) : undefined}
            style={[caption, { color: url ? t.accent : t.muted, fontSize: 13, lineHeight: 18 }]}
          >
            {text}
          </Text>
        );
      })}
    </SettingsScreen>
  );
}
