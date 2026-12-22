/**
 * The "left today" widget's configuration screen (#951): shown by the launcher when the widget is
 * placed, and again on a long-press "Reconfigure". The number is opt-in here, because the cover
 * screen can be seen by people nearby. With the eating-disorder setting on, it says the widget is
 * off and offers only Cancel. Its own small React root (the library's configuration activity):
 * plain views, the app's dark palette, 56 dp choices.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget';

import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { useProfile } from '@/state/profile';
import { tokens } from '@/theme/tokens';

import { leftCopy } from './leftCopy';
import { leftViewNow } from './leftTodayDraw';
import { renderLeftToday } from './LeftTodayWidget';
import { writeLeftChoice, type LeftChoice } from './leftToday';

const p = tokens.dark;

export function LeftTodayConfig({ widgetInfo, renderWidget, setResult }: WidgetConfigurationScreenProps) {
  const hidden = foodIdeasHidden(useProfile((s) => s.profile));
  const choose = (choice: LeftChoice) => {
    writeLeftChoice(widgetInfo.widgetId, choice);
    renderWidget(renderLeftToday(leftViewNow(widgetInfo.widgetId)));
    setResult('ok');
  };
  return (
    <View testID="left-config" style={[styles.root, { backgroundColor: p.surface }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        {hidden ? leftCopy['config.off'] : leftCopy['config.title']}
      </Text>
      {hidden ? null : (
        <>
          <Text style={[styles.note, { color: p.muted }]}>{leftCopy['config.note']}</Text>
          {(['protein', 'kcal'] as const).map((c) => (
            <Pressable key={c} testID={`left-config-${c}`} accessibilityRole="button" onPress={() => choose(c)} style={[styles.choice, { backgroundColor: p.surface2 }]}>
              <Text style={[styles.choiceText, { color: p.text }]}>{leftCopy[c === 'protein' ? 'config.protein' : 'config.kcal']}</Text>
            </Pressable>
          ))}
        </>
      )}
      <Pressable testID="left-config-cancel" accessibilityRole="button" onPress={() => setResult('cancel')} style={styles.cancel}>
        <Text style={[styles.choiceText, { color: p.text }]}>{leftCopy['config.cancel']}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 24, gap: 12, justifyContent: 'center' },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20 },
  choice: { minHeight: 56, borderRadius: 16, justifyContent: 'center', paddingHorizontal: 16 },
  choiceText: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  cancel: { minHeight: 56, justifyContent: 'center', paddingHorizontal: 16, alignSelf: 'flex-start' },
});
