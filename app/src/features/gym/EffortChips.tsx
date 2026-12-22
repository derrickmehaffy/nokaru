/**
 * #950: how a set felt, one optional tap under the lift's last ticked working set (Easy · OK · Hard).
 * A radio group of 48 dp chips that wraps at large text; a tap sets it, the same one again clears it.
 * Never asked for: the rest timer runs as before, and the next tick moves the chips on.
 */
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { effortCopy, SET_EFFORTS, SET_TAGS, type SetEffort, type SetTag } from './setEffort';
import { GYM_TARGET } from './ui';

export function EffortChips({ testID, setName, value, onPick }: { testID: string; setName: string; value: SetEffort | undefined; onPick: (e: SetEffort) => void }) {
  const { t } = useTheme();
  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={effortCopy.group(setName)} style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {SET_EFFORTS.map((e) => {
        const on = value === e;
        return (
          <Pressable
            key={e}
            testID={`${testID}-${e}`}
            accessibilityRole="radio"
            accessibilityLabel={effortCopy.label[e]}
            accessibilityState={{ checked: on }}
            onPress={() => onPick(e)}
            style={{
              minHeight: GYM_TARGET,
              paddingHorizontal: 14,
              borderRadius: radii.full,
              borderWidth: on ? 2 : 1,
              borderColor: on ? t.accent : t.border,
              backgroundColor: on ? t.surfaceHi : t.surface,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {on ? <Icon name="check" size={18} color={t.text} /> : null}
            <Text style={[body, { color: t.text }]}>{effortCopy.label[e]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * #950: a working set's tags, in its own sheet (the weight sheet): "Drop set" and "To failure", each
 * a checkbox of its own (56 dp). One tag at a time: picking one replaces the other.
 */
export function SetTagToggles({ testID, value, onPick }: { testID: string; value: SetTag | undefined; onPick: (tag: SetTag) => void }) {
  const { t } = useTheme();
  return (
    <View testID={testID} style={{ gap: 8 }}>
      {SET_TAGS.map((tag) => {
        const on = value === tag;
        return (
          <Pressable
            key={tag}
            testID={`${testID}-${tag}`}
            accessibilityRole="checkbox"
            accessibilityLabel={effortCopy.tag[tag]}
            accessibilityState={{ checked: on }}
            onPress={() => onPick(tag)}
            style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: radii.md, backgroundColor: on ? t.surfaceHi : t.surface2 }}
          >
            <Icon name={on ? 'check_box' : 'check_box_outline_blank'} size={22} color={on ? t.accent : t.muted} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{effortCopy.tag[tag]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
